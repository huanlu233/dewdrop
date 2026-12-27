import { expect, test } from "nsh/test";
import { legacySource, type KeyValueStorage, type Sidecar } from "../shared/persistence/appStorage";
import { withoutLegacyChats } from "../shared/persistence/legacyRecords";

class MemoryStorage implements KeyValueStorage {
  values = new Map<string, string>();
  async getItem(key: string) { return this.values.get(key) ?? null; }
  async setItem(key: string, value: string) { this.values.set(key, value); }
  async keys() { return [...this.values.keys()]; }
}

class MemoryFiles implements Sidecar {
  contents: string | null = null;
  async readLegacy() { return this.contents; }
  async writeLegacy(raw: string) { this.contents = raw; }
}

test("迁移快照优先原样读取便携文件，不触发初始化或清理", async () => {
  const device = new MemoryStorage();
  const files = new MemoryFiles();
  device.values.set("dewdrop.storage.v1", "device");
  device.values.set("other", "not ours");
  const source = legacySource(device, files, true);
  expect(await source.snapshot()).toBe(JSON.stringify({ "dewdrop.storage.v1": "device" }));
  expect(files.contents).toBe(null);
  const raw = ' { "dewdrop.storage.v1" : "portable" } ';
  files.contents = raw;
  expect(await source.snapshot()).toBe(raw);
  files.contents = "broken";
  expect(await source.snapshot()).toBe("broken");
  expect(files.contents).toBe("broken");
  expect(device.values.size).toBe(2);
});

test("清理便携旧副本时不碰未参与迁移的平台数据", async () => {
  const device = new MemoryStorage();
  device.values.set("dewdrop.storage.v1", "unrelated");
  const files = new MemoryFiles();
  const original = JSON.stringify({ "dewdrop.storage.v1": JSON.stringify({ cards: ["x"], conversations: ["portable"] }) });
  files.contents = original;
  await legacySource(device, files, true).clearCopies(original, withoutLegacyChats);
  expect(files.contents).toBe(JSON.stringify({
    "dewdrop.storage.v1": JSON.stringify({ cards: ["x"], conversations: [] }),
  }));
  expect(device.values.get("dewdrop.storage.v1")).toBe("unrelated");
});

test("清空时保留迁移后替换的便携文件及修改过的平台值", async () => {
  const device = new MemoryStorage();
  const files = new MemoryFiles();
  const key = "dewdrop.storage.v1";
  const old = JSON.stringify({ conversations: ["old"] });
  const other = JSON.stringify({ conversations: ["different"] });
  device.values.set(key, old);
  device.values.set("dewdrop.data.v1", old);
  const source = legacySource(device, files, true);
  const original = await source.snapshot();
  const replacement = JSON.stringify({ [key]: other });
  files.contents = replacement;
  await source.clearCopies(original, withoutLegacyChats);
  expect(files.contents).toBe(replacement);
  expect(device.values.get(key)).toBe(old);
  files.contents = null;
  device.values.set(key, other);
  await source.clearCopies(original, withoutLegacyChats);
  expect(device.values.get(key)).toBe(other);
  expect(device.values.get("dewdrop.data.v1")).toBe('{"conversations":[]}');
});

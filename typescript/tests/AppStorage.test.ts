import { expect, test } from "nsh/test";
import { legacySource, createKeyValueStorage, type KeyValueStorage, type SidecarFiles } from "../shared/appStorage";
import { withoutLegacyChats } from "../shared/persistence/json";

class MemoryStorage implements KeyValueStorage {
  values = new Map<string, string>();
  async getItem(key: string) { return this.values.get(key) ?? null; }
  async setItem(key: string, value: string) { this.values.set(key, value); }
  async removeItem(key: string) { this.values.delete(key); }
  async keys() { return [...this.values.keys()]; }
  async clear() { this.values.clear(); }
}

class MemoryFiles implements SidecarFiles {
  values = new Map<string, string>();
  async exists(path: string) { return this.values.has(path); }
  async readFile(path: string) {
    const value = this.values.get(path);
    if (value === undefined) throw new Error("ENOENT");
    return value;
  }
  async writeFile(path: string, content: string) { this.values.set(path, content); }
  async rename(from: string, to: string) {
    const content = this.values.get(from);
    if (content === undefined) throw new Error("ENOENT");
    this.values.set(to, content);
    this.values.delete(from);
  }
}

test("首次启动迁移全部旧应用数据到 EXE 旁的 sidecar，重启后仍读写该文件", async () => {
  const legacy = new MemoryStorage();
  legacy.values.set("dewdrop.storage.v1", "{\"cards\":[]}");
  legacy.values.set("dewdrop.models.secret.v1", "encrypted-value");
  legacy.values.set("dewdrop.models.crypto-key.v1", "local-key-material");
  const files = new MemoryFiles();
  const storage = createKeyValueStorage(legacy, files, true);
  expect(await storage.getItem("dewdrop.models.secret.v1")).toBe("encrypted-value");
  expect(JSON.parse(files.values.get("dewdrop-data.json") ?? "{}")["dewdrop.storage.v1"]).toBe("{\"cards\":[]}");
  expect(await legacy.keys()).toHaveLength(0);
  await Promise.all([storage.setItem("first", "one"), storage.setItem("second", "two")]);
  const reopened = createKeyValueStorage(new MemoryStorage(), files, true);
  expect(await reopened.getItem("first")).toBe("one");
  expect(await reopened.getItem("second")).toBe("two");
  expect(await reopened.getItem("dewdrop.models.crypto-key.v1")).toBe("local-key-material");
});

test("已有便携数据时不清理未迁移的本机数据", async () => {
  const legacy = new MemoryStorage();
  legacy.values.set("dewdrop.storage.v1", "local");
  const files = new MemoryFiles();
  files.values.set("dewdrop-data.json", JSON.stringify({ "dewdrop.storage.v1": "portable" }));
  const storage = createKeyValueStorage(legacy, files, true);
  expect(await storage.getItem("dewdrop.storage.v1")).toBe("portable");
  expect(await legacy.getItem("dewdrop.storage.v1")).toBe("local");
});

test("sidecar 损坏或首次写入失败时保留旧数据，不会清空来源", async () => {
  const legacy = new MemoryStorage();
  legacy.values.set("keep", "value");
  const files = new MemoryFiles();
  files.values.set("dewdrop-data.json", "{bad");
  const malformed = createKeyValueStorage(legacy, files, true);
  let failed = false;
  try { await malformed.getItem("keep"); } catch { failed = true; }
  expect(failed).toBe(true);
  expect(await legacy.getItem("keep")).toBe("value");

  const failingFiles = new MemoryFiles();
  failingFiles.writeFile = async () => { throw new Error("write denied"); };
  const failing = createKeyValueStorage(legacy, failingFiles, true);
  failed = false;
  try { await failing.getItem("keep"); } catch { failed = true; }
  expect(failed).toBe(true);
  expect(await legacy.getItem("keep")).toBe("value");
});

test("开发版和非 Windows 版本继续使用平台本机存储", async () => {
  const legacy = new MemoryStorage();
  const files = new MemoryFiles();
  const storage = createKeyValueStorage(legacy, files, false);
  await storage.setItem("chat", "draft");
  expect(await legacy.getItem("chat")).toBe("draft");
  expect(files.values.size).toBe(0);
});

test("迁移快照优先原样读取便携文件，不触发初始化或清理", async () => {
  const device = new MemoryStorage();
  const files = new MemoryFiles();
  device.values.set("dewdrop.storage.v1", "device");
  device.values.set("other", "not ours");
  const source = legacySource(device, files, true);
  expect(await source.snapshot()).toBe(JSON.stringify({ "dewdrop.storage.v1": "device" }));
  expect(files.values.size).toBe(0);
  const raw = ' { "dewdrop.storage.v1" : "portable" } ';
  files.values.set("dewdrop-data.json", raw);
  expect(await source.snapshot()).toBe(raw);
  files.values.set("dewdrop-data.json", "broken");
  expect(await source.snapshot()).toBe("broken");
  expect(files.values.size).toBe(1);
  expect(device.values.size).toBe(2);
});

test("清理便携旧副本时不碰未参与迁移的平台数据", async () => {
  const device = new MemoryStorage();
  device.values.set("dewdrop.storage.v1", "unrelated");
  const files = new MemoryFiles();
  const original = JSON.stringify({ "dewdrop.storage.v1": JSON.stringify({ cards: ["x"], conversations: ["portable"] }) });
  files.values.set("dewdrop-data.json", original);
  await legacySource(device, files, true).clearCopies(original, withoutLegacyChats);
  expect(files.values.get("dewdrop-data.json")).toBe(JSON.stringify({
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
  files.values.set("dewdrop-data.json", replacement);
  await source.clearCopies(original, withoutLegacyChats);
  expect(files.values.get("dewdrop-data.json")).toBe(replacement);
  expect(device.values.get(key)).toBe(old);
  files.values.delete("dewdrop-data.json");
  device.values.set(key, other);
  await source.clearCopies(original, withoutLegacyChats);
  expect(device.values.get(key)).toBe(other);
  expect(device.values.get("dewdrop.data.v1")).toBe('{"conversations":[]}');
});

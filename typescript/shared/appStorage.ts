import { appInfo, platform, Storage as DeviceStorage } from "nsh";
import { exists, readFile, rename, writeFile } from "fs/promises";

export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
};

export type SidecarFiles = {
  exists(path: string): Promise<boolean>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
};

const fileName = "dewdrop-data.json";

export function parseSidecar(raw: string): Map<string, string> {
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new Error("程序目录旁的 dewdrop-data.json 格式无效，原文件已保留。"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("程序目录旁的 dewdrop-data.json 格式无效，原文件已保留。");
  }
  const entries = Object.entries(value);
  if (entries.some(([, item]) => typeof item !== "string")) {
    throw new Error("程序目录旁的 dewdrop-data.json 内容无效，原文件已保留。");
  }
  return new Map(entries as [string, string][]);
}

export function createKeyValueStorage(legacy: KeyValueStorage, files: SidecarFiles,
  besideExecutable: boolean, path = fileName): KeyValueStorage {
  const values = new Map<string, string>();
  let initialized = false;
  let queue: Promise<unknown> = Promise.resolve();

  function serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation, operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async function save(next: Map<string, string>) {
    const json = JSON.stringify(Object.fromEntries(next));
    const temporaryFileName = path + ".tmp";
    await files.writeFile(temporaryFileName, json);
    await files.rename(temporaryFileName, path);
    values.clear();
    for (const [key, value] of next) values.set(key, value);
  }

  async function initialize() {
    if (!besideExecutable || initialized) return;
    if (await files.exists(path)) {
      values.clear();
      for (const [key, value] of parseSidecar(await files.readFile(path, "utf8"))) values.set(key, value);
    } else {
      const migrated = new Map<string, string>();
      for (const key of await legacy.keys()) {
        if (!key.startsWith("dewdrop.")) continue;
        const value = await legacy.getItem(key);
        if (value !== null) migrated.set(key, value);
      }
      await save(migrated);
      // Only remove values successfully migrated from this app.
      for (const [key, value] of migrated) {
        if (await legacy.getItem(key) === value) await legacy.removeItem(key);
      }
    }
    initialized = true;
  }

  return {
    getItem: key => serialized(async () => {
      await initialize();
      return besideExecutable ? values.get(key) ?? null : legacy.getItem(key);
    }),
    setItem: (key, value) => serialized(async () => {
      await initialize();
      if (besideExecutable) {
        const next = new Map(values);
        next.set(key, value);
        await save(next);
      } else await legacy.setItem(key, value);
    }),
    removeItem: key => serialized(async () => {
      await initialize();
      if (besideExecutable) {
        if (!values.has(key)) return;
        const next = new Map(values);
        next.delete(key);
        await save(next);
      } else await legacy.removeItem(key);
    }),
    keys: () => serialized(async () => {
      await initialize();
      return besideExecutable ? [...values.keys()].sort() : legacy.keys();
    }),
    clear: () => serialized(async () => {
      await initialize();
      if (besideExecutable) await save(new Map());
      else await legacy.clear();
    }),
  };
}

export const storesBesideExecutable = platform.os === "windows" && appInfo().development === false;
const files = { exists, readFile, writeFile, rename };
export const Storage = createKeyValueStorage(DeviceStorage, files, storesBesideExecutable);

// Snapshot before createKeyValueStorage can initialize, normalize, or remove any source keys.
export function legacySource(device: KeyValueStorage = DeviceStorage, sidecar: SidecarFiles = files,
  portable = storesBesideExecutable) {
  return {
    async snapshot() {
      if (portable && await sidecar.exists(fileName)) return sidecar.readFile(fileName, "utf8");
      const entries: [string, string][] = [];
      for (const key of (await device.keys()).sort()) {
        if (!key.startsWith("dewdrop.")) continue;
        const value = await device.getItem(key);
        if (value !== null) entries.push([key, value]);
      }
      return JSON.stringify(Object.fromEntries(entries));
    },
    async clearCopies(original: string, redact: (name: string, value: string) => string) {
      const entries = parseSidecar(original);
      if (portable && await sidecar.exists(fileName)) {
        // A different portable file might have been copied beside the EXE since migration.
        if (await sidecar.readFile(fileName, "utf8") !== original) return;
        let changed = false;
        for (const [name, value] of entries) {
          const next = redact(name, value);
          if (next === value) continue;
          entries.set(name, next);
          changed = true;
        }
        if (changed) {
          await sidecar.writeFile(fileName + ".tmp", JSON.stringify(Object.fromEntries(entries)));
          await sidecar.rename(fileName + ".tmp", fileName);
        }
        return;
      }
      // Only clear the values that actually participated. A retry can finish a partial cleanup.
      for (const [name, value] of entries) {
        const next = redact(name, value);
        if (next !== value && await device.getItem(name) === value) await device.setItem(name, next);
      }
    },
  };
}

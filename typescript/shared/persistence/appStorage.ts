import { appInfo, platform, Storage as DeviceStorage } from "nsh";
import { database } from "./sqlite";

export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  keys(): Promise<string[]>;
};

export type Sidecar = {
  readLegacy(): Promise<string | null>;
  writeLegacy(raw: string): Promise<void>;
};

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

export const storesBesideExecutable = platform.os === "windows" && appInfo().development === false;
const files = database("portable");

// Read old storage only for import and cleanup after an explicit clear.
export function legacySource(device: KeyValueStorage = DeviceStorage, sidecar: Sidecar = files,
  portable = storesBesideExecutable) {
  return {
    async snapshot() {
      const raw = portable ? await sidecar.readLegacy() : null;
      if (raw !== null) return raw;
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
      const raw = portable ? await sidecar.readLegacy() : null;
      if (raw !== null) {
        // A different portable file might have been copied beside the EXE since migration.
        if (raw !== original) return;
        let changed = false;
        for (const [name, value] of entries) {
          const next = redact(name, value);
          if (next === value) continue;
          entries.set(name, next);
          changed = true;
        }
        if (changed) await sidecar.writeLegacy(JSON.stringify(Object.fromEntries(entries)));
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

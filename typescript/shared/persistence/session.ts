import type { Persistence } from "./types";
import { jsonPersistence } from "./json";
import { Storage, storesBesideExecutable } from "../appStorage";

let current: Persistence | undefined = jsonPersistence(Storage);
let queue = Promise.resolve();

// A business operation owns the queue through read/modify/commit. Network I/O
// happens after the operation resolves, never inside the native transaction.
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

export function serialized<T>(work: (db: Persistence) => Promise<T>): Promise<T> {
  return enqueue(async () => {
    if (!current) throw new Error("存储尚未就绪，请重试");
    return work(current);
  });
}

let usingSqlite = false;
export function usesSqlite() { return usingSqlite; }

export function storageLocation() {
  if (usingSqlite) return storesBesideExecutable ? "程序目录旁的 dewdrop.sqlite3" : "本机应用私有目录 · SQLite";
  return storesBesideExecutable ? "程序目录旁的 dewdrop-data.json" : "本机应用存储";
}

export function initializeStorage(open: () => Promise<Persistence>, sqlite = true) {
  return enqueue(async () => {
    current = undefined;
    current = await open();
    usingSqlite = sqlite;
  });
}

export const hasWelcomed = () => serialized(db => db.hasWelcomed());
export const finishWelcome = () => serialized(db => db.finishWelcome());

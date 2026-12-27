import type { Persistence } from "./types";
import { storesBesideExecutable } from "./appStorage";

let current: Persistence | undefined;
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

export function storageLocation() {
  return storesBesideExecutable ? "程序目录旁的 dewdrop.sqlite3" : "本机应用私有目录 · SQLite";
}

export function initializeStorage(open: () => Promise<Persistence>) {
  return enqueue(async () => {
    current = undefined;
    current = await open();
  });
}

export const hasWelcomed = () => serialized(db => db.hasWelcomed());
export const finishWelcome = () => serialized(db => db.finishWelcome());

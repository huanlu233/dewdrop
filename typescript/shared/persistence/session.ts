import type { Persistence } from "./types";
import { jsonPersistence } from "./json";
import { Storage } from "../appStorage";

let current: Persistence = jsonPersistence(Storage);
let queue = Promise.resolve();

// A business operation owns the queue through read/modify/commit. Network I/O
// happens after the operation resolves, never inside the native transaction.
export function serialized<T>(work: (db: Persistence) => Promise<T>): Promise<T> {
  const result = queue.then(() => work(current));
  queue = result.then(() => undefined, () => undefined);
  return result;
}

export function initializeStorage(open: () => Promise<Persistence>) {
  return serialized(async () => { current = await open(); });
}

export const hasWelcomed = () => serialized(db => db.hasWelcomed());
export const finishWelcome = () => serialized(db => db.finishWelcome());

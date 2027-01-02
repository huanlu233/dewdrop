import { host, mount, Storage, type Component } from "nsh";
import { StorageDatabase, StorageGate } from "../shared/persistence/StorageGate";
import { serialized } from "../shared/persistence/session";
import { database } from "../shared/persistence/sqlite";

// Each headless engine gets its own on-disk database. Only a restart reuses the scope.
export function mountTest(Home: Component, gated = false) {
  const scope = host.params.scope ?? "trial-" + crypto.randomUUID();
  if (typeof scope !== "string" || !scope.startsWith("trial-")) throw new Error("Missing test scope");
  void Storage.setItem("test.scope", scope);
  const db = database(scope);
  if (host.params.failWrite) db.write = async () => { throw new Error("quota exceeded"); };
  if (host.params.failFork) {
    const write = db.write;
    db.write = ops => write(ops.some(([name]) => name === "fork") ? [...ops, ["activate", ["missing", 0]]] : ops);
  }
  if (host.params.failAfterFork) {
    const { read, write } = db;
    let remaining = 0;
    db.write = async ops => {
      const result = await write(ops);
      if (ops.some(([name]) => name === "fork")) remaining = Number(host.params.failAfterFork);
      return result;
    };
    db.read = (ops, staged) => {
      if (remaining && ops.some(([name]) => name === "chats")) {
        remaining--;
        return Promise.reject(new Error("模拟提交后读取失败"));
      }
      return read(ops, staged);
    };
  }
  if (host.params.failClear) db.clear = async () => { throw new Error("写入失败"); };

  // The headless driver can inspect committed rows without access to the application directory.
  host.on<string>("inspect", key => {
    void serialized(async store => ({
      cards: await store.listCards(), conversations: await store.listChats(),
      preferences: await store.readPreferences(), welcomed: await store.hasWelcomed(),
      providers: (await store.readModels()).config.providers,
    })).then(rows => Storage.setItem(key, JSON.stringify(rows)));
  });
  mount(() => <StorageDatabase.Provider value={db}>
    {gated ? <Home /> : <StorageGate home={Home} />}
  </StorageDatabase.Provider>);
}

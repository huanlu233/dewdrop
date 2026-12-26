import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { StorageStartup } from "../shared/persistence/StorageGate";
import { database } from "../shared/persistence/sqlite";
import { openSqlite } from "../shared/persistence/migration";
import { storageLocation } from "../shared/persistence/session";
import { listRepositoryCards } from "../shared/storage";

function Home() {
  const result = signal("");
  void listRepositoryCards().then(cards => result.set(cards.map(c => c.name).join()));
  return <View><Text>{storageLocation()}</Text><Text>{result()}</Text></View>;
}

function Test() {
  const db = database("trial-" + crypto.randomUUID());
  const mode = signal("");
  let attempts = 0;
  const simulated = {
    ...db,
    async stage(ops: Parameters<typeof db.stage>[0]) {
      if (mode() === "failure" && attempts++ === 0) throw new Error("模拟空间不足");
      return db.stage(ops);
    },
    async check() {
      if (mode() === "switched" && attempts++ === 0) throw new Error("模拟数据库损坏");
      return db.check();
    },
  };
  async function switched() {
    await openSqlite(db);
    mode.set("switched");
  }
  return <View style={{ flex: 1 }}>
    {mode() ? <StorageStartup home={Home} rehearsal={mode() !== "switched" && mode() !== "standard"} db={simulated} /> :
      <View>
        <Button accessibilityLabel="切换后" onPress={() => void switched()}><Text>切换后</Text></Button>
        <Button accessibilityLabel="切换前" onPress={() => mode.set("failure")}><Text>切换前</Text></Button>
        <Button accessibilityLabel="演练" onPress={() => mode.set("trial")}><Text>演练</Text></Button>
        <Button accessibilityLabel="普通" onPress={() => mode.set("standard")}><Text>普通</Text></Button>
      </View>}
  </View>;
}

mount(Test);

import { context, signal, Text, View, type Component } from "nsh";
import { Button } from "nsh/base";
import { legacySource, storesBesideExecutable } from "./appStorage";
import { C, body, center, focus } from "../theme";
import { openSqlite } from "./migration";
import { initializeStorage } from "./session";
import { database, type Database } from "./sqlite";

export const StorageDatabase = context(database(storesBesideExecutable ? "portable" : "device"));

export function StorageGate(p: { home: Component }) {
  const Home = p.home;
  return <StorageStartup home={Home} db={StorageDatabase()} />;
}

export function StorageStartup(p: { home: Component; db: Database }) {
  const { home: Home, db } = p;
  const ready = signal(false);
  const error = signal("");
  const backup = signal<number | null>(null);
  const confirming = signal(false);
  let busy = false;

  async function start(restore = false) {
    if (busy) return;
    busy = true;
    error.set("");
    confirming.set(false);
    backup.set(null);
    try {
      await initializeStorage(() => openSqlite(db, legacySource(), restore));
      ready.set(true);
    } catch (e) {
      const status = await db.status().catch(() => null);
      if (status?.active) backup.set(status.backupTime);
      error.set(e instanceof Error ? e.message : "请检查本机数据和目录权限。");
    } finally { busy = false; }
  }

  function action(label: string, onPress: () => void) {
    return <Button accessibilityLabel={label} onPress={onPress} focusVisibleStyle={focus}
      style={{ ...center, minHeight: 44, borderRadius: 8, borderWidth: 1, borderColor: C.line }}>
      <Text style={body}>{label}</Text>
    </Button>;
  }
  void start();
  return <View style={{ flex: 1, backgroundColor: C.paper }}>
    {ready() ? <Home /> : <View style={{ flex: 1, ...center, padding: 24 }}>
      <View style={{ width: "100%", maxWidth: 480, gap: 16 }}>
        <Text role="header" style={{ ...body, fontSize: 18 }}>{error() ? "无法打开本机数据" : "正在检查本机数据…"}</Text>
        {!!error() && <View style={{ gap: 12 }}>
          <Text style={body}>{error()}</Text>
          {action("重试", () => void start())}
          {backup() !== null && <View style={{ gap: 12 }}>
            <Text style={body}>{"迁移副本时间 " + new Date(backup()!).toLocaleString()}</Text>
            <Text style={body}>恢复会保留现有数据库文件，副本之后的新内容不会出现在恢复后的数据中。</Text>
            {confirming() ? action("确认恢复迁移副本", () => void start(true)) :
              action("从迁移副本恢复", () => confirming.set(true))}
          </View>}
        </View>}
      </View>
    </View>}
  </View>;
}

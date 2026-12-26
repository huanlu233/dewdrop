import { appInfo, signal, Text, View, type Component } from "nsh";
import { Button } from "nsh/base";
import { legacySource, Storage, storesBesideExecutable } from "../appStorage";
import { C, body, center, focus } from "../theme";
import { jsonPersistence } from "./json";
import { decodeSource, openSqlite } from "./migration";
import { initializeStorage } from "./session";
import { database, type Database } from "./sqlite";

export function StorageGate(p: { home: Component }) {
  const Home = p.home;
  const info = appInfo();
  if (info.development) return <Home />;
  // Until the phase 5 regressions pass, only isolated rehearsal packages initiate migration.
  return <StorageStartup home={Home} rehearsal={!!info.id?.endsWith(".rehearsal")}
    db={database(storesBesideExecutable ? "portable" : "device")} />;
}

export function StorageStartup(p: { home: Component; rehearsal: boolean; db: Database }) {
  const { home: Home, rehearsal, db } = p;
  const ready = signal(false);
  const error = signal("");
  const backup = signal<number | null>(null);
  const canUseJson = signal(false);
  const confirming = signal(false);
  let busy = false;

  async function start(mode: "open" | "restore" | "legacy") {
    if (busy) return;
    busy = true;
    error.set("");
    confirming.set(false);
    canUseJson.set(false);
    backup.set(null);
    try {
      const status = await db.status();
      if (mode === "restore" && !status.active) throw new Error("迁移状态已改变，请重新启动");
      const sqlite = status.active || (rehearsal && mode !== "legacy");
      if (sqlite) {
        await initializeStorage(() => openSqlite(db, legacySource(), mode === "restore"));
      } else {
        await initializeStorage(async () => {
          if (mode === "legacy") await decodeSource(await legacySource().snapshot());
          return jsonPersistence(Storage);
        }, false);
      }
      ready.set(true);
    } catch (e) {
      const status = await db.status().catch(() => null);
      if (status?.active) backup.set(status.backupTime);
      else if (status && rehearsal) {
        try { await decodeSource(await legacySource().snapshot()); canUseJson.set(true); }
        catch { /* Never send an invalid source through automatic legacy repair. */ }
      }
      error.set(e instanceof Error ? e.message : "请检查本机数据和目录权限。");
    } finally { busy = false; }
  }

  function action(label: string, onPress: () => void) {
    return <Button accessibilityLabel={label} onPress={onPress} focusVisibleStyle={focus}
      style={{ ...center, minHeight: 44, borderRadius: 8, borderWidth: 1, borderColor: C.line }}>
      <Text style={body}>{label}</Text>
    </Button>;
  }
  void start("open");
  return <View style={{ flex: 1, backgroundColor: C.paper }}>
    {ready() ? <Home /> : <View style={{ flex: 1, ...center, padding: 24 }}>
      <View style={{ width: "100%", maxWidth: 480, gap: 16 }}>
        <Text role="header" style={{ ...body, fontSize: 18 }}>{error() ? "无法打开本机数据" : "正在检查本机数据…"}</Text>
        {!!error() && <View style={{ gap: 12 }}>
          <Text style={body}>{error()}</Text>
          {action("重试", () => void start("open"))}
          {canUseJson() && action("继续使用完整旧数据", () => void start("legacy"))}
          {backup() !== null && <View style={{ gap: 12 }}>
            <Text style={body}>{"迁移副本时间 " + new Date(backup()!).toLocaleString()}</Text>
            <Text style={body}>恢复会保留现有数据库文件，副本之后的新内容不会出现在恢复后的数据中。</Text>
            {confirming() ? action("确认恢复迁移副本", () => void start("restore")) :
              action("从迁移副本恢复", () => confirming.set(true))}
          </View>}
        </View>}
      </View>
    </View>}
  </View>;
}

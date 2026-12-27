import { open as launch, type App, type OpenOptions } from "nsh/test";
import type { DataSet, PersistedProvider } from "../shared/persistence/types";

export async function open(entry: string, options: OpenOptions = {}, previous?: App) {
  const scope = previous?.storage()["test.scope"];
  if (previous && !scope) throw new Error("Missing database for restart");
  const app = await launch(entry, { ...options, host: { params: { ...options.host?.params, scope } } });
  if (entry === "./StorageHarness.tsx") {
    await app.waitUntil(() => app.shows("保存角色卡") || app.shows("无法打开本机数据"));
  } else if (entry !== "./ConversationHarness.tsx") {
    await app.waitUntil(() => app.shows("新建对话") || app.shows("欢迎使用 Dewdrop"));
  }
  return app;
}

let readId = 0;
export async function database(app: App) {
  const key = "test.rows." + (++readId);
  await app.host.send("inspect", key);
  await app.waitUntil(() => !!app.storage()[key]);
  return JSON.parse(app.storage()[key]) as Omit<DataSet, "models"> & { providers: PersistedProvider[] };
}

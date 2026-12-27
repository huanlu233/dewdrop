import { expect, test } from "nsh/test";
import { open, database as inspect } from "./sqliteDriver";

const empty = { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({
  version: 1, cards: [], conversations: [
    { id: "chat", title: "归档对话", titleMode: "manual", createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z", archived: true, modelProfileId: null, modelId: null,
      officialSystemPrompt: "", cardSnapshots: [], messages: [], draft: "未发送的草稿" },
  ] }) };

test("桌面设置按 Stitch 分类提供对话、数据和关于页面", async () => {
  const app = await open("./DesktopHarness.tsx", { platform: "windows", width: 1120, height: 760, storage: empty });
  await app.press("设置");
  await app.waitFor("模型与 API");
  await app.press("对话与输出");
  await app.waitFor("流式输出");
  await app.press("流式输出");
  expect((await inspect(app)).preferences.stream).toBe(false);
  await app.press("自动生成对话标题");
  expect((await inspect(app)).preferences.autoTitle).toBe(false);
  await app.press("本机数据");
  await app.waitFor("清空最近聊天");
  await app.press("清空记录");
  await app.press("确认清空");
  await app.waitFor("已清空 1 条对话。");
  const state = (await inspect(app));
  expect(state.conversations).toHaveLength(0);
  await app.press("关于 Dewdrop");
  await app.waitFor("极简卡片式角色与世界观对话工作台。");
  expect(app.shows("当前版本")).toBe(true);
  expect(app.shows("数据保存方式")).toBe(true);
});

test("自动压缩默认关闭，切换智能模式和重启保留自定义参数", async () => {
  const app = await open("./DesktopHarness.tsx", { platform: "windows", width: 1120, height: 760, storage: empty });
  await app.press("设置");
  await app.press("对话与输出");
  await app.waitFor("自动压缩");
  expect(app.shows("智能压缩")).toBe(false);
  await app.press("自动压缩");
  await app.waitFor("85%");
  expect(app.shows("50 轮")).toBe(true);
  await app.press("减少触发阈值");
  await app.waitFor("80%");
  await app.press("增加压缩轮数");
  await app.waitFor("51 轮");
  await app.press("智能压缩");
  await app.waitUntil(() => !app.shows("触发阈值"));
  const next = await open("./PreviewHarness.tsx", { platform: "windows", width: 390, height: 800 }, app);
  await next.press("设置");
  await next.press("对话与输出");
  await next.waitFor("智能压缩");
  expect(next.shows("单次压缩轮数")).toBe(false);
  await next.press("智能压缩");
  await next.waitFor("80%");
  expect(next.shows("51 轮")).toBe(true);
  await next.press("增加触发阈值");
  await next.waitFor("85%");
  await next.press("减少压缩轮数");
  await next.waitFor("50 轮");
});

test("手机设置从菜单进入独立子页并返回分类菜单", async () => {
  const app = await open("./PreviewHarness.tsx", { platform: "windows", width: 390, height: 720, storage: empty });
  await app.press("设置");
  await app.waitFor("选择需要调整的设置项。");
  await app.press("对话与输出");
  await app.waitFor("自动生成对话标题");
  await app.press("返回");
  await app.waitFor("选择需要调整的设置项。");
  expect(app.shows("本机数据")).toBe(true);
});

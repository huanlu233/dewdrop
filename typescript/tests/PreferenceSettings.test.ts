import { expect, open, test } from "nsh/test";

const empty = { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({
  version: 1, cards: [], conversations: [
    { id: "chat", title: "归档对话", titleMode: "manual", createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z", archived: true, modelProfileId: null, modelId: null,
      officialSystemPrompt: "", cardSnapshots: [], messages: [], draft: "未发送的草稿" },
  ] }) };

test("桌面设置按 Stitch 分类提供对话、数据和关于页面", async () => {
  const app = await open("../App.tsx", { platform: "windows", width: 1120, height: 760, storage: empty });
  await app.press("设置");
  await app.waitFor("模型与 API");
  await app.press("对话与输出");
  await app.waitFor("流式输出");
  await app.press("流式输出");
  expect(app.storage()["dewdrop.chatPreferences.v1"]).toContain('"stream":false');
  await app.press("自动生成对话标题");
  expect(app.storage()["dewdrop.chatPreferences.v1"]).toContain('"autoTitle":false');
  await app.press("本机数据");
  await app.waitFor("清空最近聊天");
  await app.press("清空记录");
  await app.press("确认清空");
  await app.waitFor("已清空 1 条对话。");
  const state = JSON.parse(app.storage()["dewdrop.storage.v1"] ?? "{}");
  expect(state.conversations).toHaveLength(0);
  await app.press("关于 Dewdrop");
  await app.waitFor("极简卡片式角色与世界观对话工作台。");
  expect(app.shows("当前版本")).toBe(true);
  expect(app.shows("数据保存方式")).toBe(true);
});

test("手机设置从菜单进入独立子页并返回分类菜单", async () => {
  const app = await open("../MobilePreview.tsx", { platform: "windows", width: 390, height: 720, storage: empty });
  await app.press("设置");
  await app.waitFor("选择需要调整的设置项。");
  await app.press("对话与输出");
  await app.waitFor("自动生成对话标题");
  await app.press("返回");
  await app.waitFor("选择需要调整的设置项。");
  expect(app.shows("本机数据")).toBe(true);
});

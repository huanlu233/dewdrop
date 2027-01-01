import { expect, test } from "nsh/test";
import { open } from "./sqliteDriver";

const mobile = (storage: Record<string, string> = { "dewdrop.welcome.v1": "done" }) =>
  open("./MobileHarness.tsx", { platform: "android", width: 390, height: 844, storage });
const menu = "选择需要调整的设置项。";

test("android 设置子页按系统返回与顶栏返回都先回分类，再回首页", async () => {
  const app = await mobile();
  await app.press("设置");
  await app.waitFor(menu);
  await app.press("对话与输出");
  await app.waitFor("自动生成对话标题");
  await app.back();
  await app.waitFor(menu);
  expect(app.shows("本机数据")).toBe(true);
  await app.press("关于 Dewdrop");
  await app.waitFor("当前版本");
  await app.press("返回");
  await app.waitFor(menu);
  await app.back();
  await app.waitFor("开始使用");
});

test("android 系统返回优先关闭模型编辑面板，再退回分类", async () => {
  const app = await mobile();
  await app.press("设置");
  await app.waitFor("已配置 0 个模型");
  await app.press("模型与 API");
  await app.waitFor("暂无模型配置");
  await app.press("添加配置");
  await app.waitFor("API 地址");
  await app.back();
  await app.waitUntil(() => !app.shows("API 地址"));
  expect(app.shows("暂无模型配置")).toBe(true);
  await app.back();
  await app.waitFor(menu);
  await app.back();
  await app.waitFor("开始使用");
});

test("android 返回设置分类后刷新已配置模型数量", async () => {
  const app = await mobile();
  await app.press("设置");
  await app.waitFor("已配置 0 个模型");
  await app.press("模型与 API");
  await app.waitFor("暂无模型配置");
  await app.press("添加配置");
  await app.waitFor("API 地址");
  await app.type("配置名称", "测试服务");
  await app.type("API 地址", "https://models.example/v1");
  await app.type("模型 ID", "model-1");
  await app.press("保存配置");
  await app.waitFor("模型配置已保存。");
  await app.back();
  await app.waitFor("已配置 1 个模型");
});

test("android 引导直达模型配置，系统返回不经过分类", async () => {
  const app = await mobile({});
  for (let step = 0; step < 3; step++) await app.press("下一步");
  await app.press("配置模型");
  await app.waitFor("暂无模型配置");
  await app.back();
  await app.waitFor("开始使用");
});

test("android 聊天直达模型配置，系统返回保留草稿和思考强度", async () => {
  const time = "2026-12-20T08:00:00.000Z";
  const app = await mobile({ "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({
    version: 1, cards: [], conversations: [{ id: "draft", title: "未完的对话", titleMode: "manual",
      createdAt: time, updatedAt: time, modelProfileId: null, modelId: null, officialSystemPrompt: "",
      cardSnapshots: [], messages: [], draft: "保留草稿" }],
  }) });
  await app.press("打开最近聊天");
  await app.waitFor("未完的对话");
  await app.press("未完的对话");
  await app.waitUntil(() => app.enabled("模型与思考强度"));
  await app.press("模型与思考强度");
  await app.press("低思考强度");
  await app.press("打开模型列表");
  await app.press("前往模型设置");
  await app.waitFor("暂无模型配置");
  await app.back();
  await app.waitFor("消息草稿");
  expect(app.value("消息草稿")).toBe("保留草稿");
  await app.waitUntil(() => app.enabled("模型与思考强度"));
  await app.press("模型与思考强度");
  expect(app.accessibility("低思考强度")?.selected).toBe(true);
  await app.back();
  await app.waitUntil(() => !app.shows("思考档位"));
  await app.back();
  await app.waitFor("开始使用");
});
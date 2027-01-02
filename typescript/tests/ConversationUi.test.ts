import { expect, test } from "nsh/test";
import { open, database as inspect } from "./sqliteDriver";
import { getConversationExtensions, registerConversationExtension } from "../shared/chat/conversationExtensions";

const time = "2026-12-20T08:00:00.000Z";
const storage = {
  "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [], conversations: [
    { id: "chat-ui", title: "世界", titleMode: "automatic", createdAt: time, updatedAt: time,
      modelProfileId: null, modelId: null, officialSystemPrompt: "", cardSnapshots: [], messages: [], draft: "" }
  ] }),
  "dewdrop.models.config.v1": JSON.stringify({ version: 1, activeProviderId: "first", providers: [
    { id: "first", name: "测试 · 服务", baseUrl: "https://chat.example/v1", modelIds: ["model-1", "model-2"],
      selectedModel: "model-1", context: 131072, updatedAt: 1 }
  ] }),
};

for (const mobile of [false, true]) {
  const platform = mobile ? "android" : "windows";
  const width = mobile ? 390 : 1280;
  const height = mobile ? 884 : 1024;
  test(platform + " 聊天布局匹配 Stitch 标题、正文与底栏尺寸", async () => {
    const app = await open("./ConversationHarness.tsx", { platform, width, height, storage });
    await app.waitFor("model-1");
    expect(app.layout("聊天顶栏")?.height).toBe(mobile ? 53 : 61);
    expect(app.layout("聊天底栏")?.height).toBe(mobile ? 103 : 119);
    expect(app.layout("消息内容")?.width).toBe(mobile ? 390 : 896);
    expect(app.layout("聊天输入框")?.height).toBe(86);
    expect(app.layout("聊天输入框")?.x).toBe(mobile ? 16 : 192);
    expect(app.layout("发送消息")?.width).toBe(32);
    expect(app.layout("模型与思考强度")?.height).toBe(26);
    expect(app.enabled("工具与附件")).toBe(false);
    await app.press("修改对话标题");
    expect(app.layout("保存对话标题")?.y! > height / 2).toBe(true);
    await app.clear("修改对话标题");
    await app.type("修改对话标题", "林间夜话");
    await app.press("保存对话标题");
    await app.waitUntil(() => !app.shows("保存对话标题"));
    expect(app.shows("林间夜话")).toBe(true);
    expect(app.shows("已更新标题")).toBe(true);
    const toast = app.layout("聊天提示")!;
    expect(toast.y + toast.height).toBe(height - 24);
    expect(Math.abs(mobile ? toast.x * 2 + toast.width - width : toast.x + toast.width - width + 24) <= 1).toBe(true);
    expect((await inspect(app)).conversations[0].title).toBe("林间夜话");
  });

  test(platform + " 强度滑块、模型列表切换与选中状态", async () => {
    const app = await open("./ConversationHarness.tsx", { platform, width, height, storage });
    await app.waitFor("model-1");
    const anchor = app.layout("模型与思考强度")!;
    await app.press("模型与思考强度");
    const track = app.layout("思考档位")!;
    expect(track.width).toBe(mobile ? 358 : 286);
    expect(track.height).toBe(44);
    expect(app.shows("思考强度")).toBe(true);
    for (const name of ["关", "低", "中", "高"]) expect(app.shows(name)).toBe(true);
    expect(app.accessibility("高思考强度")?.selected).toBe(true);
    expect(Math.abs(app.layout("强度滑块")!.width - (track.width - 8) / 4) <= 1).toBe(true);
    if (mobile) {
      expect(track.x).toBe(16);
      expect(track.y + track.height).toBe(height - 24);
    } else {
      expect(app.shows("切换模型")).toBe(true);
      const link = app.layout("打开模型列表")!;
      expect(Math.abs(track.x + track.width + 17 - anchor.x - anchor.width) <= 1).toBe(true);
      expect(link.y >= track.y + track.height && link.y + link.height < anchor.y).toBe(true);
    }
    expect(app.shows("自动")).toBe(false);
    expect(app.layout("自动思考强度")).toBe(null);
    let x = 0;
    for (const [button, name] of [["关闭思考","关"],["低思考强度","低"],["中思考强度","中"],["高思考强度","高"]]) {
      await app.press(button);
      expect(app.shows(name)).toBe(true);
      const knob = app.layout("强度滑块")!;
      expect(knob.x > x).toBe(true);
      expect(app.accessibility(button)?.selected).toBe(true);
      const target = app.layout(button)!;
      expect(Math.abs(knob.x - target.x) <= 1).toBe(true);
      expect(Math.abs(knob.width - target.width) <= 1).toBe(true);
      await app.press(button);
      expect(app.layout("强度滑块")).toEqual(knob);
      expect(app.shows("聊天提示")).toBe(false);
      x = knob.x;
    }
    await app.press("打开模型列表");
    await app.waitFor("model-1 · 128K");
    await app.press("返回思考强度");
    await app.press("打开模型列表");
    await app.press("模型 测试 · 服务 · model-2");
    await app.waitFor("思考档位");
    if (mobile) await app.press("关闭模型选择");
    else await app.keyboard.press("escape");
    expect(app.layout("思考档位")).toBe(null);
    expect(app.shows("model-2")).toBe(true);
    expect(app.shows("已切换模型为 model-2")).toBe(true);
    for (const item of ["文件和图片", "当前卡片快照", "临时补充设定", "旁白描写增强", "重新生成"])
      expect(app.shows(item)).toBe(false);
  });
}
test("PC 最小窗口滚动长模型列表，切换后保留档位和草稿并按新配置发送", async () => {
  const url = "https://second.example/v1/chat/completions";
  const config = JSON.parse(storage["dewdrop.models.config.v1"]);
  const long = "long-model-name-".repeat(6);
  config.providers[0].selectedModel = long;
  config.providers[0].modelIds = [long, ...Array.from({ length: 12 }, (_, i) => "model-" + i)];
  config.providers.push({ id: "second", name: "备用服务", baseUrl: "https://second.example/v1",
    modelIds: ["model-2"], selectedModel: "model-2", context: 65536, updatedAt: 2 });
  const app = await open("./ConversationHarness.tsx", { platform: "windows", width: 800, height: 560, reducedMotion: true,
    storage: { ...storage, "dewdrop.models.config.v1": JSON.stringify(config) },
    network: { ["POST " + url]: { body: { choices: [{ message: { content: "切换成功" }, finish_reason: "stop" }] } } } });
  await app.waitFor(long);
  const trigger = app.layout("模型与思考强度")!;
  const meter = app.layout("上下文详情")!;
  expect(meter.x + meter.width <= trigger.x && trigger.x + trigger.width <= app.layout("发送消息")!.x).toBe(true);
  await app.type("消息草稿", "保留这条草稿");
  await app.press("模型与思考强度");
  await app.press("中思考强度");
  await app.press("打开模型列表");
  const list = app.layout("可选模型")!;
  expect(list.y > 0 && list.y + list.height < trigger.y && list.x + list.width <= 800).toBe(true);
  await app.scroll("可选模型", 5000);
  await app.press("模型 备用服务 · model-2");
  await app.waitFor("思考档位");
  expect(app.accessibility("中思考强度")?.selected).toBe(true);
  await app.press("打开模型列表");
  await app.scroll("可选模型", 5000);
  expect(app.accessibility("模型 备用服务 · model-2")?.selected).toBe(true);
  await app.press("关闭模型选择");
  await app.press("模型与思考强度");
  expect(app.accessibility("中思考强度")?.selected).toBe(true);
  await app.keyboard.press("escape");
  expect(app.value("消息草稿")).toBe("保留这条草稿");
  const chat = (await inspect(app)).conversations[0];
  expect(chat.modelProfileId).toBe("second");
  expect(chat.modelId).toBe("model-2");
  await app.press("发送消息");
  await app.waitFor("切换成功");
  const body = JSON.parse(app.requests().find(r => r.url === url)!.body!);
  expect(body.model).toBe("model-2");
  expect(body.reasoning_effort).toBe("medium");
});

test("PC 从空模型列表直达模型配置，返回聊天保留草稿和思考强度", async () => {
  const app = await open("./DesktopHarness.tsx", { platform: "windows", width: 800, height: 560,
    storage: { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": storage["dewdrop.storage.v1"] } });
  await app.waitFor("世界");
  await app.press("世界");
  await app.waitUntil(() => app.enabled("模型与思考强度"));
  await app.type("消息草稿", "未发草稿");
  await app.press("模型与思考强度");
  await app.press("低思考强度");
  await app.press("打开模型列表");
  await app.press("前往模型设置");
  await app.waitFor("添加配置");
  await app.press("返回");
  await app.waitUntil(() => app.enabled("模型与思考强度"));
  expect(app.value("消息草稿")).toBe("未发草稿");
  await app.press("模型与思考强度");
  expect(app.accessibility("低思考强度")?.selected).toBe(true);
});

test("手机窄屏下长模型名不能挤出发送和关闭按钮", async () => {
  const long = "long-model-name-".repeat(6);
  const app = await open("./ConversationHarness.tsx", { platform: "android", width: 320, height: 568,
    storage: { ...storage, "dewdrop.models.config.v1": storage["dewdrop.models.config.v1"].replaceAll("model-1", long) } });
  await app.waitFor(long);
  expect(app.layout("发送消息")?.x).toBe(255);
  expect(app.layout("模型与思考强度")!.x >= 73).toBe(true);
  const meter = app.layout("上下文详情")!;
  expect(meter.x + meter.width <= app.layout("模型与思考强度")!.x).toBe(true);
  await app.press("上下文详情");
  await app.waitFor("上下文用量");
  const button = app.layout("手动压缩")!;
  expect(button.x + button.width <= 320 && button.y + button.height <= 568).toBe(true);
  await app.press("关闭详情");
  await app.press("模型与思考强度");
  expect(app.layout("关闭模型选择")?.x).toBe(272);
  await app.press("打开模型列表");
  await app.press("模型 测试 · 服务 · model-2");
  await app.press("关闭模型选择");
  expect(app.shows("model-2")).toBe(true);
  await app.press("上下文详情");
  await app.waitFor("上下文用量");
  expect(app.enabled("手动压缩")).toBe(false);
});

for (const platform of ["windows", "android"] as const) {
  test(platform + " 选择关时显式请求关闭推理", async () => {
    const url = "https://chat.example/v1/chat/completions";
    const mobile = platform === "android";
    const app = await open("./ConversationHarness.tsx", { platform, width: mobile ? 390 : 800, height: mobile ? 844 : 560, storage,
      network: { ["POST " + url]: { headers: { "content-type": "application/json" },
        body: { choices: [{ message: { content: "回复成功" } }] } } } });
    await app.waitFor("model-1");
    await app.press("模型与思考强度");
    await app.press("关闭思考");
    if (mobile) await app.back();
    else await app.keyboard.press("escape");
    await app.type("消息草稿", "测试");
    if (mobile) await app.press("发送消息");
    else await app.submit("消息草稿");
    await app.waitFor("回复成功");
    expect(JSON.parse(app.requests().find(r => r.url === url)!.body!).reasoning_effort).toBe("none");
  });
}

test("聊天扩展注册表支持动态添加与注销，初始没有预置功能", () => {
  expect(getConversationExtensions()).toHaveLength(0);
  const remove = registerConversationExtension({ id: "test-extension", title: "测试扩展", onSelect: () => {} });
  expect(getConversationExtensions().map(item => item.title)).toEqual(["测试扩展"]);
  let duplicateFailed = false;
  try { registerConversationExtension({ id: "test-extension", title: "重复扩展", onSelect: () => {} }); }
  catch { duplicateFailed = true; }
  expect(duplicateFailed).toBe(true);
  remove();
  expect(getConversationExtensions()).toHaveLength(0);
});

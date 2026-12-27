import { expect, test } from "nsh/test";
import { open, database as inspect } from "./sqliteDriver";

const baseUrl = "https://chat.example/v1";
const turn = 'data: {"choices":[{"delta":{"content":"沿着潮汐钟楼继续前进。"}}]}\n\n' +
  'data: {"choices":[{"finish_reason":"stop"}]}\n\n' + "data: [DONE]\n\n";
const time = "2026-12-20T10:00:00.000Z";
const storage = { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({ version: 1,
  conversations: [], cards: [{ id: "role-1", category: "角色卡", name: "守夜人", description: "钟楼守护者",
    content: "你是雾港的守夜人。", createdAt: time, updatedAt: time }] }) };
const launch = (entry: string) => open(entry, { platform: "windows", width: 920, height: 720, storage,
  network: {
    ["GET " + baseUrl + "/models"]: { body: { data: [{ id: "test-model" }] } },
    ["POST " + baseUrl + "/chat/completions"]: { headers: { "content-type": "text/event-stream" }, body: turn, delay: 600 },
  } });

for (const entry of ["./DesktopHarness.tsx", "./PreviewHarness.tsx"]) {
  test(entry + " 设置模型后发送流式对话并持久化结构化上下文", async () => {
    const app = await launch(entry);
    await app.press("设置");
    if (entry === "./PreviewHarness.tsx") await app.press("模型与 API");
    await app.press(entry === "./PreviewHarness.tsx" ? "添加" : "添加配置");
    await app.waitFor("API 地址");
    await app.type("配置名称", "测试服务");
    await app.type("API 地址", baseUrl);
    await app.press("拉取上游模型");
    await app.waitFor("test-model");
    await app.press("模型 test-model");
    await app.press("保存配置");
    await app.waitFor("模型配置已保存。");
    await app.waitUntil(() => !app.shows("保存配置"));
    await app.press("返回");
    if (entry === "./PreviewHarness.tsx") await app.press("返回");
    await app.waitFor("开始使用");
    await app.press("新建对话");
    await app.waitFor("对话名称");
    expect(app.shows("对话模型")).toBe(false);
    expect(app.shows("测试服务 · test-model")).toBe(false);
    await app.type("对话名称", "雾港夜行");
    await app.press("选择角色卡");
    await app.waitFor("守夜人");
    await app.press("守夜人");
    await app.press("确认选择");
    await app.press("开始对话");
    await app.waitFor("test-model");
    await app.press("模型与思考强度");
    for (const label of ["关闭思考", "低思考强度", "中思考强度", "高思考强度"]) expect(app.enabled(label)).toBe(true);
    expect(app.shows("自动")).toBe(false);
    await app.press("低思考强度");
    if (entry === "./PreviewHarness.tsx") await app.press("关闭模型选择");
    else await app.keyboard.press("escape");
    await app.type("消息草稿", "继续探索");
    await app.press("发送消息");
    await app.waitFor("正在回复…");
    expect(app.shows("继续探索")).toBe(true);
    await app.waitFor("沿着潮汐钟楼继续前进。");
    await app.waitFor("发送消息");
    expect(app.shows("继续探索")).toBe(true);
    const request = app.requests().find(item => item.url === baseUrl + "/chat/completions");
    expect(request).not.toBe(undefined);
    const body = JSON.parse(request?.body ?? "{}");
    expect(body.reasoning_effort).toBe("low");
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content.includes("<official_system_prompt>")).toBe(true);
    expect(body.messages[0].content.includes('<role_card index="1" name="守夜人">')).toBe(true);
    expect(body.messages[0].content.includes("你是雾港的守夜人。")).toBe(true);
    const database = await inspect(app);
    expect(database.conversations[0].messages).toHaveLength(2);
    expect(database.conversations[0].draft).toBe("");
    expect(database.conversations[0].title).toBe("雾港夜行");
    await app.press("返回");
    if (entry === "./DesktopHarness.tsx" && app.shows("展开侧栏")) await app.press("展开侧栏");
    else if (entry === "./PreviewHarness.tsx") await app.press("打开最近聊天");
    await app.waitFor("雾港夜行");
    await app.press("雾港夜行");
    expect(app.shows("沿着潮汐钟楼继续前进。")).toBe(true);
  });
}

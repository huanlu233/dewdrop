import { expect, test } from "nsh/test";
import { open, database } from "./sqliteDriver";
import { buildStructuredSystemPrompt, type StoredCardSnapshot } from "../shared/storage";

const key = "dewdrop.storage.v1";
const harness = (storage: Record<string, string> = {}) => open("./StorageHarness.tsx", { storage });
const restart = (app: Awaited<ReturnType<typeof harness>>) => open("./StorageHarness.tsx", {}, app);

async function press(app: Awaited<ReturnType<typeof harness>>, label: string) {
  await app.press(label);
  await app.waitUntil(() => !app.shows("处理中"));
}

test("仓库支持持久化、按导入时间倒序及卡片导入导出", async () => {
  const app = await harness();
  await press(app, "保存角色卡");
  expect(app.storage()[key]).toBe(undefined);
  await press(app, "保存世界书");
  await press(app, "列出卡片");
  const displayed = app.texts().find(text => text.startsWith("["));
  expect(JSON.parse(displayed ?? "[]").map((item: { name: string }) => item.name)).toEqual(["世界", "角色"]);
  const cards = (await database(app)).cards;
  expect(cards.map(card => card.name)).toEqual(["角色", "世界"]);
  await press(app, "导出卡片");
  expect(app.texts().some(text => text.includes("dewdrop.card"))).toBe(true);
  await press(app, "导入卡片");
  expect((await database(app)).cards.length).toBe(3);
  expect((await database(app)).cards[2].content).toBe("世界正文");
  expect((await database(app)).cards[2].id !== (await database(app)).cards[1].id).toBe(true);
  await press(app, "无效导入");
  expect(app.shows("ERROR:Error: 第 1 行，字段 version 卡片版本不兼容")).toBe(true);
  expect((await database(app)).cards.length).toBe(3);
});

test("对话隔离保存模型和草稿，并保留创建时的卡片快照", async () => {
  const app = await harness();
  await press(app, "保存角色卡");
  await press(app, "保存世界书");
  await press(app, "创建对话");
  await press(app, "存储草稿");
  await press(app, "选择模型");
  await press(app, "更新角色卡");
  await press(app, "删除卡片");
  expect((await database(app)).cards.length).toBe(1);
  const saved = (await database(app)).conversations[0];
  expect(saved.title).toBe("世界");
  expect(saved.modelProfileId).toBe("provider-1");
  expect(saved.modelId).toBe("model-1");
  expect(saved.draft).toBe("未发送草稿");
  expect(saved.cardSnapshots.length).toBe(2);
  expect(saved.cardSnapshots.find(card => card.name === "角色")?.content).toBe("角色正文");
});

test("完整回合才清除草稿，首次自动标题与手动标题均按规则保存", async () => {
  const app = await harness();
  await press(app, "创建对话");
  await press(app, "存储草稿");
  await press(app, "回复为空");
  expect(app.shows("ERROR:Error: 对话内容不能为空")).toBe(true);
  expect((await database(app)).conversations[0].messages.length).toBe(0);
  expect((await database(app)).conversations[0].draft).toBe("未发送草稿");
  await press(app, "完成回合");
  const completed = (await database(app)).conversations[0];
  expect(completed.draft).toBe("");
  expect(completed.messages.map(item => item.role)).toEqual(["user", "assistant"]);
  expect(completed.title).toBe("你好 · 你好，欢迎。");
  await press(app, "手动命名");
  await press(app, "完成回合");
  expect((await database(app)).conversations[0].title).toBe("手动标题");
});

test("SQLite 数据跨应用打开保留并可删除独立对象", async () => {
  const app = await harness();
  await press(app, "保存角色卡");
  await press(app, "创建对话");
  const nextRun = await restart(app);
  await press(nextRun, "读取对话");
  expect(nextRun.texts().some(text => text.includes("角色正文"))).toBe(true);
  await press(nextRun, "删除对话");
  expect((await database(nextRun)).conversations.length).toBe(0);
  expect((await database(nextRun)).cards.length).toBe(1);
});

test("旧版卡片迁移保留时间、会话和原始数据", async () => {
  const old = await harness();
  await press(old, "创建对话");
  await press(old, "存储草稿");
  const legacy = JSON.stringify({ cards: [{ name: "角色", category: "角色卡", importedAt: 1000, content: "正文" }],
    conversations: (await database(old)).conversations });
  const app = await harness({ "dewdrop.data.v1": legacy });
  await press(app, "列出卡片");
  const migrated = await database(app);
  expect(migrated.cards[0].name).toBe("角色");
  expect(migrated.cards[0].createdAt).toBe("1970-01-01T00:00:01.000Z");
  expect(migrated.conversations[0].draft).toBe("未发送草稿");
  expect(app.storage()["dewdrop.data.v1"]).toBe(legacy);
});

for (const raw of ["{invalid json", JSON.stringify({ version: 1, cards: [{ invalid: true }], conversations: [] }),
    JSON.stringify({ version: 2, cards: [], conversations: [] })]) {
  test("损坏或不兼容的数据阻止写入并保留原始文件 " + raw, async () => {
    const app = await harness({ [key]: raw });
    await app.waitFor("无法打开本机数据");
    expect(app.shows("保存角色卡")).toBe(false);
    expect(app.storage()[key]).toBe(raw);
  });
}

test("卡包仅写入对话快照，分类内保留选择顺序，创建时的手动标题不会被替换", async () => {
  const app = await harness();
  await press(app, "保存世界书");
  await press(app, "卡包对话");
  expect((await database(app)).conversations[0].cardSnapshots.map(card => card.name)).toEqual(["乙", "甲", "世界", "补充"]);
  expect((await database(app)).cards.length).toBe(1);
  expect(app.texts().some(text => text.includes("规则") && text.includes("角色乙") && text.includes("世界正文"))).toBe(true);
  await press(app, "完成回合");
  expect((await database(app)).conversations[0].title).toBe("卡包");
});

test("并发写入无覆盖，多选归档、取消和删除只影响所选记录", async () => {
  const app = await harness();
  await press(app, "并发写入");
  expect((await database(app)).conversations.map(item => item.title)).toEqual(["A", "B", "C"]);
  await press(app, "归档前两项");
  const active = (await database(app)).conversations.filter(item => !item.archived);
  expect(active.length).toBe(1);
  await press(app, "全部解除归档");
  expect((await database(app)).conversations.some(item => item.archived)).toBe(false);
  await press(app, "归档前两项");
  await press(app, "批量删除归档");
  expect((await database(app)).conversations).toEqual(active);
});

test("存储写入失败会保留错误状态，不会呈现为保存成功", async () => {
  const app = await open("./StorageHarness.tsx", { host: { params: { failWrite: true } } });
  await press(app, "保存角色卡");
  await app.waitUntil(() => app.shows("ERROR:Error: quota exceeded"));
  expect(app.storage()[key]).toBe(undefined);
});

test("流式和自动标题默认开启，并发修改互不覆盖，重启后仍然生效", async () => {
  const app = await harness();
  await press(app, "偏好读取");
  expect((await database(app)).preferences).toEqual({ stream: true, autoTitle: true, autoCompress: false,
    smartCompress: false, compressionThreshold: 85, compressionTurns: 50 });
  await press(app, "关闭偏好");
  const restarted = await restart(app);
  await press(restarted, "偏好读取");
  expect((await database(restarted)).preferences.stream).toBe(false);
  expect((await database(restarted)).preferences.autoTitle).toBe(false);
  await press(restarted, "创建对话");
  await press(restarted, "完成回合");
  expect((await database(restarted)).conversations[0].title).toBe("世界");
  await press(restarted, "开启标题");
  expect((await database(restarted)).preferences.stream).toBe(false);
  expect((await database(restarted)).preferences.autoTitle).toBe(true);
  await press(restarted, "完成回合");
  expect((await database(restarted)).conversations[0].title).toBe("世界");
  await press(restarted, "创建对话");
  await press(restarted, "完成回合");
  expect((await database(restarted)).conversations[1].title).toBe("你好 · 你好，欢迎。");
});

test("清空聊天覆盖草稿、归档与旧版记录，保留仓库、偏好和服务配置，过期回复不会恢复记录", async () => {
  const old = await harness();
  await press(old, "保存角色卡");
  await press(old, "创建对话");
  await press(old, "完成回合");
  await press(old, "存储草稿");
  const legacy = JSON.stringify({ version: 1, cards: (await database(old)).cards, conversations: (await database(old)).conversations });
  const settings = { "dewdrop.models.config.v1": modelConfig, "dewdrop.welcome.v1": "done" };
  const app = await harness({ ...settings, "dewdrop.data.v1": legacy, [key + ".corrupt.old"]: legacy });
  await press(app, "关闭偏好");
  await press(app, "并发写入");
  await press(app, "归档前两项");
  await press(app, "创建对话");
  await press(app, "存储草稿");
  await press(app, "清空聊天");
  expect(app.shows("5")).toBe(true);
  expect((await database(app)).conversations).toEqual([]);
  expect((await database(app)).cards).toEqual((await database(old)).cards);
  expect(Object.values(app.storage()).join("").includes("未发送草稿")).toBe(false);
  for (const [name, value] of Object.entries(settings)) expect(app.storage()[name]).toBe(value);
  await press(app, "完成回合");
  expect(app.shows("ERROR:Error: 找不到此对话")).toBe(true);
  await press(app, "存储草稿");
  expect((await database(app)).conversations).toEqual([]);
  const restarted = await restart(app);
  await press(restarted, "偏好读取");
  expect((await database(restarted)).preferences.stream).toBe(false);
  expect((await database(restarted)).preferences.autoTitle).toBe(false);
  await press(restarted, "清空聊天");
  expect(restarted.shows("0")).toBe(true);
});

test("清空失败保留当前数据库内容", async () => {
  const old = await harness();
  await press(old, "创建对话");
  await press(old, "存储草稿");
  const app = await open("./StorageHarness.tsx", { host: { params: { failClear: true } } }, old);
  const before = await database(old);
  await press(app, "清空聊天");
  expect(app.shows("ERROR:Error: 写入失败")).toBe(true);
  expect(await database(app)).toEqual(before);
});

const modelConfig = JSON.stringify({ version: 1, activeProviderId: "local", providers: [{
  id: "local", name: "本机", modelIds: ["chat"], selectedModel: "chat", updatedAt: 1, baseUrl: "https://chat.example/v1",
}] });
const endpoint = "POST https://chat.example/v1/chat/completions";

test("关闭流式和自动标题后，实际请求使用完整响应，聊天快捷键修改的偏好可重启恢复", async () => {
  const app = await open("./StorageHarness.tsx", { storage: { "dewdrop.models.config.v1": modelConfig },
    network: { [endpoint]: { body: { choices: [{ message: { content: "完整回复" } }] } } } });
  await press(app, "关闭偏好");
  await press(app, "进入新对话");
  await app.waitFor("完整");
  await press(app, "发送测试消息");
  await app.waitFor("完整回复");
  // JSON replies also deliver an onToken preview before the SQLite commit.
  await app.waitUntil(() => app.enabled("切换模式"));
  expect(JSON.parse(app.requests()[0].body ?? "{}").stream).toBe(false);
  const chat = (await database(app)).conversations[0];
  expect(chat.title).toBe("世界");
  expect(chat.messages.map(m => m.content)).toEqual(["问题", "完整回复"]);
  await press(app, "切换模式");
  await app.waitFor("流式");
  const next = await restart(app);
  await press(next, "偏好读取");
  expect((await database(next)).preferences.stream).toBe(true);
  expect((await database(next)).preferences.autoTitle).toBe(false);
});

test("GE05 同一时刻连续提交重生成只调用一次，只建立一个新分支", async () => {
  let n = 0;
  const app = await open("./StorageHarness.tsx", { storage: { "dewdrop.models.config.v1": modelConfig },
    network: { [endpoint]: () => ({ body: { choices: [{ message: { content: `回复${++n}` } }] } }) } });
  await press(app, "进入新对话");
  await app.waitFor("流式");
  await press(app, "发送测试消息");
  await app.waitFor("回复1");
  await app.waitUntil(() => app.enabled("切换模式"));
  await press(app, "连续提交重生成");
  await app.waitFor("回复2");
  await app.waitUntil(() => app.enabled("切换模式"));
  const chat = (await database(app)).conversations[0];
  expect(chat.branchId).toBe(2);
  expect(chat.messages[1].versions).toBe(2);
  expect(chat.messages.map(m => m.content)).toEqual(["问题", "回复2"]);
  expect(app.requests()).toHaveLength(2);
});

test("SQLite 在未结束的流式请求中清空，取消请求、清除当前界面和列表，并拒绝后续发送", async () => {
  const app = await open("./StorageHarness.tsx", { storage: { "dewdrop.models.config.v1": modelConfig },
    network: { [endpoint]: { body: 'data: {"choices":[{"delta":{"content":"部分回复"}}]}\n\n', open: true } } });
  await press(app, "进入新对话");
  await app.waitFor("列表数量1");
  await press(app, "发送测试消息");
  await app.waitFor("部分回复");
  await press(app, "清空聊天");
  await app.waitFor("已清空");
  expect(app.shows("部分回复")).toBe(false);
  expect(app.shows("列表数量0")).toBe(true);
  await press(app, "发送测试消息");
  expect(app.requests().length).toBe(1);
  expect((await database(app)).conversations).toEqual([]);
});

test("纯文字按类型和选择顺序分段，保留普通标点并省略空分区", () => {
  const snapshots: StoredCardSnapshot[] = [
    { id: "world", category: "世界书", name: "地图", content: "港湾", sourceUpdatedAt: "2026-01-01", order: 0 },
    { id: "role1", category: "角色卡", name: "A&B", content: "1 < 2", sourceUpdatedAt: "2026-01-01", order: 0 },
    { id: "role2", category: "角色卡", name: "B", content: "第二角色", sourceUpdatedAt: "2026-01-01", order: 1 },
    { id: "extra", category: "补充卡", name: "补充", content: "叙事", sourceUpdatedAt: "2026-01-01", order: 0 },
  ];
  expect(buildStructuredSystemPrompt("规则", snapshots.reverse())).toBe(
    "规则\n\n【角色】A&B\n1 < 2\n\n【角色】B\n第二角色\n\n【世界书】\n港湾\n\n【补充卡】\n叙事");
  expect(buildStructuredSystemPrompt("规则", [])).toBe("规则");
  expect(buildStructuredSystemPrompt("", [snapshots[0]])).toBe("【补充卡】\n叙事");
});

test("损坏的旧版数据与偏好不被默认值覆盖", async () => {
  const values = { "dewdrop.data.v1": "broken-old-content", "dewdrop.chatPreferences.v1": "{broken" };
  const app = await harness(values);
  await app.waitFor("无法打开本机数据");
  for (const [name, value] of Object.entries(values)) expect(app.storage()[name]).toBe(value);
});

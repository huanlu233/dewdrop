import { expect, test, type StubResponse } from "nsh/test";
import { assessContext, draftCost, editedInput, effectiveContext, quotesLaterText, smartCount, smartThreshold, unknownWindow } from "../shared/chat/compression";
import { compressionDefaults, type StoredConversation } from "../shared/persistence/types";
import { open, database } from "./sqliteDriver";
import { replacement } from "../shared/chat/generation";

const time = "2026-12-20T10:00:00.000Z";
const prefs = { ...compressionDefaults, autoCompress: true, stream: true, autoTitle: true };
const baseUrl = "https://summary.example/v1";
const route = "POST " + baseUrl + "/chat/completions";

function history(count: number, length: number): StoredConversation {
  const messages = Array.from({ length: count }, (_, i) => [
    { id: "u" + i, role: "user" as const, createdAt: time, content: "提问【" + i + "】" },
    { id: "a" + i, role: "assistant" as const, createdAt: time, content: "回答【" + i + "】" + "雾".repeat(length) },
  ]).flat();
  return { id: "test", title: "雾港", titleMode: "manual", createdAt: time, updatedAt: time,
    modelProfileId: "p", modelId: "m", officialSystemPrompt: "遵守设定", draft: "未发送", summaries: [],
    cardSnapshots: (["角色卡", "世界书", "补充卡"] as const).map((category, order) =>
      ({ category, order, name: category, content: category + "正文", id: "card" + order, sourceUpdatedAt: time })),
    messages };
}

test("GE01–03 重做仅使用分叉前的连续摘要和原文，指导参考独立计费且不进入压缩", () => {
  const chat = history(30, 100);
  chat.messages.unshift({ id: "intro", role: "assistant", content: "开场", createdAt: time });
  chat.summaries = [0, 10, 20].map(i => ({ firstTurn: i + 1, lastTurn: i + 10,
    firstMessageId: "u" + i, lastMessageId: "a" + (i + 9), content: "摘要【" + i + "】" }));
  const targetMessageId = "a11";
  const limits = { context: 65536, maxTokens: 200 };
  const normal = replacement(chat, { mode: "regenerate", targetMessageId }, limits, prefs);
  expect(normal.messages.slice(1).map(m => m.content)).toEqual(["开场", "提问【10】", chat.messages[22].content, "提问【11】"]);
  expect(normal.messages[0].content.includes("摘要【0】")).toBe(true);
  expect(normal.messages[0].content.includes("摘要【10】")).toBe(false);
  expect(normal.messages).toEqual(replacement(chat, { mode: "resend", targetMessageId: "u11" }, limits, prefs).messages);
  expect(replacement(chat, { mode: "edit-resend", targetMessageId: "u11", text: "改写" }, limits, prefs).messages.at(-1)?.content).toBe("改写");
  const guidance = "只在这次使用";
  const guided = (referenceOriginal: boolean, context = 65536) => replacement(chat,
    { mode: "guided", targetMessageId, guidance, referenceOriginal }, { ...limits, context }, prefs);
  const without = guided(false);
  expect(without.messages.at(-1)?.content.includes(guidance)).toBe(true);
  expect(without.messages.at(-1)?.content.includes("回答【11】")).toBe(false);
  expect(guided(true).messages.at(-1)?.content.includes("回答【11】")).toBe(true);
  expect(guided(true).input > without.input && without.input > normal.input).toBe(true);
  chat.messages[24].content = "长".repeat(3000);
  let reason = "";
  try { guided(true, 1500); } catch (e) { reason = String(e); }
  expect(reason.includes("关闭参考原回答")).toBe(true);
  expect(guided(false, 1500).messages).toEqual(without.messages);
  const saved = { ...chat, summaries: chat.summaries.slice(0, 1) };
  const plan = assessContext(effectiveContext(saved, "继续"), limits, prefs, 2).plan!;
  expect(JSON.stringify(plan.messages).includes(guidance)).toBe(false);
  expect(JSON.stringify(effectiveContext(saved, "继续").messages).includes(guidance)).toBe(false);
});

test("智能触发按最近十轮估算，按净释放目标选取完整轮次并保留最近一轮", () => {
  const threshold = (size: number) => smartThreshold(1_000_000, 40_000, 2500, 10_000,
    [900_000, ...Array(10).fill(size)]);
  expect(threshold(3000)).toBe(850_000);
  expect(threshold(40_000)).toBe(830_000);
  for (const [size, count] of [[1000, 152], [4000, 38], [10_000, 16]]) {
    expect(smartCount(Array(300).fill(size), 1_000_000, 850_000, 850_000, 2000)).toBe(count);
  }
  expect(smartCount([80_000, 2000, 6000], 1_000_000, 850_000, 850_000, 2000)).toBe(2);
  expect(smartCount([2000, 100_000], 1_000_000, 850_000, 850_000, 2000)).toBe(0);
});

test("自定义模式只替换最早完整轮次，连续摘要保留全部参考且不重复目标", () => {
  const chat = history(300, 100);
  chat.messages.unshift({ id: "intro", role: "assistant", content: "开场白", createdAt: time });
  const context = effectiveContext(chat);
  const window = Math.floor(context.input / 0.85);
  const first = assessContext(context, { context: window, maxTokens: 1000 }, prefs).plan!;
  expect(first.target).toEqual({ firstTurn: 1, lastTurn: 50, firstMessageId: "u0", lastMessageId: "a49" });
  expect(assessContext(context, { context: window + 1, maxTokens: 1000 }, prefs).plan).toBe(undefined);
  chat.summaries.push({ ...first.target, content: "早期银色胸针" });
  chat.messages.push(...history(350, 100).messages.slice(600));
  const second = assessContext(effectiveContext(chat), { context: window, maxTokens: 1000 }, prefs).plan!;
  expect(second.target).toEqual({ firstTurn: 51, lastTurn: 100, firstMessageId: "u50", lastMessageId: "a99" });
  const input = second.messages.map(m => m.content).join("\n");
  for (const key of ["开场白", "遵守设定", "角色卡正文", "世界书正文", "补充卡正文", "早期银色胸针", "提问【50】", "回答【349】"]) {
    expect(input.split(key)).toHaveLength(2);
  }
  expect(input.includes("回答【49】")).toBe(false);
  expect(input.includes("未发送")).toBe(false);
  const marked = input.split("【待压缩记录开始】\n")[1].split("\n【待压缩记录结束】")[0];
  expect(marked.startsWith("提问【50】")).toBe(true);
  expect(marked.includes("回答【99】")).toBe(true);
  expect(marked.includes("提问【100】")).toBe(false);
  chat.summaries.push({ ...second.target, content: "后续约定" });
  const next = effectiveContext(chat, "当前输入");
  expect(next.messages).toHaveLength(503);
  expect(next.messages[0].content.indexOf("早期银色胸针") < next.messages[0].content.indexOf("后续约定")).toBe(true);
  expect(next.messages[1].content).toBe("开场白");
  expect(next.messages[2].content).toBe("提问【100】");
  expect(next.messages.at(-1)?.content).toBe("当前输入");
  expect(chat.messages).toHaveLength(701);
});

test("拒绝仅在后续原文或当前输入里出现的剧透，目标已提过的原话可保留", () => {
  const chat = history(2, 50);
  chat.messages[1].content = "陌生人戴着一枚银色胸针。";
  chat.messages[3].content = "三周后才揭晓，戴着一枚银色胸针的人其实是幕后主使杜衡。";
  const summary = { firstTurn: 1, lastTurn: 1, firstMessageId: "u0", lastMessageId: "a0", content: "戴着一枚银色胸针" };
  expect(quotesLaterText(chat, summary)).toBe(false);
  expect(quotesLaterText(chat, { ...summary, content: "后来才知道他是幕后主使杜衡。" })).toBe(true);
  expect(quotesLaterText(chat, { ...summary, content: "钥匙能打开海底金库" }, "钥匙能打开海底金库！")).toBe(true);
});

test("压缩与回复独立预留空间，不足轮数、未知窗口或超长输入不会静默截断", () => {
  const chat = history(5, 500);
  const context = effectiveContext(chat);
  const limits = { context: context.input + 80, maxTokens: 30 };
  expect(assessContext(context, {}, prefs).warning).toBe(unknownWindow);
  expect(assessContext(context, limits, prefs).warning?.includes("不足 50 轮")).toBe(true);
  const custom = { ...prefs, compressionTurns: 2 };
  const noRoom = assessContext(context, limits, custom);
  expect(noRoom.fits).toBe(true);
  expect(noRoom.plan).toBe(undefined);
  expect(noRoom.warning?.includes("完整参考")).toBe(true);
  const tooLong = assessContext(effectiveContext(chat, "长".repeat(4000)), limits, custom);
  expect(tooLong.fits).toBe(false);
  expect(tooLong.plan).toBe(undefined);
  expect(assessContext(context, { context: 3000, maxTokens: 2950 }, { ...prefs, smartCompress: true })
    .warning?.includes("阈值")).toBe(true);
  expect(assessContext(effectiveContext(history(0, 0), "草稿"), limits, custom).plan).toBe(undefined);
});

const reply = (content: string, finish_reason = "stop") => ({ choices: [{ message: { content }, finish_reason }] });

test("明细之和等于实际发送估算，手动压缩遵守窗口限制且只覆盖指定完整轮次", () => {
  const chat = history(10, 180);
  const context = effectiveContext(chat);
  const manual = { ...prefs, autoCompress: false, smartCompress: true };
  const limits = { context: 100000, maxTokens: 256 };
  const preview = assessContext(context, limits, manual, 3).plan!;
  expect(preview.target.lastTurn).toBe(3);
  expect(preview.input > context.input).toBe(true);
  expect(assessContext(context, limits, manual).plan).toBe(undefined);
  for (const n of [0, 1.5, -1, 11]) expect(assessContext(context, limits, manual, n).plan).toBe(undefined);
  expect(assessContext(context, {}, manual, 3).warning).toBe(unknownWindow);
  expect(assessContext(context, { context: context.input + 1, maxTokens: 64 }, manual, 3).plan).toBe(undefined);
  chat.summaries.push({ ...preview.target, content: "银色胸针 <保密>" });
  const next = effectiveContext(chat);
  expect(Object.values(next.parts).every(n => n > 0)).toBe(true);
  expect(Object.values(next.parts).reduce((sum, n) => sum + n, 0) + draftCost(chat.draft))
    .toBe(effectiveContext(chat, chat.draft).input);
  expect(assessContext(next, limits, manual, 2).plan!.target.firstTurn).toBe(4);
  const edited = "改成 $& 和 <铜钥匙>";
  expect(editedInput(next, chat.summaries[0], edited)).toBe(
    effectiveContext({ ...chat, summaries: [{ ...chat.summaries[0], content: edited }] }).input);
});

async function manualApp(mobile: boolean, response: StubResponse, previous?: Awaited<ReturnType<typeof open>>) {
  const chat = history(5, 220);
  chat.cardSnapshots[1].content = '<worldbook name="本地书名" author="本地作者" version="私有版本">' +
    '<description>本地简介</description><entry title="本地标题">港口封航。</entry></worldbook>';
  const storage = { "dewdrop.welcome.v1": "done",
    "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [], conversations: [chat] }),
    "dewdrop.models.config.v1": JSON.stringify({ version: 1, activeProviderId: "p", providers: [
      { id: "p", name: "服务", modelIds: ["m"], selectedModel: "m", context: 32000, maxTokens: 256,
        updatedAt: 1, baseUrl },
    ] }) };
  const app = await open(mobile ? "./PreviewHarness.tsx" : "./DesktopHarness.tsx", {
    platform: "windows", width: mobile ? 390 : 1120, height: mobile ? 650 : 820, storage,
    network: { [route]: req => JSON.parse(req.body ?? "{}").stream ? { body: reply("继续查案") } : response }
  }, previous);
  if (mobile) await app.press("打开最近聊天");
  await app.waitFor("雾港");
  await app.press("雾港");
  await app.waitFor("m");
  return app;
}

for (const mobile of [false, true]) {
  test((mobile ? "手机" : "桌面") + "手动确认、修改摘要、重启后使用新内容且保留原文和草稿", async () => {
    const app = await manualApp(mobile, { body: reply("银色胸针") });
    await app.press("上下文详情");
    await app.waitFor("上下文用量");
    expect(app.shows("当前草稿")).toBe(true);
    expect(app.shows("历史摘要")).toBe(true);
    await app.press("手动压缩");
    await app.waitFor("手动压缩轮数");
    await app.clear("手动压缩轮数");
    expect(app.enabled("确认压缩")).toBe(false);
    await app.type("手动压缩轮数", "2");
    await app.waitFor("第 1 至 2 轮");
    expect(app.requests()).toHaveLength(0);
    await app.press("确认压缩");
    await app.waitUntil(() => app.texts().some(t => t.startsWith("已压缩第 1 至 2 轮")));
    expect(app.requests()).toHaveLength(1);
    expect(app.requests()[0].body!.includes("未发送")).toBe(false);
    expect(app.requests()[0].body!.includes("回答【4】")).toBe(true);
    const summaryRequest = app.requests()[0].body!;
    expect(summaryRequest).toContain("港口封航。");
    for (const privateText of ["本地", "私有版本", "<", "&lt;"]) expect(summaryRequest).not.toContain(privateText);
    await app.press("上下文详情");
    await app.press("对话摘要 · 1");
    await app.press("第 1 至 2 轮");
    expect(app.value("摘要正文")).toBe("银色胸针");
    await app.clear("摘要正文");
    expect(app.enabled("保存摘要")).toBe(false);
    await app.type("摘要正文", "金色胸针 <线索>");
    await app.press("保存摘要");
    await app.waitFor("对话摘要");
    const saved = await database(app);
    expect(saved.preferences.autoCompress).toBe(false);
    expect(saved.conversations[0].draft).toBe("未发送");
    expect(saved.conversations[0].messages).toEqual(history(5, 220).messages);
    expect(saved.conversations[0].summaries[0].content).toBe("金色胸针 <线索>");
    const next = await manualApp(mobile, { error: "不应再压缩" }, app);
    await next.press("发送消息");
    await next.waitFor("继续查案");
    expect(next.requests()).toHaveLength(1);
    const body = next.requests()[0].body!;
    expect(body).toContain("港口封航。");
    expect(body).not.toContain("本地");
    expect(body).toContain("【对话摘要 · 第 1 至 2 轮】");
    expect(body.includes("金色胸针 <线索>")).toBe(true);
    expect(body.includes("银色胸针")).toBe(false);
    expect(body.includes("提问【0】")).toBe(false);
    expect(body.includes("提问【2】")).toBe(true);
  });
}

test("手动取消后可再次确认，不会自动重试或修改原文", async () => {
  const app = await manualApp(false, { open: true });
  for (let n = 1; n <= 2; n++) {
    await app.press("上下文详情");
    await app.press("手动压缩");
    await app.press("确认压缩");
    await app.waitFor("取消压缩");
    await app.press("取消压缩");
    await app.waitFor("已取消压缩，原文已保留");
    expect(app.requests()).toHaveLength(n);
  }
  expect((await database(app)).conversations[0].summaries).toHaveLength(0);
});

test("从聊天列表重新进入时，能看到后台完成的摘要", async () => {
  const app = await manualApp(false, { body: reply("旧馆的借书证"), delay: 1500 });
  await app.press("上下文详情");
  await app.press("手动压缩");
  await app.press("确认压缩");
  await app.waitFor("取消压缩");
  await app.press("返回");
  await app.waitFor("多选");
  await app.wait(1600);
  await app.press("雾港");
  await app.waitFor("m");
  await app.press("上下文详情");
  await app.press("对话摘要 · 1");
  await app.waitFor("旧馆的借书证");
  expect(app.requests()).toHaveLength(1);
});

test("千轮对话打开在末尾，可翻阅开头再回到末尾并完整发送历史", async () => {
  const chat = history(1000, 80);
  const storage = { "dewdrop.welcome.v1": "done",
    "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [], conversations: [chat] }),
    "dewdrop.models.config.v1": JSON.stringify({ version: 1, activeProviderId: "p", providers: [
      { id: "p", name: "服务", modelIds: ["m"], selectedModel: "m", context: 1000000,
        updatedAt: 1, baseUrl },
    ] }) };
  const app = await open("./DesktopHarness.tsx", { platform: "windows", width: 1120, height: 820, storage,
    network: { [route]: { headers: { "content-type": "text/event-stream" },
      body: 'data: {"choices":[{"delta":{"content":"继续"}}]}\n\ndata: {"choices":[{"delta":{"content":"调查"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' } } });
  await app.waitFor("雾港");
  await app.press("雾港");
  await app.waitFor("提问【999】");
  expect(app.shows("提问【0】")).toBe(false);
  await app.wheel("消息列表", { y: -1000000 });
  await app.waitFor("提问【0】");
  await app.wheel("消息列表", { y: 1000000 });
  await app.waitFor("提问【999】");
  await app.clear("消息草稿");
  await app.type("消息草稿", "追问");
  await app.press("发送消息");
  await app.waitFor("继续调查");
  await app.waitFor("发送消息");
  expect(JSON.parse(app.requests()[0].body!).messages).toHaveLength(2002);
  const saved = (await database(app)).conversations[0];
  expect(saved.messages).toHaveLength(2002);
  expect(saved.messages.slice(-2).map(m => m.content)).toEqual(["追问", "继续调查"]);
});

async function launch(summary: StubResponse, restart?: Awaited<ReturnType<typeof open>>) {
  const chat = history(16, 190);
  chat.draft = "";
  const storage = { "dewdrop.welcome.v1": "done",
    "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [], conversations: [chat] }),
    "dewdrop.models.config.v1": JSON.stringify({ version: 1, activeProviderId: "p", providers: [
      { id: "p", name: "服务", modelIds: ["m", "other"], selectedModel: "m", context: 4200, maxTokens: 128,
        updatedAt: 1, baseUrl },
    ] }) };
  const app = await open("./DesktopHarness.tsx", { platform: "windows", width: 1120, height: 820, storage,
    network: { [route]: req => JSON.parse(req.body ?? "{}").stream ? { body: reply("照常回答") } : summary } }, restart);
  await app.press("设置");
  await app.press("对话与输出");
  await app.waitFor("自动压缩");
  await app.press("自动压缩");
  if (!restart) {
    await app.waitFor("智能压缩");
    await app.press("智能压缩");
    await app.waitUntil(() => !app.shows("触发阈值"));
  } else await app.waitUntil(() => !app.shows("智能压缩"));
  await app.press("返回");
  await app.waitFor("雾港");
  await app.press("雾港");
  await app.waitFor("m");
  return app;
}

async function send(app: Awaited<ReturnType<typeof open>>, value: string) {
  await app.type("消息草稿", value);
  await app.press("发送消息");
  await app.waitFor(value);
  await app.waitFor("发送消息");
}

test("后台压缩期间可继续聊天，关闭自动压缩并重启仍使用已有摘要", async () => {
  const app = await launch({ body: reply("保留银色胸针"), delay: 3000 });
  await send(app, "继续追问");
  await app.waitFor("取消压缩");
  await send(app, "继续第二次追问");
  await app.type("消息草稿", "编辑中的草稿");
  await app.waitUntil(() => app.texts().some(t => t.startsWith("已压缩第")), { timeout: 6000 });
  const saved = (await database(app)).conversations[0];
  expect(saved.messages).toHaveLength(36);
  expect(saved.summaries).toHaveLength(1);
  expect(saved.draft).toBe("编辑中的草稿");
  expect(app.requests()).toHaveLength(3);
  const summary = app.requests().map(r => JSON.parse(r.body!)).find(body => !body.stream);
  expect(summary.max_tokens).toBe(128);
  expect(JSON.stringify(summary.messages).includes("回答【15】")).toBe(true);
  const next = await launch({ error: "不能调用压缩" }, app);
  await next.clear("消息草稿");
  await send(next, "重启后继续");
  expect(next.requests()).toHaveLength(1);
  const body = next.requests()[0].body!;
  expect(body.includes("保留银色胸针")).toBe(true);
  expect(body.includes("提问【0】")).toBe(false);
  expect(body.includes("继续第二次追问")).toBe(true);
  expect((await database(next)).conversations[0].messages[0].content).toBe("提问【0】");
});

for (const [reason, response] of [
  ["输出被截断", { body: reply("未完成", "length") }],
  ["输出为空", { body: reply(" ") }],
  ["未节省空间", { body: reply("字".repeat(2000)) }],
  ["服务失败", { status: 500 }],
] as const) {
  test(reason + "时保留原始对话且不循环请求", async () => {
    const app = await launch(response);
    await send(app, "保留原文");
    await app.waitUntil(() => app.texts().some(t => t.includes("压缩失败")));
    expect((await database(app)).conversations[0].summaries).toHaveLength(0);
    expect(app.requests()).toHaveLength(2);
  });
}

test("取消压缩和切换模型都不覆盖草稿或写入迟到的摘要", async () => {
  const app = await launch({ open: true });
  await send(app, "触发压缩");
  await app.waitFor("取消压缩");
  await app.type("消息草稿", "保留这段草稿");
  await app.press("取消压缩");
  await app.waitFor("已取消压缩，原文已保留");
  await app.press("发送消息");
  await app.waitFor("发送消息");
  await app.waitFor("取消压缩");
  await app.type("消息草稿", "换模型时的草稿");
  await app.press("模型与思考强度");
  await app.press("打开模型列表");
  await app.press("模型 服务 · other");
  await app.keyboard.press("escape");
  await app.waitFor(unknownWindow);
  const chat = (await database(app)).conversations[0];
  expect(chat.draft).toBe("换模型时的草稿");
  expect(chat.summaries).toHaveLength(0);
  expect(chat.modelId).toBe("other");
});

test("删除压缩中的对话后，后台结果不会重建对话或写入新对话", async () => {
  const app = await launch({ body: reply("旧对话摘要"), delay: 1800 });
  await send(app, "触发压缩");
  await app.waitFor("取消压缩");
  await app.press("返回");
  await app.waitFor("多选");
  await app.press("多选");
  await app.press("选择 雾港");
  await app.press("删除");
  await app.press("确认删除");
  await app.waitFor("暂无最近聊天");
  await app.press("新建对话");
  await app.waitFor("对话名称");
  await app.press("开始对话");
  await app.waitFor("消息草稿");
  await app.type("消息草稿", "另一份草稿");
  await app.wait(1900);
  const { conversations } = await database(app);
  expect(conversations).toHaveLength(1);
  expect(conversations[0].summaries).toHaveLength(0);
  expect(conversations[0].draft).toBe("另一份草稿");
});

for (const mode of ["粘贴", "逐字输入"]) {
  test(mode + "超长消息超过两种请求的窗口时不发请求并保留草稿", async () => {
    const app = await launch({ error: "不应调用" });
    const draft = "长".repeat(800);
    if (mode === "粘贴") await app.paste("消息草稿", { text: draft });
    else await app.type("消息草稿", draft);
    expect(app.value("消息草稿")).toBe(draft);
    await app.press("发送消息");
    await app.waitUntil(() => app.shows("发送消息"), { timeout: 30000 });
    expect(app.texts().filter(t => t.includes("缩短本次输入"))).toHaveLength(1);
    expect(app.requests()).toHaveLength(0);
    const chat = (await database(app)).conversations[0];
    expect(chat.draft).toBe(draft);
    expect(chat.messages).toHaveLength(32);
  });
}

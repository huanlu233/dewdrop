import { expect, test, type App, type OpenOptions, type StubResponse } from "nsh/test";
import { open, database } from "./sqliteDriver";

const time = "2026-12-20T08:00:00.000Z";
const route = "POST https://redo.example/v1/chat/completions";
const messages = ["开场白", "原问题", "旧回答", "后续问题", "后续剧情"].map((content, i) =>
  ({ id: "m" + i, role: i % 2 ? "user" : "assistant", content, createdAt: time }));
const reply = { body: { choices: [{ message: { content: "新版回答" }, finish_reason: "stop" }] } };
const streamReply = (content: string, reason = "stop") => ({ headers: { "content-type": "text/event-stream" },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }] })}\n\ndata: [DONE]\n\n` });
async function launch(response: StubResponse | (() => StubResponse) = reply, stream = true, options: OpenOptions = {},
  context = 65536, initial = messages) {
  const app = await open("./ConversationHarness.tsx", { platform: "android", width: 390, height: 844,
    storage: { "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [], conversations: [{ id: "chat-ui", title: "剧情",
      titleMode: "manual", createdAt: time, updatedAt: time, modelProfileId: "p", modelId: "model", officialSystemPrompt: "",
      cardSnapshots: [], messages: initial, draft: "原草稿" }] }),
      "dewdrop.chatPreferences.v1": JSON.stringify({ stream, autoCompress: false }),
      "dewdrop.models.config.v1": JSON.stringify({ version: 1, activeProviderId: "p", providers: [{ id: "p", name: "测试服务",
        baseUrl: "https://redo.example/v1", modelIds: ["model"], selectedModel: "model", context, updatedAt: 1 }] }) },
    network: { [route]: response }, ...options });
  await app.waitFor("model");
  return app;
}
const saved = async (app: App) => (await database(app)).conversations[0];
const requests = (app: App) => app.requests().filter(r => "POST " + r.url === route);
const desktop = { platform: "windows", width: 1120, height: 840 } as const;

test("PC 右键菜单区分开场白、问题和回答，复制与原地编辑不调用模型", async () => {
  const app = await launch(reply, false, desktop);
  const menu = () => ["复制", "编辑", "重新发送", "编辑并重发", "重新生成", "指导重生成", "对话分支"]
    .filter(label => app.shows("右键 " + label));
  await app.rightClick("消息 m0");
  expect(app.menu()).toBe(null);
  expect(menu()).toEqual(["复制", "编辑", "对话分支"]);
  await app.press("右键 复制");
  await app.waitFor("已复制内容");
  expect(menu()).toEqual([]);
  expect(app.clipboard()).toBe("开场白");
  await app.press("复制 m1");
  expect(app.clipboard()).toBe("原问题");
  await app.rightClick("消息 m1");
  expect(menu()).toEqual(["复制", "编辑", "重新发送", "编辑并重发", "对话分支"]);
  await app.keyboard.press("escape");
  expect(menu()).toEqual([]);
  await app.rightClick("消息 m2");
  expect(menu()).toEqual(["复制", "编辑", "重新生成", "指导重生成", "对话分支"]);
  await app.press("右键 编辑");
  await app.waitFor("消息正文");
  expect(menu()).toEqual([]);
  expect(app.enabled("保存")).toBe(false);
  await app.clear("消息正文");
  await app.type("消息正文", "  ");
  expect(app.enabled("保存")).toBe(false);
  await app.clear("消息正文");
  await app.type("消息正文", "修订回答");
  await app.keyboard.press("escape");
  await app.waitFor("继续编辑");
  await app.press("继续编辑");
  expect(app.value("消息正文")).toBe("修订回答");
  await app.press("保存");
  await app.waitFor("已保存修改");
  expect(app.shows("修订回答")).toBe(true);
  await app.press("复制 m2");
  expect(app.clipboard()).toBe("修订回答");
  await app.press("编辑 m0");
  await app.type("消息正文", "草稿");
  await app.press("消息操作遮罩", { position: { x: 4, y: 4 } });
  await app.press("放弃修改");
  const chat = await saved(app);
  expect(chat.messages.map(m => m.content)).toEqual(["开场白", "原问题", "修订回答", "后续问题", "后续剧情"]);
  expect(chat.draft).toBe("原草稿");
  expect(requests(app)).toHaveLength(0);
});

test("PC 小窗口右键切换目标，支持外部点击关闭和键盘选取", async () => {
  const initial = messages.slice(0, 3).map(m => m.id === "m1" ? { ...m, content: "嗯" } : m);
  const app = await launch(reply, false, { ...desktop, width: 800, height: 560 }, 65536, initial);
  await app.rightClick("消息 m1");
  await app.hover("右键 编辑并重发");
  await app.press("右键 编辑并重发");
  await app.waitFor("消息正文");
  expect(app.value("消息正文")).toBe("嗯");
  await app.press("关闭消息操作");
  await app.rightClick("消息 m1");
  await app.rightClick("消息 m2");
  expect(app.shows("右键 重新发送")).toBe(false);
  expect(app.shows("右键 重新生成")).toBe(true);
  await app.keyboard.press("home");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("消息正文");
  expect(app.value("消息正文")).toBe("旧回答");
  await app.press("关闭消息操作");
  await app.rightClick("消息 m1");
  await app.press("复制 m2");
  expect(app.shows("右键 复制")).toBe(false);
  expect(requests(app)).toHaveLength(0);
});

test("PC 指导重生成排除原回答，回答版本和顶栏分支切换恢复各自草稿", async () => {
  const app = await launch(reply, true, desktop);
  await app.press("指导重生成 m2");
  await app.waitFor("生成要求");
  expect(app.accessibility("参考原回答")?.selected).toBe(true);
  await app.type("生成要求", "只写对话");
  await app.press("参考原回答");
  await app.press("消息操作确认");
  await app.waitFor("2/2");
  const body = requests(app)[0].body!;
  expect(body).toContain("只写对话");
  for (const text of ["旧回答", "后续剧情", "原草稿"]) expect(body).not.toContain(text);
  const next = await saved(app);
  expect(next.messages.map(m => m.content)).toEqual(["开场白", "原问题", "新版回答"]);
  expect(next.draft).toBe("");
  await app.type("消息草稿", "新分支草稿");
  await app.rightClick("消息 " + next.messages[2].id);
  expect(app.texts().filter(t => t === "2/2")).toHaveLength(2);
  expect(app.texts().filter(t => t === "分支 02")).toHaveLength(2);
  await app.press("右键 回答版本");
  await app.waitFor("版本 1");
  expect(app.accessibility("版本 2")?.selected).toBe(true);
  await app.press("版本 1");
  await app.waitFor("后续剧情");
  expect(app.value("消息草稿")).toBe("原草稿");
  await app.press("对话分支");
  await app.waitFor("分支 02");
  await app.press("分支 02");
  await app.waitFor("新版回答");
  expect(app.value("消息草稿")).toBe("新分支草稿");
  expect(requests(app)).toHaveLength(1);
});

test("PC 编辑并重发创建消息版本，切回后普通重发保留原问题", async () => {
  const app = await launch(reply, false, desktop);
  await app.press("编辑并重发 m1");
  await app.clear("消息正文");
  await app.type("消息正文", "改写的问题");
  await app.press("消息操作确认");
  await app.waitFor("新版回答");
  const next = await saved(app);
  expect(next.messages.map(m => m.content)).toEqual(["开场白", "改写的问题", "新版回答"]);
  expect(requests(app)[0].body).not.toContain("原问题");
  await app.press("消息版本 " + next.messages[1].id);
  await app.waitFor("版本 1");
  await app.press("版本 1");
  await app.waitFor("后续剧情");
  await app.press("重新发送 m1");
  await app.waitFor("新版回答");
  const resent = await saved(app);
  expect(resent.messages[1].id).toBe("m1");
  expect(resent.messages[2].versions).toBe(2);
  expect(resent.branchId).toBe(3);
  expect(requests(app)).toHaveLength(2);
});

test("PC 最小窗口长文指导失败后保留要求和选项，重试成功", async () => {
  let count = 0;
  const initial = messages.slice(0, 3).map(m => m.id === "m2" ? { ...m, content: "雾".repeat(1000) } : m);
  const app = await launch(() => ++count === 1 ? { error: "offline" } : reply, false,
    { ...desktop, width: 800, height: 560, reducedMotion: true }, 65536, initial);
  await app.press("指导重生成 m2");
  await app.press("展开原回答");
  await app.press("收起原回答");
  await app.type("生成要求", "请再试一次");
  await app.press("参考原回答");
  const button = app.layout("消息操作确认")!;
  expect(button.x >= 0 && button.y >= 0 && button.x + button.width <= 800 && button.y + button.height <= 560).toBe(true);
  await app.press("消息操作确认");
  await app.waitUntil(() => requests(app).length === 1 && app.shows("生成要求") && app.enabled("消息操作确认"));
  expect(app.value("生成要求")).toBe("请再试一次");
  expect(app.accessibility("参考原回答")?.selected).toBe(false);
  expect((await saved(app)).messages).toEqual(initial);
  await app.press("消息操作确认");
  await app.waitFor("新版回答");
  expect(requests(app)).toHaveLength(2);
  expect(requests(app)[1].body).toBe(requests(app)[0].body);
});

test("PC 生成期间只允许复制，停止后恢复原分支和草稿", async () => {
  const app = await launch({ open: true }, true, desktop);
  await app.press("重新生成 m4");
  await app.waitFor("正在回复…");
  expect(app.enabled("对话分支")).toBe(false);
  expect(app.enabled("编辑 m1")).toBe(false);
  expect(app.enabled("复制 m1")).toBe(true);
  await app.rightClick("消息 m1");
  expect(app.enabled("右键 复制")).toBe(true);
  for (const label of ["编辑", "重新发送", "编辑并重发", "对话分支"]) expect(app.enabled("右键 " + label)).toBe(false);
  await app.keyboard.press("escape");
  await app.press("停止");
  await app.waitFor("后续剧情");
  expect(app.value("消息草稿")).toBe("原草稿");
  expect((await saved(app)).messages).toEqual(messages);
  expect(requests(app)).toHaveLength(1);
});

for (const mobile of [false, true]) {
  test((mobile ? "手机" : "PC") + " 停止指导重生成后查看其他消息，仍可恢复输入，明确放弃后清除", async () => {
    const app = await launch({ open: true }, true, mobile ? {} : desktop);
    const guide = async () => {
      if (mobile) {
        await app.longPress("消息 m2");
        if (!app.shows("生成要求")) await app.press("指导重生成");
      } else await app.press("指导重生成 m2");
      await app.waitFor("生成要求");
    };
    await guide();
    await app.type("生成要求", "保留这段要求");
    await app.press("参考原回答");
    await app.press(mobile ? "重新生成" : "消息操作确认");
    await app.waitUntil(() => requests(app).length === 1);
    await app.press("停止");
    await app.waitFor("后续剧情");
    if (mobile) await app.longPress("消息 m4");
    else await app.press("编辑 m4");
    await app.press("关闭消息操作");
    await guide();
    expect(app.value("生成要求")).toBe("保留这段要求");
    if (mobile) expect(app.shows("关")).toBe(true);
    else expect(app.accessibility("参考原回答")?.selected).toBe(false);
    await app.press("关闭消息操作");
    await app.press("放弃修改");
    if (mobile) await app.press("关闭消息操作");
    await guide();
    expect(app.value("生成要求")).toBe("");
    expect(requests(app)).toHaveLength(1);
  });
}

test("UI01–02 开场白、用户和回答长按菜单，窄屏长文编辑与放弃确认", async () => {
  const app = await launch(reply, true, { width: 320, height: 568, fontScale: 1.2 });
  expect(app.shows("复制")).toBe(false);
  await app.longPress("消息 m0");
  expect(app.shows("编辑")).toBe(true);
  expect(app.shows("重新生成")).toBe(false);
  await app.press("关闭消息操作");
  await app.longPress("消息 m1");
  expect(app.shows("编辑并重发")).toBe(true);
  await app.press("编辑");
  await app.clear("消息正文");
  expect(app.enabled("保存")).toBe(false);
  await app.setKeyboardHeight(210);
  await app.type("消息正文", "长文\n".repeat(50));
  const save = app.layout("保存")!;
  expect(save.y >= 0 && save.y + save.height <= 358).toBe(true);
  await app.setKeyboardHeight(0);
  await app.back();
  await app.waitFor("继续编辑");
  await app.press("放弃修改");
  await app.back();
  await app.longPress("消息 m2");
  await app.press("编辑");
  await app.clear("消息正文");
  await app.type("消息正文", "编辑回答");
  await app.press("保存");
  await app.waitFor("已保存修改");
  const chat = await saved(app);
  expect(chat.messages.map(m => m.content)).toEqual(["开场白", "原问题", "编辑回答", "后续问题", "后续剧情"]);
  expect(chat.draft).toBe("原草稿");
  expect(requests(app)).toHaveLength(0);
});

test("UI02 编辑时下滑不丢内容，点击遮罩确认后可以继续编辑", async () => {
  const app = await launch();
  await app.longPress("消息 m1");
  await app.press("编辑");
  await app.type("消息正文", "新增");
  await app.drag("编辑消息", { y: 180 });
  expect(app.value("消息正文")).toBe("原问题新增");
  // NSH hides the backdrop from accessibility. Locate the full-screen overlay by its style.
  let backdrop: string | undefined;
  for (let i = 1; i <= 512; i++) {
    const selector = "view:" + i;
    if (app.viewStyle(selector)?.backgroundColor?.toLowerCase() === "#1111114d" && app.layout(selector)?.height === 844) {
      backdrop = selector;
      break;
    }
  }
  expect(!!backdrop).toBe(true);
  await app.press(backdrop!, { position: { x: 8, y: 8 } });
  await app.waitFor("继续编辑");
  await app.press("继续编辑");
  expect(app.value("消息正文")).toBe("原问题新增");
  expect((await saved(app)).draft).toBe("原草稿");
});

test("GE02 UI04 减少动态效果、指导关闭参考，切换回答版本与分支，草稿隔离", async () => {
  const app = await launch(reply, true, { reducedMotion: true });
  await app.longPress("消息 m2");
  await app.press("指导重生成");
  expect(app.enabled("重新生成")).toBe(false);
  await app.type("生成要求", "临时要求");
  await app.press("参考原回答");
  await app.press("重新生成");
  await app.waitFor("2/2");
  const body = requests(app)[0].body!;
  expect(body.includes("临时要求")).toBe(true);
  for (const omitted of ["后续剧情", "旧回答", "原草稿"]) expect(body.includes(omitted)).toBe(false);
  const chat = await saved(app);
  expect(chat.messages.map(m => m.content)).toEqual(["开场白", "原问题", "新版回答"]);
  expect(chat.draft).toBe("");
  expect(app.shows("2/2")).toBe(true);
  expect(app.accessibility("消息 " + chat.messages[2].id)?.label).toContain("2/2");
  await app.type("消息草稿", "新版草稿");
  await app.longPress("消息 " + chat.messages[2].id);
  await app.press("回答版本");
  await app.waitFor("版本 1");
  await app.press("版本 1");
  await app.waitFor("后续剧情");
  expect((await saved(app)).draft).toBe("原草稿");
  await app.longPress("消息 m4");
  await app.press("对话分支");
  await app.waitFor("分支 02");
  await app.press("分支 02");
  await app.waitUntil(() => !app.shows("原始剧情"));
  expect((await saved(app)).draft).toBe("新版草稿");
  expect(requests(app)).toHaveLength(1);
});

for (const mobile of [false, true]) test((mobile ? "手机" : "PC") + " ME01 手工摘要失效后可以查阅，下一轮只使用修订后的原文", async () => {
  const initial = messages.map(m => m.id === "m2" ? { ...m, content: "旧回答".repeat(50) } : m);
  const app = await launch(reply, true, mobile ? {} : desktop, 65536, initial);
  await app.press("上下文详情");
  await app.press("手动压缩");
  await app.press("确认压缩");
  await app.waitUntil(() => app.texts().some(t => t.startsWith("已压缩第 1 至 1 轮")));
  await app.press("上下文详情");
  await app.press("对话摘要 · 1");
  await app.press("第 1 至 1 轮");
  await app.clear("摘要正文");
  await app.type("摘要正文", "手工内容请保留");
  await app.press("保存摘要");
  await app.waitFor("对话摘要");
  await app.press("返回上页");
  await app.press("关闭详情");
  if (mobile) {
    await app.longPress("消息 m2");
    await app.press("编辑");
  } else await app.press("编辑 m2");
  expect(app.texts().some(t => t.includes("失效摘要"))).toBe(true);
  await app.clear("消息正文");
  await app.type("消息正文", "修订回答");
  await app.press("保存");
  await app.waitFor("已保存修改");
  expect(requests(app)).toHaveLength(1);
  await app.press("上下文详情");
  await app.press("对话摘要 · 0");
  await app.press("查看失效摘要");
  await app.waitFor("手工内容请保留");
  await app.press("返回上页");
  await app.press("返回上页");
  await app.press("关闭详情");
  await app.press("发送消息");
  await app.waitFor("新版回答");
  expect(requests(app)[1].body).not.toContain("手工内容请保留");
  expect(requests(app)[1].body).toContain("修订回答");
});

for (const action of ["编辑", "切换"]) {
  test(`ME02 后台压缩期间${action}，迟到摘要失效`, async () => {
    const initial = messages.map(m => m.id === "m2" ? { ...m, content: "旧回答".repeat(50) } : m);
    let n = 0;
    const app = await launch(() => action === "切换" && !n++ ? reply : { ...reply, delay: 3000 }, true, {}, 65536, initial);
    if (action === "切换") {
      await app.longPress("消息 m4");
      await app.press("重新生成");
      await app.waitFor("2/2");
    }
    await app.press("上下文详情");
    await app.press("手动压缩");
    await app.press("确认压缩");
    await app.waitFor("取消压缩");
    await app.longPress("消息 m2");
    if (action === "切换") {
      await app.press("对话分支");
      await app.waitFor("原始剧情");
      await app.press("原始剧情");
      await app.waitFor("1/2");
    } else {
      await app.press("编辑");
      await app.type("消息正文", "追加修改");
      await app.press("保存");
      await app.waitFor("已保存修改");
    }
    expect(app.shows("取消压缩")).toBe(false);
    await app.wait(3100);
    expect((await saved(app)).summaries).toHaveLength(0);
    if (action === "切换") {
      await app.longPress("消息 m4");
      await app.press("对话分支");
      await app.waitFor("分支 02");
      await app.press("分支 02");
      await app.waitFor("2/2");
      expect((await saved(app)).summaries).toHaveLength(0);
    }
    expect(requests(app)).toHaveLength(action === "切换" ? 2 : 1);
  });
}

test("GE03 超限不发送，保留输入，关闭参考后可继续", async () => {
  const app = await launch(reply, true, { reducedMotion: true }, 1024);
  await app.longPress("消息 m2");
  await app.press("编辑");
  await app.type("消息正文", "长".repeat(1500));
  await app.press("保存");
  await app.waitFor("已保存修改");
  await app.longPress("消息 m2");
  await app.press("指导重生成");
  await app.type("生成要求", "请简短");
  await app.press("重新生成");
  await app.waitUntil(() => app.texts().some(t => t.includes("关闭参考原回答")));
  expect(requests(app)).toHaveLength(0);
  await app.press("参考原回答");
  await app.press("重新生成");
  await app.waitFor("新版回答");
  expect(requests(app)).toHaveLength(1);
  expect(requests(app)[0].body).toContain("请简短");
  expect(requests(app)[0].body).not.toContain("长长");
});

test("UI03 长短版本切换定位到分叉，主动上滑后停止恢复原阅读位置", async () => {
  const initial = Array.from({ length: 30 }, (_, i) => [
    { id: "u" + i, role: "user", content: "问题" + i, createdAt: time },
    { id: "a" + i, role: "assistant", content: "回答" + i + "雾".repeat(i === 28 ? 260 : 30), createdAt: time },
  ]).flat();
  let count = 0;
  const app = await launch(() => ++count === 1 ? reply : { open: true }, true, {}, 65536, initial);
  await app.longPress("消息 a28");
  await app.press("重新生成");
  await app.waitFor("2/2");
  const id = (await saved(app)).messages.at(-1)!.id;
  await app.longPress("消息 " + id);
  await app.press("回答版本");
  await app.waitFor("版本 1");
  await app.press("版本 1");
  await app.waitFor("1/2");
  const y = () => app.layout("消息 a28")!.y;
  await app.waitUntil(() => y() >= app.layout("消息列表")!.y && y() < app.layout("聊天底栏")!.y);
  const before = y();
  await app.longPress("消息 a28");
  await app.press("重新生成");
  await app.waitFor("正在回复…");
  await app.scroll("消息列表", -900);
  await app.press("停止");
  await app.waitFor("1/2");
  await app.waitUntil(() => Math.abs(y() - before) < 2);
  expect((await saved(app)).messages).toHaveLength(60);
  expect(requests(app)).toHaveLength(2);
});

for (const stream of [true, false]) {
  for (const [name, response] of Object.entries({ 断网: { error: "offline" },
    空返回: stream ? streamReply("") : { body: { choices: [{ message: { content: "" } }] } },
    截断: stream ? streamReply("残缺", "length") : { body: { choices: [{ message: { content: "残缺" }, finish_reason: "length" }] } },
    写入失败: stream ? streamReply("完整") : reply })) {
    test(`GE04 ${stream ? "流式" : "非流式"} ${name} 恢复原剧情和指导参数`, async () => {
      const app = await launch(response, stream, { host: { params: { failFork: name === "写入失败" } } });
      await app.longPress("消息 m2");
      await app.press("指导重生成");
      await app.type("生成要求", "重试参数");
      await app.press("参考原回答");
      await app.press("重新生成");
      await app.waitUntil(() => requests(app).length === 1 && app.enabled("重新生成"));
      expect(app.shows("关")).toBe(true);
      expect(app.shows("重试参数")).toBe(true);
      expect(JSON.parse(requests(app)[0].body!).stream).toBe(stream);
      const chat = await saved(app);
      expect(chat.messages).toEqual(messages);
      expect(chat.draft).toBe("原草稿");
    });
  }
  test(`UI03 GE04 ${stream ? "流式" : "非流式"} 原位预览停止后恢复`, async () => {
    const app = await launch({ ...reply, delay: 5000 }, stream);
    await app.longPress("消息 m1");
    await app.press("编辑并重发");
    await app.clear("消息正文");
    await app.type("消息正文", "临时改写");
    await app.press("重新发送");
    await app.waitFor("正在回复…");
    expect(app.shows("临时改写")).toBe(true);
    expect(app.shows("后续剧情")).toBe(false);
    await app.press("停止");
    await app.waitFor("后续剧情");
    expect((await saved(app)).messages).toEqual(messages);
    await app.longPress("消息 m1");
    expect(app.shows("临时改写")).toBe(true);
  });
}

for (const failures of [1, 2]) {
  test(`GE05 分支提交后读取失败 ${failures} 次不重复生成`, async () => {
    const app = await launch(reply, false, { host: { params: { failAfterFork: failures } } });
    await app.longPress("消息 m2");
    await app.press("重新生成");
    if (failures === 1) await app.waitFor("2/2");
    else {
      await app.waitFor("修改已保存，但无法刷新，请退出后重新打开对话");
      expect(app.enabled("发送消息")).toBe(false);
    }
    const next = await saved(app);
    expect(next.branchId).toBe(2);
    expect(next.messages[2].versions).toBe(2);
    expect(next.messages[2].content).toBe("新版回答");
    expect(requests(app)).toHaveLength(1);
  });
}

for (const action of ["返回", "清空"]) {
  test(`GE05 生成途中${action}后迟到结果不能写库`, async () => {
    const app = await launch({ ...reply, delay: 2000 });
    await app.longPress("消息 m2");
    await app.press("重新生成");
    await app.waitUntil(() => requests(app).length === 1);
    if (action === "返回") await app.press("返回");
    else await app.host.send("clearChats", true);
    await app.wait(2500);
    expect(requests(app)).toHaveLength(1);
    if (action === "返回") expect((await saved(app)).messages).toEqual(messages);
    else expect((await database(app)).conversations).toHaveLength(0);
  });
}

test("GE06 普通失败只追加一次，重发复用原问题节点", async () => {
  let count = 0;
  const app = await launch(() => ++count === 1 ? { error: "offline" } : reply);
  await app.press("发送消息");
  await app.waitUntil(() => requests(app).length === 1 && app.enabled("发送消息"));
  await app.press("发送消息");
  await app.waitFor("新版回答");
  await app.waitFor("发送消息");
  const original = await saved(app);
  expect(original.messages).toHaveLength(7);
  const user = original.messages[5];
  await app.longPress("消息 " + user.id);
  await app.press("重新发送");
  await app.waitFor("2/2");
  const next = await saved(app);
  expect(next.messages).toHaveLength(7);
  expect(next.messages[5]).toEqual(user);
  expect(requests(app)).toHaveLength(3);
});

test("PF01 手机布局千轮会话连续分叉十次，每次只请求当前目标之前的历史和原问题", async () => {
  const initial = Array.from({ length: 1000 }, (_, i) => [
    { id: "u" + i, role: "user", content: `问题【${i}】`, createdAt: time },
    { id: "a" + i, role: "assistant", content: `回答【${i}】` + "雾".repeat(80), createdAt: time },
  ]).flat();
  const app = await launch(reply, false, { reducedMotion: true }, 1000000, initial);
  for (let i = 999; i >= 990; i--) {
    await app.waitFor("消息 a" + i);
    await app.longPress("消息 a" + i);
    await app.press("重新生成");
    // The stub can finish between frames. Wait for this turn's replacement, not a transient loading label.
    await app.waitUntil(() => !app.shows("消息 a" + i) && app.shows("新版回答") && app.shows("发送消息"), { timeout: 15000 });
    const calls = requests(app);
    expect(calls).toHaveLength(1000 - i);
    const body = JSON.parse(calls.at(-1)!.body!);
    expect(body.messages).toHaveLength(2 * i + 2);
    expect(body.messages.at(-1).content).toBe(`问题【${i}】`);
    expect(body.messages.at(-2).content).toBe(initial[2 * i - 1].content);
    expect(app.shows("新版回答")).toBe(true);
  }
  const next = await saved(app);
  expect(next.branchId).toBe(11);
  expect(next.messages).toHaveLength(1982);
  expect(next.messages.at(-1)?.versions).toBe(2);
  await app.longPress("消息 " + next.messages.at(-1)!.id);
  await app.press("对话分支");
  await app.waitFor("原始剧情");
  await app.scroll("消息操作内容", 10000);
  await app.press("原始剧情");
  await app.waitFor("消息 a999", { timeout: 15000 });
  const original = await saved(app);
  expect(original.messages).toHaveLength(2000);
  expect(original.draft).toBe("原草稿");
  expect(original.messages.at(-1)?.content).toBe(initial.at(-1)!.content);
  expect(requests(app)).toHaveLength(10);
}, 120000);

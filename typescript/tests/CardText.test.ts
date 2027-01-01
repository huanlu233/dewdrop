import { expect, test } from "nsh/test";
import { buildStructuredSystemPrompt, type StoredCardSnapshot } from "../shared/storage";
import { parseXmlCard } from "../shared/repository/cardText";
import { parseCard, parseCardJson } from "../shared/repository/cards";
import { open, database } from "./sqliteDriver";

const role = '<character name="沈舟" author="本地作者" version="私有版本"><description>仓库简介</description>' +
  '<speech>只说短句。</speech><age>28 岁</age><greeting>听见了吗？</greeting></character>';
const world = '<worldbook name="本地书名" author="本地作者" version="私有版本"><description>仓库简介</description>' +
  '<entry title="本地标题">潮退，石阶显露。</entry><entry>第三声钟响时离港。</entry></worldbook>';
const rule = '<supplement name="本地卡名" author="本地作者"><description>仓库简介</description>' +
  '<style>克制。</style><rules>保留用户的选择。</rules></supplement>';
const block = "【角色】沈舟\n【说话风格】只说短句。\n【年龄】28 岁";
const entries = "潮退，石阶显露。\n\n第三声钟响时离港。";
const rules = "【文风】克制。\n【互动规则】保留用户的选择。";
function snapshot(content: string, order: number, category: StoredCardSnapshot["category"] = "角色卡"): StoredCardSnapshot {
  return { id: String(order), order, category, content, name: "本地别名", sourceUpdatedAt: "2026-01-01" };
}

test("旧快照和数据包按 XML 根分类，同类按选择顺序分段，各条目保留原顺序", () => {
  expect(buildStructuredSystemPrompt("规则", [
    snapshot(rule, 1), snapshot(world, 4), snapshot(role, 2),
    snapshot('<character name="林雾"><identity>守夜人</identity></character>', 0),
    snapshot('<worldbook name="第二本"><entry>北岸起雾。</entry></worldbook>', 5),
    snapshot('<supplement name="第二张"><content>静候回复。</content><rules>不代写。</rules></supplement>', 3),
  ])).toBe(["规则", "【角色】林雾\n【身份】守夜人", block, "【世界书 1】\n" + entries, "【世界书 2】\n北岸起雾。",
    "【补充卡 1】\n" + rules, "【补充卡 2】\n静候回复。\n【互动规则】不代写。"].join("\n\n"));
  expect(parseCard({ content: world }, "", "角色卡")).toEqual({
    name: "本地书名", category: "世界书", content: world, description: "仓库简介" });
});

test("官方子标签按所属卡片解析，简介只留在仓库，角色设定和互动规则进入上下文", () => {
  const xml = '<character name="沈舟"><description>角色简介</description>' +
    '<age>28</age><gender>男</gender><identity>摆渡人</identity><appearance>灰衣</appearance>' +
    '<personality>沉稳</personality><speech>短句</speech><background>生于雾港</background></character>';
  const book = '<worldbook name="雾港"><description>世界简介</description><entry>潮退。</entry></worldbook>';
  const extra = '<supplement name="约定"><description>规则简介</description><rules>保留用户选择。</rules></supplement>';
  expect([xml, book, extra].map(source => parseXmlCard(source).description)).toEqual(["角色简介", "世界简介", "规则简介"]);
  expect(buildStructuredSystemPrompt("", [snapshot(xml, 0), snapshot(book, 1), snapshot(extra, 2)])).toBe(
    "【角色】沈舟\n【年龄】28\n【性别】男\n【身份】摆渡人\n【外貌】灰衣\n【性格】沉稳\n【说话风格】短句\n【背景】生于雾港" +
    "\n\n【世界书】\n潮退。\n\n【补充卡】\n【互动规则】保留用户选择。");
});

test("角色字段可以全部省略，简介留在仓库，纯文字快照仅保留角色名", () => {
  const xml = '<character name="阿宁" author="本地作者"><description>本地简介</description><age/></character>';
  const parsed = parseXmlCard(xml);
  expect(parsed.description).toBe("本地简介");
  expect(parsed.body).toBe("");
  const expected = "【角色】阿宁\n\n【世界书】\n" + entries;
  expect(buildStructuredSystemPrompt("", [snapshot(xml, 0), snapshot(world, 1)])).toBe(expected);
  expect(buildStructuredSystemPrompt("", [
    { ...snapshot(parsed.body, 0), name: parsed.name }, snapshot(world, 1),
  ])).toBe(expected);
});

test("解析 BOM、声明、注释、实体和 CDATA，保留多行正文", () => {
  const xml = '\uFEFF<?xml version="1.0"?>\r\n<!--备注--><character name="甲 &amp; 乙" author="" version="">' +
    "<description/><background>  A &lt; B\r\n<![CDATA[海 & 风]]><!--私注-->&#x3002;</background></character>";
  expect(buildStructuredSystemPrompt("", [snapshot(xml, 0)])).toBe("【角色】甲 & 乙\n【背景】A < B\n海 & 风。");
});

test("无效 XML 在导入和发送旧快照时都拒绝，禁止回退到原文", () => {
  for (const xml of [
    '<!DOCTYPE character [<!ENTITY x "私有">]><character name="A"><age>&x;</age></character>',
    '<character name="A"><age>42</character>', '<character name="A"><age>1</age><age>2</age></character>',
    '<worldbook name="A"><entry>  </entry></worldbook>', '<worldbook><entry>一</entry></worldbook>',
    '<worldbook name="A"><entry><author>私有</author></entry></worldbook>', '<other name="A"/>',
    '<worldbook name="A" xmlns="urn:unknown"><entry>私有</entry></worldbook>',
    '<character name="A"><age>28</age><greeting><![CDATA[<author>私有</author>]]></greeting></character>',
    '<supplement name="A"><content>&lt;character author="私有" /&gt;</content></supplement>',
    '<supplement name="A"><description>无正文</description></supplement>',
    '<supplement name="A"><unknown>私有</unknown></supplement>',
  ]) {
    expect(() => parseXmlCard(xml)).toThrow();
    expect(() => buildStructuredSystemPrompt("", [snapshot(xml, 0)])).toThrow();
  }
});

test("旧版整包 JSON 仅投影角色设定和条目正文", () => {
  const data = { creator: "本地作者", character_version: "私有版本", personality: "寡言", description: "摆渡人" };
  const book = { author: "作者", entries: { a: { title: "私有标题", content: "雾起" }, b: { content: "潮落" } } };
  expect(buildStructuredSystemPrompt("", [snapshot(JSON.stringify({ data }), 0),
    snapshot(JSON.stringify(book), 1, "世界书")])).toBe("【角色】本地别名\n【性格】寡言\n摆渡人\n\n【世界书】\n雾起\n\n潮落");
});

function expectLocation(parse: () => unknown, row: number, ...details: string[]) {
  let message = "";
  try { parse(); } catch (error) { message = String(error); }
  expect(message).toContain("第 " + row + " 行");
  for (const detail of details) expect(message).toContain(detail);
}

test("XML 错误定位到原文件的标签、属性和重复字段，保留空行与 CRLF", () => {
  expectLocation(() => parseXmlCard('\uFEFF\r\n\r\n<character name="阿宁">\r\n<rank>一</rank></character>'), 4, "rank");
  expectLocation(() => parseXmlCard('\n<worldbook>\n<entry>海</entry></worldbook>'), 2, "name");
  expectLocation(() => parseXmlCard('<character name="甲">\n<age>1</age>\n<age>2</age></character>'), 3, "age", "重复");
  expectLocation(() => parseXmlCard('<worldbook name="甲">\n<entry\n id="1">一</entry></worldbook>'), 3, "entry", "id");
  expectLocation(() => parseXmlCard('<worldbook name="甲">\n<entry>一</entry>\n<entry/></worldbook>'), 3, "entry", "不能为空");
  expectLocation(() => parseXmlCard('\n<supplement name="甲"><description>简介</description></supplement>'), 2, "content");
  expectLocation(() => parseXmlCard('<character name="甲">\n<age>42\n</character>'), 3, "age", "character");
  expectLocation(() => parseXmlCard('<character name="甲">\n<speech>\n<details open>正文</details></speech></character>'), 3, "details");
  expectLocation(() => parseXmlCard('<character name="甲">\n<speech>\n<age>10</age></speech></character>'), 3, "speech", "age");
});

test("正文、简介、CDATA、转义标签和 JSON 字段都不能夹带非官方标签", () => {
  for (const content of ["<details open>", "<details>", "<br/>", "</html>", "<自定义>", "&lt;summary&gt;", "&#60;details&#62;"]) {
    expectLocation(() => parseCard({ content: "开头\n" + content }, "卡片", "角色卡"), 2);
    expectLocation(() => parseXmlCard('<character name="甲">\n<description><![CDATA[开头\n' +
      content + ']]></description></character>'), 3, "description");
  }
  expectLocation(() => parseXmlCard('<worldbook name="甲">\n<entry>一\n&lt;details open&gt;</entry></worldbook>'), 3, "entry", "details");
  expectLocation(() => parseCard({ data: { name: "甲", description: "一\n<details open>" } }, "", "角色卡"), 2, "description", "details");
  expectLocation(() => parseCard({ name: "书", entries: [{ content: "<b>一</b>" }] }, "", "世界书"), 1, "content", "<b>");
  expectLocation(() => parseCard({ name: "甲", description: "有效正文", extensions: { note: "备注\n<details open>" } },
    "", "角色卡"), 2, "note", "details");
  expectLocation(() => parseCard({ content: "首行 &lt; 1\n&lt;details open&gt;" }, "甲", "角色卡"), 2, "details");
  expect(buildStructuredSystemPrompt("", [snapshot("A < B，温度 > 0", 0)])).toContain("A < B，温度 > 0");
  expect(parseXmlCard('<character name="甲"><age>a&lt;b</age></character>').body).toBe("【年龄】a<b");
});

test("JSON 文件错误使用源文件中的字段名和行号", () => {
  expectLocation(() => parseCardJson('{\r\n  "name":"甲",\r\n  "content": }\r\n'), 3, "content");
  const bad = '{\n  "name":"甲",\n  "category":"错误",\n  "content":"正文"\n}';
  expectLocation(() => parseCard(parseCardJson(bad), "", "角色卡", bad), 3, "category");
  const markup = '{\r\n  "name":"content",\r\n  "content":"首行\\n<details open>"\r\n}';
  expectLocation(() => parseCard(parseCardJson(markup), "", "角色卡", markup), 3, "content", "第 2 行", "details");
  const intro = '{\n  "name":"甲",\n  "description":"<summary>藏</summary>",\n  "content":"正文"\n}';
  expectLocation(() => parseCard(parseCardJson(intro), "", "角色卡", intro), 3, "description", "summary");
});

const baseUrl = "https://cards.example/v1";
const options = {
  platform: "windows", width: 1100, height: 820,
  storage: { "dewdrop.welcome.v1": "done", "dewdrop.models.config.v1": JSON.stringify({
    version: 1, activeProviderId: "p", providers: [
      { id: "p", name: "测试服务", modelIds: ["m"], selectedModel: "m", updatedAt: 1, baseUrl },
    ] }) },
  network: { ["POST " + baseUrl + "/chat/completions"]: {
    body: { choices: [{ message: { content: "听见了。" }, finish_reason: "stop" }] } } },
} as const;

test("仓库拒绝文件和粘贴的错误标签，提示行号且不保存，允许改正后重试", async () => {
  const app = await open("./DesktopHarness.tsx", options);
  await app.press("仓库");
  await app.press("导入卡片");
  app.onPick(() => [{ name: "错误.md", data: new TextEncoder().encode("正文\n<details open>") }]);
  await app.press("选择本地卡片文件");
  await app.waitUntil(() => app.texts().some(t => t.includes("第 2 行") && t.includes("details")));
  await app.type("简介说明", '<character name="阿宁">\n<age>1</age>\n<age>2</age></character>');
  await app.press("确认导入");
  await app.waitUntil(() => app.texts().some(t => t.includes("第 3 行") && t.includes("age") && t.includes("重复")));
  expect((await database(app)).cards).toHaveLength(0);
  app.onPick(() => [{ name: "正确.xml", data: new TextEncoder().encode(role) }]);
  await app.press("选择本地卡片文件");
  await app.waitUntil(() => app.value("卡片名称") === "沈舟");
  await app.press("确认导入");
  await app.waitFor("沈舟");
  expect((await database(app)).cards).toHaveLength(1);
});

test("手机导入数据包定位到错误卡片及卡内行号", async () => {
  const app = await open("./PreviewHarness.tsx", { ...options, width: 390 });
  await app.press("新建对话");
  const cards = [role, '<worldbook name="港口">\n<details>一</details></worldbook>'];
  app.onPick(() => [{ name: "错误.json", data: new TextEncoder().encode(JSON.stringify({ cards })) }]);
  await app.press("选择数据包");
  await app.waitUntil(() => app.texts().some(t => t.includes("第 2 张卡片") && t.includes("第 2 行") && t.includes("details")));
  expect((await database(app)).conversations).toHaveLength(0);
});

for (const mobile of [false, true]) {
  test((mobile ? "手机" : "桌面") + "仓库自动识别 XML，详情展示正文，快照及请求不携带原文件", async () => {
    const app = await open(mobile ? "./PreviewHarness.tsx" : "./DesktopHarness.tsx", {
      ...options, width: mobile ? 390 : 1100 });
    await app.press("仓库");
    for (const [name, xml] of [["本地书名", world], ["本地卡名", rule], ["沈舟", role]]) {
      await app.press(mobile ? "导入" : "导入卡片");
      app.onPick(() => [{ name: "私有文件.XML", data: new TextEncoder().encode(xml) }]);
      await app.press("选择本地卡片文件");
      await app.waitUntil(() => app.value("卡片名称") === name);
      expect(app.value("简介说明")).toBe("仓库简介");
      expect(app.picks()[0].filters[0].extensions).toContain("xml");
      await app.press("确认导入");
      await app.waitFor(name);
      await app.waitUntil(() => !app.shows("确认导入"));
    }
    await app.press("沈舟");
    await app.waitFor("【说话风格】只说短句。\n【年龄】28 岁");
    expect(app.shows("听见了吗？")).toBe(true);
    await app.press("关闭详情");
    await app.waitUntil(() => !app.shows("关闭详情"));
    await app.press("返回");
    await app.press("新建对话");
    for (const [category, name] of [["角色卡", "沈舟"], ["补充卡", "本地卡名"], ["世界书", "本地书名"]]) {
      await app.press("选择" + category);
      await app.waitFor(name);
      await app.press(name);
      await app.press("确认选择");
      await app.waitUntil(() => !app.shows("确认选择"));
    }
    await app.press("开始对话");
    await app.waitFor("听见了吗？");
    await app.waitFor("m");
    await app.press("上下文详情");
    await app.waitFor("预览卡片正文");
    expect(app.layout("预览卡片正文")!.height >= (mobile ? 48 : 36)).toBe(true);
    await app.press("预览卡片正文");
    await app.waitFor("卡片发送预览");
    expect(app.shows("【角色】沈舟")).toBe(true);
    expect(app.shows("【说话风格】只说短句。\n【年龄】28 岁")).toBe(true);
    expect(app.shows(entries)).toBe(true);
    expect(app.shows(rules)).toBe(true);
    expect(app.texts().join("").includes("本地作者")).toBe(false);
    expect(app.requests()).toHaveLength(0);
    await app.press("返回上页");
    await app.press("关闭详情");
    await app.waitUntil(() => !app.shows("关闭详情"));
    await app.type("消息草稿", "有船吗？");
    await app.press("发送消息");
    await app.waitFor("听见了。");
    expect(app.requests()).toHaveLength(1);
    const system = ["你是 Dewdrop 的对话助手。请依据以下卡片设定，结合对话历史回应用户。",
      block, "【世界书】\n" + entries, "【补充卡】\n" + rules].join("\n\n");
    expect(JSON.parse(app.requests()[0].body!).messages).toEqual([
      { role: "system", content: system }, { role: "assistant", content: "听见了吗？" }, { role: "user", content: "有船吗？" },
    ]);
    const saved = await database(app);
    expect(saved.cards.map(c => c.content)).toEqual([world, rule, role]);
    expect(saved.conversations[0].cardSnapshots.map(c => c.content)).toEqual([block.split("\n").slice(1).join("\n"), entries, rules]);
    expect(saved.conversations[0].title).toBe("有船吗 · 听见了");
  });
}

test("XML 世界书中的 JSON 正文跨重启后原样发送，不被当成旧版卡片再次解析", async () => {
  const bodies = ['{"weather":"rain"}', '{"content":"潮退","time":"夜晚"}'];
  const cards = bodies.map(body => '<worldbook name="港口"><entry>' + body + '</entry></worldbook>');
  const app = await open("./DesktopHarness.tsx", options);
  await app.press("新建对话");
  await app.type("对话名称", "港口天气");
  app.onPick(() => [{ name: "港口.json", data: new TextEncoder().encode(JSON.stringify({ cards })) }]);
  await app.press("选择数据包");
  await app.waitFor("港口.json");
  await app.press("开始对话");
  await app.waitFor("消息草稿");
  const restarted = await open("./DesktopHarness.tsx", options, app);
  const snapshots = (await database(restarted)).conversations[0].cardSnapshots;
  expect(snapshots.map(s => s.content)).toEqual(bodies);
  expect(snapshots.map(s => s.contentFormat)).toEqual(["text", "text"]);
  await restarted.waitFor("港口天气");
  await restarted.press("港口天气");
  await restarted.waitFor("m");
  await restarted.type("消息草稿", "天气如何？");
  await restarted.press("发送消息");
  await restarted.waitFor("听见了。");
  const system = JSON.parse(restarted.requests()[0].body!).messages[0].content;
  expect(system).toContain("【世界书 1】\n" + bodies[0] + "\n\n【世界书 2】\n" + bodies[1]);
});

test("纯文字快照也必须遵守标签白名单", () => {
  expectLocation(() => buildStructuredSystemPrompt("", [
    { ...snapshot("正文\n<details open>隐藏</details>", 0, "世界书"), contentFormat: "text" },
  ]), 2, "details");
});

test("数据包混合多张 XML，第一张角色卡的开场白只写入一次", async () => {
  const app = await open("./DesktopHarness.tsx", options);
  const second = '<character name="乙"><identity>船长</identity><greeting>第二句</greeting></character>';
  const cards = [world, { content: role }, rule, second];
  await app.press("新建对话");
  app.onPick(() => [{ name: "包.json", data: new TextEncoder().encode(JSON.stringify({ cards })) }]);
  await app.press("选择数据包");
  await app.waitFor("包.json");
  await app.press("开始对话");
  await app.waitFor("听见了吗？");
  await app.waitFor("m");
  for (const message of ["开船", "回港"]) {
    await app.type("消息草稿", message);
    await app.press("发送消息");
    await app.waitUntil(() => app.value("消息草稿") === "" && app.shows("发送消息"));
  }
  const { conversations } = await database(app);
  expect(conversations[0].messages).toHaveLength(5);
  expect(app.requests()).toHaveLength(2);
  for (const request of app.requests()) {
    const text = request.body!;
    expect(text.split("听见了吗？")).toHaveLength(2);
    expect(text).not.toContain("第二句");
    expect(text).not.toContain("本地");
    expect(text).toContain("【角色】乙");
    expect(text).not.toContain("<");
  }
});

test("旧对话 XML 损坏时阻止请求，保留草稿和原快照", async () => {
  const content = '<worldbook name="书" author="作者"><entry>未闭合';
  const time = "2026-01-01";
  const chat = { id: "broken", title: "损坏的旧卡片", titleMode: "manual", createdAt: time, updatedAt: time,
    messages: [], cardSnapshots: [snapshot(content, 0, "世界书")], draft: "仍在编辑" };
  const app = await open("./DesktopHarness.tsx", { ...options, storage: {
    ...options.storage, "dewdrop.storage.v1": JSON.stringify({ version: 1, conversations: [chat], cards: [] }),
  } });
  await app.waitFor(chat.title);
  await app.press(chat.title);
  await app.waitFor("m");
  await app.press("发送消息");
  await app.waitUntil(() => app.texts().some(t => t.includes("卡片 XML 无效")));
  expect(app.requests()).toHaveLength(0);
  const saved = (await database(app)).conversations[0];
  expect(saved.draft).toBe(chat.draft);
  expect(saved.cardSnapshots[0].content).toBe(content);
});

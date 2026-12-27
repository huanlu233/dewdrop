import { expect, test } from "nsh/test";
import { open } from "./sqliteDriver";

const baseTime = "2026-12-20T10:00:00.000Z";
const testStorage = { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({
  version: 1, cards: [], conversations: [
    { id: "chat-world", title: "世界", titleMode: "automatic", createdAt: baseTime, updatedAt: baseTime,
      modelProfileId: null, modelId: null, officialSystemPrompt: "", cardSnapshots: [], messages: [], draft: "" },
    { id: "chat-book", title: "南城旧书店", titleMode: "manual", createdAt: baseTime, updatedAt: baseTime,
      modelProfileId: null, modelId: null, officialSystemPrompt: "", cardSnapshots: [], messages: [], draft: "" },
  ] }) };
const desktop = () => open("./DesktopHarness.tsx", { platform: "windows", width: 1112, height: 734, storage: testStorage });
const preview = () => open("./PreviewHarness.tsx", { platform: "windows", width: 390, height: 884, storage: testStorage });

test("桌面进出新建对话时侧栏位置和搜索内容保持不变", async () => {
  const app = await desktop();
  await app.type("搜索最近聊天", "世界");
  const sidebar = () => ["最近聊天", "搜索最近聊天", "世界"].map(label => app.layout(label));
  const before = sidebar();
  expect(before.every(item => item !== null)).toBe(true);
  await app.press("新建对话");
  await app.waitFor("对话名称");
  await app.waitUntil(() => !app.shows("开始使用"));
  expect(app.shows("Dewdrop")).toBe(false);
  expect(sidebar()).toEqual(before);
  await app.press("返回");
  await app.waitFor("开始使用");
  expect(app.shows("Dewdrop")).toBe(true);
  expect(sidebar()).toEqual(before);
  expect(app.value("搜索最近聊天")).toBe("世界");
});

test("多选只在侧栏内，收起再展开保留搜索和勾选", async () => {
  const app = await desktop();
  await app.press("收起侧栏");
  expect(app.shows("多选")).toBe(false);
  expect(app.shows("搜索最近聊天")).toBe(false);
  await app.press("展开侧栏");
  await app.type("搜索最近聊天", "世界");
  await app.press("多选");
  await app.press("选择 世界");
  await app.press("收起侧栏");
  expect(app.shows("退出多选")).toBe(false);
  expect(app.shows("删除")).toBe(false);
  await app.press("展开侧栏");
  expect(app.shows("选择 南城旧书店")).toBe(false);
  expect(app.enabled("删除")).toBe(true);
  await app.press("退出多选");
  expect(app.shows("删除")).toBe(false);
});

test("Windows 手机预览放大后仍使用手机首页和抽屉", async () => {
  const app = await preview();
  await app.waitFor("打开最近聊天");
  await app.setViewport(1000, 720);
  expect(app.shows("搜索最近聊天")).toBe(false);
  await app.press("打开最近聊天");
  await app.waitFor("搜索最近聊天");
  await app.press("关闭最近聊天");
  await app.waitUntil(() => !app.shows("关闭最近聊天"));
  expect(app.shows("打开最近聊天")).toBe(true);
});

test("桌面收起侧栏后反复缩放仍保持收起，重新展开后保留搜索和多选", async () => {
  const app = await desktop();
  await app.type("搜索最近聊天", "世界");
  await app.press("多选");
  await app.press("选择 世界");
  await app.press("收起侧栏");
  for (const [width, height] of [[800, 560], [390, 400], [1280, 820], [700, 734], [1112, 734]]) {
    await app.setViewport(width, height);
    expect(app.shows("展开侧栏")).toBe(true);
    expect(app.shows("搜索最近聊天")).toBe(false);
    expect(app.shows("打开最近聊天")).toBe(false);
    expect(app.windowIds()).toEqual(["main"]);
    expect(app.texts().filter(text => text === "Dewdrop")).toHaveLength(1);
    expect(app.shows("新建对话")).toBe(true);
    expect(app.shows("仓库")).toBe(true);
    expect(app.shows("设置")).toBe(true);
  }
  await app.press("展开侧栏");
  expect(app.shows("选择 南城旧书店")).toBe(false);
  expect(app.enabled("删除")).toBe(true);
  await app.setViewport(800, 560);
  expect(app.shows("收起侧栏")).toBe(true);
  expect(app.enabled("删除")).toBe(true);
});

for (const [name, launch, width, height, menu] of [
  ["桌面", desktop, 800, 560, "收起侧栏"],
  ["手机预览", preview, 375, 600, "打开最近聊天"],
] as const) {
  test(name + "在最小尺寸下完整显示菜单、首页和窗口控件", async () => {
    const app = await launch();
    await app.setViewport(width, height);
    expect(app.window("main").state()?.contentBounds.size).toEqual({ width, height });
    for (const label of [menu, "新建对话", "仓库", "设置", "最小化", "最大化", "关闭"]) {
      expect(app.layout(label)?.clipped).toBe(false);
      expect(app.shows(label)).toBe(true);
    }
  });

  test(name + "最小化后再次启动会唤回原窗口", async () => {
    const app = await launch();
    const win = app.window("main");
    await app.press("最小化");
    await app.waitUntil(() => win.state()?.minimized === true);
    await app.reopen();
    expect(app.windowIds()).toEqual(["main"]);
    expect(win.state()?.minimized).toBe(false);
    expect(win.state()?.focused).toBe(true);
    expect(app.quit()).toBe(false);
  });

  for (const method of ["自绘按钮", "系统"] as const) {
    test(name + "通过" + method + "关闭后退出应用", async () => {
      const app = await launch();
      if (method === "自绘按钮") await app.press("关闭");
      else await app.window("main").pressClose();
      expect(app.windowIds()).toEqual([]);
      expect(app.quit()).toBe(true);
    });
  }
}

test("手机抽屉支持搜索、空结果、多选和关闭", async () => {
  const app = await preview();
  await app.setViewport(375, 600);
  await app.press("打开最近聊天");
  await app.waitFor("关闭最近聊天");
  await app.type("搜索最近聊天", "xyz");
  await app.waitFor("未找到匹配的聊天");
  await app.clear("搜索最近聊天");
  await app.press("多选");
  await app.press("选择 世界");
  expect(app.shows("删除")).toBe(true);
  await app.press("退出多选");
  await app.press("关闭最近聊天");
  await app.waitUntil(() => !app.shows("关闭最近聊天"));
  expect(app.shows("打开最近聊天")).toBe(true);
});

test("自绘窗口按钮控制最大化、还原和最小化", async () => {
  const app = await desktop();
  const win = app.window("main");
  await app.press("收起侧栏");
  await app.press("最大化");
  await app.waitFor("还原");
  expect(win.state()?.mode).toBe("maximized");
  expect(app.shows("展开侧栏")).toBe(true);
  await app.press("还原");
  await app.waitFor("最大化");
  expect(win.state()?.mode).toBe("normal");
  expect(app.shows("展开侧栏")).toBe(true);
  await app.press("最小化");
  await app.waitUntil(() => win.state()?.minimized === true);
});

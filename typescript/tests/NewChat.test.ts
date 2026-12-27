import { expect, test } from "nsh/test";
import { open, database as inspect } from "./sqliteDriver";

const time = "2026-12-20T10:00:00.000Z";
const storage = { "dewdrop.welcome.v1": "done", "dewdrop.storage.v1": JSON.stringify({
  version: 1, conversations: [], cards: [
    { id: "r1", category: "角色卡", name: "林雾 · 钟楼守夜人", description: "蒸汽机械师", content: "角色正文", createdAt: time, updatedAt: time },
    { id: "r2", category: "角色卡", name: "沈砚 · 旧书店店主", description: "古籍修复师", content: "古籍正文", createdAt: time, updatedAt: time },
    { id: "r3", category: "角色卡", name: "周凛 · 气象观测员", description: "灯塔记录者", content: "天气正文", createdAt: time, updatedAt: time },
    { id: "w1", category: "世界书", name: "雾港城邦编年史", description: "港口都市", content: "世界正文", createdAt: time, updatedAt: time },
    { id: "e1", category: "补充卡", name: "克制叙事", description: "感官细节", content: "叙事约束", createdAt: time, updatedAt: time },
  ] }) };

for (const [entry, width, height] of [["./DesktopHarness.tsx", 800, 560], ["./PreviewHarness.tsx", 375, 600]] as const) {
  test(entry + " 从仓库选择卡片创建独立对话", async () => {
    const app = await open(entry, { platform: "windows", width, height, storage });
    if (entry === "./DesktopHarness.tsx") await app.press("收起侧栏");
    await app.press("新建对话");
    await app.waitFor("对话名称");
    await app.press("选择角色卡");
    await app.waitFor("搜索卡片");
    expect(app.shows("沈砚 · 旧书店店主")).toBe(true);
    expect(app.shows("雾港城邦编年史")).toBe(false);
    await app.type("搜索卡片", "古籍");
    expect(app.shows("林雾 · 钟楼守夜人")).toBe(false);
    await app.press("沈砚 · 旧书店店主");
    await app.press("确认选择");
    expect(app.shows("已选 1 个")).toBe(true);
    await app.press("选择世界书");
    await app.press("雾港城邦编年史");
    await app.press("确认选择");
    await app.press("开始对话");
    await app.waitFor("选择模型");
    expect(app.shows("世界")).toBe(true);
    await app.press("模型与思考强度");
    expect(app.shows("自动")).toBe(false);
    await app.press("中思考强度");
    await app.press("打开模型列表");
    await app.waitFor("请先配置模型 →");
    if (entry === "./PreviewHarness.tsx") await app.press("关闭模型选择");
    else await app.keyboard.press("escape");
    await app.type("消息草稿", "你好");
    await app.press("发送消息");
    await app.waitFor("请先配置并选择模型");
    const saved = (await inspect(app));
    expect(saved.conversations).toHaveLength(1);
    expect(saved.conversations[0].cardSnapshots).toHaveLength(2);
    expect(saved.conversations[0].cardSnapshots.map((c: { name: string }) => c.name)).toEqual(["沈砚 · 旧书店店主", "雾港城邦编年史"]);
    await app.press("返回");
    if (entry === "./DesktopHarness.tsx") await app.press("展开侧栏");
    else await app.press("打开最近聊天");
    expect(app.shows("世界")).toBe(true);
  });
}

import { expect, open, test } from "nsh/test";

const key = "dewdrop.storage.v1";
const raw = JSON.stringify({ version: 1, conversations: [], cards: [{ id: "c", name: "演练卡",
  category: "角色卡", description: "", content: "正文", createdAt: "2026-01-01", updatedAt: "2026-01-01" }] });
const start = (value = raw) => open("./StartupHarness.tsx", { storage: { [key]: value } });
const sqlite = "本机应用私有目录 · SQLite";

test("普通包不主动迁移旧来源", async () => {
  const app = await start();
  await app.press("普通");
  await app.waitFor("演练卡");
  expect(app.shows("本机应用存储")).toBe(true);
  expect(app.storage()[key]).toBe(raw);
});

for (const choice of ["重试", "继续使用完整旧数据"]) {
  test("切换前失败允许" + choice, async () => {
    const app = await start();
    await app.press("切换前");
    await app.waitFor("模拟空间不足");
    expect(app.shows("演练卡")).toBe(false);
    await app.press(choice);
    await app.waitFor("演练卡");
    expect(app.shows(choice === "重试" ? sqlite : "本机应用存储")).toBe(true);
    expect(app.storage()[key]).toBe(raw);
  });
}

test("损坏的旧数据禁止回退到自动修复适配器", async () => {
  const app = await start("bad-json");
  await app.press("演练");
  await app.waitFor("无法打开本机数据");
  expect(app.shows("继续使用完整旧数据")).toBe(false);
  expect(app.storage()[key]).toBe("bad-json");
});

test("切换后普通包遇到损坏只允许重试或确认恢复并展示副本时间", async () => {
  const app = await start();
  await app.press("切换后");
  await app.waitFor("模拟数据库损坏");
  expect(app.shows("继续使用完整旧数据")).toBe(false);
  expect(app.texts().some(s => s.startsWith("迁移副本时间 ") && !s.includes("Invalid"))).toBe(true);
  await app.press("从迁移副本恢复");
  expect(app.shows("演练卡")).toBe(false);
  await app.press("确认恢复迁移副本");
  await app.waitFor("演练卡");
  expect(app.shows(sqlite)).toBe(true);
});

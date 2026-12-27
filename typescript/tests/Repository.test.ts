import { expect, test } from "nsh/test";
import { open, database } from "./sqliteDriver";

const card = { id: "c", category: "角色卡", name: "守夜人", content: "钟楼正文", description: "守护钟楼",
  createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const storage = { "dewdrop.welcome.v1": "done",
  "dewdrop.storage.v1": JSON.stringify({ version: 1, cards: [card], conversations: [] }) };

for (const entry of ["./DesktopHarness.tsx", "./PreviewHarness.tsx"]) {
  const options = { platform: "windows", width: 920, height: 720, storage } as const;

  test(entry + " 仓库可查看从旧数据迁入的卡片正文", async () => {
    const app = await open(entry, options);
    await app.press("仓库");
    await app.waitFor("守夜人");
    await app.press("守夜人");
    await app.waitFor("钟楼正文");
    expect((await database(app)).cards).toEqual([card]);
  });

  test(entry + " 删除迁入的卡片后重启不再从旧来源补回", async () => {
    const app = await open(entry, options);
    await app.press("仓库");
    await app.waitFor("删除 守夜人");
    await app.press("删除 守夜人");
    await app.waitFor("确认删除");
    await app.press("确认删除");
    await app.waitFor("已删除「守夜人」");
    const restarted = await open(entry, options, app);
    expect((await database(restarted)).cards).toEqual([]);
    expect(restarted.storage()["dewdrop.storage.v1"]).toBe(storage["dewdrop.storage.v1"]);
  });
}

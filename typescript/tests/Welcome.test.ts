import { expect, test } from "nsh/test";
import { open, database as inspect } from "./sqliteDriver";

for (const entry of ["./DesktopHarness.tsx", "./PreviewHarness.tsx"]) {
  test(entry + " 首次引导可跳过模型配置并记住选择", async () => {
    const app = await open(entry, { platform: "windows", width: 920, height: 720, storage: {} });
    await app.waitFor("欢迎使用 Dewdrop");
    for (let index = 0; index < 3; index++) await app.press("下一步");
    await app.press("稍后配置");
    await app.waitFor("开始使用");
    expect((await inspect(app)).welcomed).toBe(true);
  });

  test(entry + " 引导可进入模型与 API 配置", async () => {
    const app = await open(entry, { platform: "windows", width: 920, height: 720, storage: {} });
    await app.waitFor("欢迎使用 Dewdrop");
    for (let index = 0; index < 3; index++) await app.press("下一步");
    await app.press("配置模型");
    await app.press(entry === "./PreviewHarness.tsx" ? "添加" : "添加配置");
    await app.waitFor("API 地址");
    expect((await inspect(app)).welcomed).toBe(true);
  });
}

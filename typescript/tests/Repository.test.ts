import { expect, open, test } from "nsh/test";

for (const entry of ["../App.tsx", "../MobilePreview.tsx"]) {
  test(entry + " 引导可进入模型与 API 配置", async () => {
    const mobile = entry === "../MobilePreview.tsx";
    const app = await open(entry, { platform: "windows", width: 920, height: 720,
      storage: { "dewdrop.welcome.v1": "pending" } });
    await app.waitFor("欢迎使用 Dewdrop");
    for (let index = 0; index < 3; index++) await app.press("下一步");
    await app.press("配置模型");
    await app.press(mobile ? "添加" : "添加配置");
    await app.waitFor("API 地址");
    expect(app.storage()["dewdrop.welcome.v1"]).toBe("done");
  });

  test(entry + " 首次引导可跳过模型配置并记住选择", async () => {
    const app = await open(entry, { platform: "windows", width: 920, height: 720,
      storage: { "dewdrop.welcome.v1": "pending" } });
    await app.waitFor("欢迎使用 Dewdrop");
    for (let index = 0; index < 3; index++) await app.press("下一步");
    await app.press("稍后配置");
    await app.waitFor("开始使用");
    expect(app.storage()["dewdrop.welcome.v1"]).toBe("done");
  });
}

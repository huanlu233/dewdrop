import { expect, open, test } from "nsh/test";
import { expectedVersion } from "./expectedVersion";

const models = JSON.stringify({ data: [
  { id: "model-z", context_length: 128000, max_output_tokens: 16384 },
  { id: "model-a", context_length: 200000, max_output_tokens: 8192 },
  { id: "model-a", context_length: 128000 },
] });
const storage = { "dewdrop.welcome.v1": "done" };
const appWithModels = (entry = "../App.tsx") => open(entry, { platform: "windows", width: 920, height: 880, storage,
  network: { "GET https://models.example/v1/models": { status: 200, body: models } } });

async function openEditor(app: Awaited<ReturnType<typeof appWithModels>>, add = true) {
  await app.press("设置");
  if (app.shows("模型与 API")) await app.press("模型与 API");
  await app.waitFor(add ? "添加配置" : "添加");
  await app.press(add ? "添加配置" : "添加");
  await app.waitFor("API 地址");
}

test("模型 API 拉取多选、保存并配置上游参数", async () => {
  const app = await appWithModels();
  await openEditor(app);
  await app.type("配置名称", "模型服务");
  await app.type("API 地址", "https://models.example/v1/");
  await app.type("API Key", "secret-value-for-test");
  await app.press("拉取上游模型");
  await app.waitFor("模型 model-a");
  expect(app.shows("上下文 125K · 输出 16K")).toBe(true);
  await app.press("模型 model-z");
  await app.press("模型 model-a");
  await app.press("保存配置");
  await app.waitFor("模型服务 · model-z");
  const persisted = JSON.parse(app.storage()["dewdrop.models.config.v1"] ?? "{}");
  expect(persisted.providers).toHaveLength(2);
  expect(persisted.providers.every((item: { context: number; maxTokens: number }) =>
    item.context > 0 && item.maxTokens > 0)).toBe(true);
  expect(Object.values(app.storage()).join("\n").includes("secret-value-for-test")).toBe(false);
});

test("编辑、设为默认、删除配置并保持密钥脱敏", async () => {
  const app = await appWithModels();
  await openEditor(app);
  await app.type("配置名称", "原模型");
  await app.type("API 地址", "https://models.example/v1");
  await app.type("模型 ID", "manual-model");
  await app.type("上下文长度", "96000");
  await app.type("最大输出", "8000");
  await app.type("API Key", "secret-one");
  await app.press("保存配置");
  await app.waitFor("原模型");
  await app.press("添加配置");
  await app.waitFor("API 地址");
  await app.type("配置名称", "第二模型");
  await app.type("API 地址", "https://models.example/v1");
  await app.type("模型 ID", "other-model");
  await app.type("API Key", "secret-two");
  await app.press("保存配置");
  await app.waitFor("设为默认 第二模型");
  await app.press("设为默认");
  await app.waitFor("默认");
  await app.press("编辑 原模型");
  await app.waitFor("API 地址");
  expect(app.value("模型 ID")).toBe("manual-model");
  expect(app.value("上下文长度")).toBe("96000");
  await app.clear("API 地址");
  await app.type("API 地址", "https://other.example/v1");
  expect(app.shows("保存前需重新输入 API Key，原密钥不会用于新地址。")).toBe(true);
  const before = app.requests().length;
  await app.press("拉取上游模型");
  await app.waitFor("API 地址已更改，请重新输入或清除原密钥。").catch(() => undefined);
  expect(app.requests()).toHaveLength(before);
  await app.clear("API Key");
  await app.type("API Key", "replacement-key");
  await app.press("保存配置");
  await app.waitFor("默认");
  await app.press("删除 第二模型");
  await app.press("确认删除");
  expect(app.shows("第二模型")).toBe(false);
});

test("关于页显示版本与数据说明", async () => {
  const app = await appWithModels();
  await app.press("设置");
  await app.press("关于 Dewdrop");
  await app.waitFor("极简卡片式角色与世界观对话工作台。");
  expect(app.shows("当前版本")).toBe(true);
  expect(app.shows("v" + expectedVersion)).toBe(true);
  expect(app.shows("数据保存方式")).toBe(true);
});

test("修改接口地址前必须确认替换密钥", async () => {
  const app = await open("../App.tsx", { platform: "windows", width: 920, height: 880, storage,
    network: { "GET https://models.example/v1/models": { status: 200, body: models } } });
  await openEditor(app);
  await app.type("配置名称", "服务");
  await app.type("API 地址", "https://models.example/v1");
  await app.type("模型 ID", "model");
  await app.type("API Key", "old-secret");
  await app.press("保存配置");
  await app.waitFor("服务");
  await app.press("编辑 服务");
  await app.waitFor("API 地址");
  await app.clear("API 地址");
  await app.type("API 地址", "https://other.example/v1");
  const count = app.requests().length;
  await app.press("拉取上游模型");
  await app.waitFor("API 地址已更改，请重新输入或清除原密钥。").catch(() => undefined);
  expect(app.requests()).toHaveLength(count);
  expect(app.shows("保存前需重新输入 API Key，原密钥不会用于新地址。")).toBe(true);
});

test("手机最小尺寸支持添加和手动填写模型", async () => {
  const app = await appWithModels("../MobilePreview.tsx");
  await app.setViewport(375, 600);
  await app.press("设置");
  await app.press("模型与 API");
  await app.waitFor("添加");
  await app.press("添加");
  await app.waitFor("API 地址");
  await app.type("配置名称", "离线配置");
  await app.type("API 地址", "http://127.0.0.1:1080/v1");
  await app.type("模型 ID", "manual-model");
  await app.scroll("model-editor", 360);
  expect(app.layout("保存配置")?.clipped).toBe(false);
  await app.press("保存配置");
  await app.waitFor("离线配置");
  expect(app.shows("离线配置")).toBe(true);
  expect(app.requests()).toHaveLength(0);
});

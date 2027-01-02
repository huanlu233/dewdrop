import { expect, open, test } from "nsh/test";
import { decodeSource } from "../shared/persistence/migration";

for (const [action, label] of [["sqlite", "SQLite 业务契约"],
  ["branches", "三十轮回到第十二轮、嵌套版本、重启、修订和摘要隔离"],
  ["queue", "迁移拒绝来源变化和数量差异，切换期间排队的操作只写新库"],
  ["migrate", "临时库回读校验、中断重试、显式恢复和清空"], ["rollback", "原生桥第二条消息失败整轮回滚"]]) {
  test(label, async () => {
    const app = await open("./PersistenceHarness.tsx");
    await app.press(action);
    await app.waitUntil(() => app.texts().some(t => t === "passed" || t.startsWith("failed")), { timeout: 30000 });
    expect(app.texts().find(t => t === "passed" || t.startsWith("failed"))).toBe("passed");
  });
}

const card = { id: "c", category: "角色卡", name: "名字", content: "正文", description: "",
  createdAt: "2026-12-20", updatedAt: "2026-12-20" };
for (const [label, invalid] of Object.entries({
  版本: { "dewdrop.storage.v1": { version: 2, cards: [], conversations: [] } },
  未知键版本: { "dewdrop.storage.v2": {} },
  重复: { "dewdrop.storage.v1": { version: 1, cards: [card, card], conversations: [] } },
  旧卡片正文无效: { "dewdrop.data.v1": { cards: [{ ...card, content: {} }] } },
  时间无效: { "dewdrop.storage.v1": { version: 1, cards: [{ ...card, createdAt: "" }], conversations: [] } },
  对话时间无效: { "dewdrop.storage.v1": { version: 1, cards: [], conversations: [{ id: "x", title: "对话",
    titleMode: "manual", createdAt: "", updatedAt: "2026-01-01", draft: "", messages: [], cardSnapshots: [] }] } },
  模型地址无效: { "dewdrop.models.config.v1": { version: 1, providers: [{ id: "p", name: "服务", baseUrl: "bad-url",
    selectedModel: "m", modelIds: ["m"], updatedAt: 10 }], activeProviderId: "p" } },
  密文版本不兼容: { "dewdrop.models.config.v1": { version: 1, providers: [], secrets: { p: { version: 2 } } } },
  无效设备密钥: { "dewdrop.models.crypto-key.v1": "bad" },
  旧版损坏: { "dewdrop.data.v1": { cards: [null] } },
  损坏: { "dewdrop.storage.v1": { version: 1, cards: [card], conversations: [{}] } },
  偏好: { "dewdrop.chatPreferences.v1": { stream: 0 } },
  无法解密: { "dewdrop.models.config.v1": { version: 1, providers: [{ id: "p", name: "服务", baseUrl: "https://example.org",
    selectedModel: "m", modelIds: ["m"], updatedAt: 10 }], activeProviderId: "p",
    secrets: { p: { version: 1, iv: "bad", ciphertext: "private-content" } } } },
})) {
  test("迁移拒绝" + label, async () => {
    let message = "";
    try { await decodeSource(JSON.stringify(Object.fromEntries(Object.entries(invalid).map(([k, v]) => [k, JSON.stringify(v)])))); }
    catch (e) { message = String(e); }
    expect(!!message && !message.includes("private-content")).toBe(true);
  });
}

test("旧版卡片迁移保留导入时间且不把损坏副本作为数据", async () => {
  const data = await decodeSource(JSON.stringify({ "dewdrop.data.v1": JSON.stringify({
    cards: [{ name: "旧", category: "角色卡", importedAt: 1000 }] }), "dewdrop.storage.v1.corrupt.b": "bad" }));
  expect(data.cards[0].createdAt).toBe("1970-01-01T00:00:01.000Z");
});

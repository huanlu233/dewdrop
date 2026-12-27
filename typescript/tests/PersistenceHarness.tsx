import { mount, signal, Text, View, Storage } from "nsh";
import { Button } from "nsh/base";
import { legacySource } from "../shared/persistence/appStorage";
import { database } from "../shared/persistence/sqlite";
import { openSqlite } from "../shared/persistence/migration";
import { finishWelcome, hasWelcomed, initializeStorage, serialized } from "../shared/persistence/session";
import { getActiveModelProvider, getModelProvider, saveModelProvider, removeModelProvider,
  setActiveModel } from "../shared/modelApi";
import { clearAllConversations, completeConversationTurn, createConversation, deleteConversation, deleteRepositoryCard,
  getChatPreferences, getConversation, getRepositoryCard, listConversations, listRepositoryCards, renameConversation,
  saveRepositoryCard, setConversationsArchived, updateChatPreferences, updateConversationDraft,
  updateConversationModel } from "../shared/storage";

const db = database("trial-" + crypto.randomUUID());
const source = legacySource(Storage, undefined, false);
const open = () => initializeStorage(() => openSqlite(db, source));

function ensure(value: unknown, step: string) {
  if (!value) throw new Error(step);
}

async function rejected(task: () => Promise<unknown>) {
  try { await task(); } catch { return true; }
  return false;
}

async function business() {
  await open();
  const c = await saveRepositoryCard({ name: "角色", category: "角色卡", content: "中文\n正文 ' ? ;", description: "" });
  const chat = await createConversation({ cardIds: [c.id], officialSystemPrompt: "系统" });
  await saveRepositoryCard({ ...c, content: "已更新" });
  ensure((await getRepositoryCard(c.id))?.content === "已更新", "编辑与读取原卡");
  await deleteRepositoryCard(c.id);
  const other = await createConversation({ title: "单独删除" });
  await updateConversationDraft(other.id, "另一份草稿");
  ensure(await deleteConversation(other.id) && !await deleteConversation(other.id), "删除对话与草稿");
  await Promise.all([updateConversationDraft(chat.id, "初稿"), updateConversationModel(chat.id, "p", "m"),
    updateConversationDraft(chat.id, "最终\n草稿 🐦"), updateChatPreferences({ stream: false })]);
  await finishWelcome();
  await open();
  const saved = await getConversation(chat.id);
  ensure(saved?.draft === "最终\n草稿 🐦" && saved.modelId === "m" && saved.cardSnapshots[0].content === c.content, "草稿与快照");
  ensure((await listRepositoryCards()).length === 0 && await hasWelcomed(), "仓库与引导");
  ensure(!(await getChatPreferences()).stream, "偏好");
  await completeConversationTurn(chat.id, "问", "答", "第一轮");
  const round = await getConversation(chat.id);
  ensure(round?.title === "第一轮" && !round.draft && round.messages[0].createdAt === round.messages[1].createdAt &&
    round.messages.map(m => m.content).join("") === "问答", "首轮顺序");
  await Promise.all([renameConversation(chat.id, "手动"), completeConversationTurn(chat.id, "问2", "答2", "忽略")]);
  ensure(await setConversationsArchived([chat.id, chat.id], true) === 1, "归档");
  ensure(await setConversationsArchived([chat.id], true) === 0, "重复归档");
  const p = { id: "p", name: "配置", baseUrl: "https://example.org/v1", modelIds: ["m", "n"],
    selectedModel: "m", apiKey: "fictional-only", context: 8192, maxTokens: 256 };
  await saveModelProvider(p);
  ensure(await rejected(() => saveModelProvider({ ...p, apiKey: "", baseUrl: "https://other.example" })), "跨地址密钥保护");
  await setActiveModel("p", "n");
  await open();
  const latest = (await listConversations())[0];
  ensure(latest.archived && latest.title === "手动" && latest.messages.length === 4, "归档重开");
  const active = await getActiveModelProvider();
  ensure(active?.apiKey === p.apiKey && active.selectedModel === "n" && active.context === 8192, "密文与模型");
  await saveModelProvider({ ...p, apiKey: "", baseUrl: "https://other.example" }, true);
  ensure((await getModelProvider("p"))?.apiKey === "", "清除旧密钥");
  await removeModelProvider("p");
  ensure(!await getActiveModelProvider(), "删除配置");
  ensure(await clearAllConversations() === 1, "清空");
  await open();
  ensure(!(await getConversation(chat.id)) && await hasWelcomed(), "清空后重开");
}

// Produce a legacy fixture from real encrypted credentials and a separate SQLite store.
async function seed() {
  await initializeStorage(() => openSqlite(database("trial-" + crypto.randomUUID())));
}

async function snapshotLegacy() {
  await serialized(async store => {
    const models = await store.readModels();
    await Storage.setItem("dewdrop.storage.v1", JSON.stringify({
      version: 1, cards: await store.listCards(), conversations: await store.listChats(),
    }));
    if (models.key) {
      await Storage.setItem("dewdrop.models.crypto-key.v1", models.key);
      await Storage.setItem("dewdrop.models.config.v1", JSON.stringify({ ...models.config, secrets: models.secrets }));
    }
    await Storage.setItem("dewdrop.chatPreferences.v1", JSON.stringify(await store.readPreferences()));
    if (await store.hasWelcomed()) await Storage.setItem("dewdrop.welcome.v1", "done");
  });
}

async function migration() {
  await seed();
  const card = await saveRepositoryCard({ category: "世界书", name: "A", content: "原始", description: "说明" });
  const chat = await createConversation({ cardIds: [card.id], modelId: "m", modelProfileId: "p",
    packageCards: [{ category: "补充卡", name: "B", content: "补充" }] });
  await completeConversationTurn(chat.id, "1", "2", "标题");
  await updateConversationDraft(chat.id, "保留\n草稿");
  await setConversationsArchived([chat.id], true);
  await saveModelProvider({ id: "p", name: "服务", baseUrl: "https://example.org", modelIds: ["m"],
    selectedModel: "m", apiKey: "sample-key" });
  await finishWelcome();
  await updateChatPreferences({ autoTitle: false });
  await Storage.setItem("dewdrop.storage.v1.corrupt.old", "不可当正常数据");
  await snapshotLegacy();
  const raw = await source.snapshot();
  const interrupted = { ...db, publish: async () => { throw new Error("模拟断电"); } };
  ensure(await rejected(() => openSqlite(interrupted, source)), "中断");
  ensure(!(await db.status()).active && await source.snapshot() === raw, "中断不改来源");
  const mismatch = { ...db, stage: async (ops: Parameters<typeof db.stage>[0]) => {
    await db.stage([...ops, ["touch", ["错误时间", chat.id]]]);
  } };
  ensure(await rejected(() => openSqlite(mismatch, source)) && !(await db.status()).active, "逐条校验");
  await open();
  ensure(await db.recovery() === raw && !raw.includes("sample-key"), "原始副本");
  ensure((await getActiveModelProvider())?.apiKey === "sample-key" && await hasWelcomed(), "密钥和引导");
  ensure(!(await getChatPreferences()).autoTitle, "迁移偏好");
  const migrated = await getConversation(chat.id);
  ensure(migrated?.archived && migrated.cardSnapshots[1].content === "补充" &&
    migrated.messages.map(m => m.content).join("") === "12" && migrated.draft === "保留\n草稿", "迁移记录");
  await updateConversationDraft(chat.id, "仅新库");
  await open();
  ensure((await listConversations()).length === 1 && (await getConversation(chat.id))?.draft === "仅新库", "重启不重复导入");
  ensure(await source.snapshot() === raw, "切换后不写旧库");
  const bad = { ...db, check: async () => { throw new Error("损坏"); } };
  ensure(await rejected(() => initializeStorage(() => openSqlite(bad, source))), "损坏时应阻止启动");
  ensure(await rejected(() => listConversations()), "损坏时不得回退");
  await initializeStorage(() => openSqlite(db, source, true));
  ensure((await getConversation(chat.id))?.draft === "保留\n草稿", "显式恢复");
  await clearAllConversations();
  ensure((await db.status()).backupTime === null && !(await source.snapshot()).includes("保留"), "清空副本");
  await open();
  ensure(!(await listConversations()).length && (await listRepositoryCards()).length === 1, "清空不回填");
}

async function failTurn() {
  await open();
  const c = await createConversation();
  await updateConversationDraft(c.id, "未提交");
  const message = { id: "same", createdAt: c.updatedAt, content: "文本" };
  ensure(await rejected(() => serialized(db => db.changeChat(c, { kind: "turn", title: "新标题",
    messages: [{ ...message, role: "user" }, { ...message, role: "assistant" }] }, "changed"))), "第二条消息应失败");
  await open();
  const after = await getConversation(c.id);
  ensure(after?.draft === "未提交" && after.title === c.title && !after.messages.length, "回滚半轮");
}

async function duringMigration() {
  await seed();
  const chat = await createConversation();
  await snapshotLegacy();
  const raw = await source.snapshot();
  let reads = 0;
  const changed = { ...source, snapshot: async () => ++reads === 1 ? raw : "{}" };
  ensure(await rejected(() => openSqlite(db, changed)) && !(await db.status()).active, "来源变化时不能发布");
  const incomplete = { ...db, stage: async (ops: Parameters<typeof db.stage>[0]) => {
    await db.stage(ops.filter(([name]) => name !== "chat"));
  } };
  ensure(await rejected(() => openSqlite(incomplete, source)) && !(await db.status()).active, "计数不符不能发布");
  await Promise.all([open(), updateConversationDraft(chat.id, "排队写入"), finishWelcome()]);
  ensure(await source.snapshot() === raw, "排队操作不得写入原来源");
  await open();
  ensure((await getConversation(chat.id))?.draft === "排队写入" && await hasWelcomed(), "切换后提交排队操作");
}

function Harness() {
  const result = signal("ready");
  function run(task: () => Promise<void>) {
    result.set("running");
    void task().then(() => result.set("passed")).catch(e => result.set("failed " + String(e)));
  }
  return <View>
    <Button accessibilityLabel="sqlite" onPress={() => run(business)}><Text>SQLite</Text></Button>
    <Button accessibilityLabel="migrate" onPress={() => run(migration)}><Text>迁移</Text></Button>
    <Button accessibilityLabel="rollback" onPress={() => run(failTurn)}><Text>回滚</Text></Button>
    <Button accessibilityLabel="queue" onPress={() => run(duringMigration)}><Text>排队</Text></Button>
    <Text>{result()}</Text>
  </View>;
}

mount(Harness);

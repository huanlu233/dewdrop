import { mount, signal, Text, View, Storage } from "nsh";
import { Button } from "nsh/base";
import { legacySource } from "../shared/persistence/appStorage";
import { database } from "../shared/persistence/sqlite";
import { openSqlite } from "../shared/persistence/migration";
import { finishWelcome, hasWelcomed, initializeStorage, serialized } from "../shared/persistence/session";
import { getActiveModelProvider, getModelProvider, saveModelProvider, removeModelProvider,
  setActiveModel } from "../shared/modelApi";
import { clearAllConversations, completeConversationTurn, createConversation, deleteConversation, deleteRepositoryCard,
  completeRedo, editMessage, listBranches, listVersions, saveConversationSummary, saveTypingDraft, summaryHistory, switchBranch,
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
  const other = await createConversation({ title: "独立会话" });
  const imported = (await getConversation(chat.id))!;
  const branch = await completeRedo(imported, { mode: "resend", targetMessageId: imported.messages[0].id }, "新回答");
  await editMessage(branch, branch.messages[0].id, "修改");
  ensure(await deleteConversation(chat.id) && !!await getConversation(other.id), "单删不影响其他会话");
  const [[counts]] = await db.read<[Record<string, number>[]]>([["counts", []]]);
  ensure(counts.branches === 1 && ["messages", "edits", "summaries", "history", "drafts", "snapshots"].every(k => counts[k] === 0),
    "单删清理分支及关联记录");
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

async function branches() {
  await open();
  const chat = await createConversation({ title: "原名" });
  const current = async () => (await getConversation(chat.id))!;
  for (let n = 1; n <= 30; n++) await completeConversationTurn(chat.id, "问" + n, "答" + n);
  for (const first of [1, 11, 21]) {
    const c = await current();
    ensure(await saveConversationSummary(c, { firstTurn: first, lastTurn: first + 9,
      firstMessageId: c.messages[2 * first - 2].id, lastMessageId: c.messages[2 * first + 17].id,
      content: "摘要" + first }, new AbortController().signal, true), "摘要写入");
  }
  const a = await updateConversationDraft(chat.id, "草稿A");
  const targetMessageId = a.messages[23].id;
  const b = await completeRedo(a, { mode: "regenerate", targetMessageId }, "新12");
  ensure(!b.draft && b.messages.length === 24 && b.summaries.length === 1 && b.title === "原名", "B12");
  const summary = { firstTurn: 11, lastTurn: 12, firstMessageId: b.messages[20].id,
    lastMessageId: b.messages[23].id, content: "B后续摘要" };
  const stale = () => saveConversationSummary(b, summary, new AbortController().signal, true);
  const next = await completeConversationTurn(chat.id, "新问13", "新答13");
  await updateConversationDraft(chat.id, "草稿B");
  const c = await completeRedo(next, { mode: "resend", targetMessageId: next.messages[24].id }, "C13");
  ensure(await rejected(stale), "旧分支后台摘要不能进入当前分支");
  ensure(c.messages[23].versions === 2 && c.messages[25].versions === 2 && (await listBranches(chat.id)).length === 3, "嵌套分支");
  const versions = await listVersions(chat.id, targetMessageId);
  ensure(versions.length === 2 && versions[1].branchId === c.branchId, "最近后续剧情");
  await switchBranch(c, 1);
  await open();
  const original = await current();
  ensure(original.draft === "草稿A" && original.messages.length === 60 && original.summaries.length === 3, "重开原分支");
  const edited = await editMessage(original, original.messages[29].id, "第15轮修改");
  ensure(edited.summaries.length === 1 && (await summaryHistory(edited)).length === 2, "失效摘要保留");
  ensure(await rejected(() => completeRedo(original, { mode: "regenerate", targetMessageId }, "过期")), "修订冲突");
  const revised = await editMessage(edited, edited.messages[14].id, "第8轮修改");
  const d = await completeRedo(revised, { mode: "edit-resend", targetMessageId: a.messages[22].id, text: "改问" }, "D12");
  ensure(d.messages[14].content === "第8轮修改" && d.messages[22].versions === 2 && d.messages[22].content === "改问" &&
    !d.summaries.length && d.messages.length === 24, "修订继承");
  await Promise.all([switchBranch(d, 2), saveTypingDraft(chat.id, "迟到D", d.branchId)]);
  await open();
  const restored = await current();
  ensure(restored.draft === "草稿B" && restored.messages.length === 26 && restored.messages[14].content === "问8" &&
    restored.summaries.length === 1 && (await listConversations()).length === 1, "草稿与修订隔离");
  const prefix = { ...restored, messages: restored.messages.slice(0, 24) };
  ensure(await saveConversationSummary(prefix, summary, new AbortController().signal, true), "纯追加保留已有前缀");
  const changed = await editMessage(await current(), b.messages[21].id, "改写B");
  ensure(await rejected(() => saveConversationSummary(restored, summary, new AbortController().signal, true)) &&
    changed.summaries.length === 1, "旧修订不能写入摘要");
  ensure((await switchBranch(changed, d.branchId!)).draft === "迟到D", "迟到草稿归属");
  ensure(await clearAllConversations() === 1 && !(await listBranches(chat.id)).length, "分支清空");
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
    <Button accessibilityLabel="branches" onPress={() => run(branches)}><Text>分支</Text></Button>
    <Text>{result()}</Text>
  </View>;
}

mount(Harness);

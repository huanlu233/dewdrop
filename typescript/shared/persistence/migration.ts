import { legacySource, parseSidecar } from "./appStorage";
import { isDatabaseEnvelope, key, legacyKey, migrateLegacy, preferencesKey, welcomeKey, withoutLegacyChats } from "./legacyRecords";
import { modelKeys, parseModels, verifyCredentials } from "./models";
import { copyConversation, validCard, validConversation } from "./records";
import { importOps, sqlitePersistence, type Database } from "./sqlite";
import { compressionDefaults, type DataSet, type Persistence, type StoredCard, type StoredConversation } from "./types";

function parse(raw: string, label: string): unknown {
  try { return JSON.parse(raw); }
  catch { throw new Error(label + " JSON 无效，已保留原始数据"); }
}

function unique(ids: string[], label: string) {
  if (ids.some(id => !id.trim()) || new Set(ids).size !== ids.length) throw new Error(label + " ID 为空或重复");
}

function readRecords(values: Map<string, string>) {
  const raw = values.get(key);
  if (raw === undefined) {
    const old = values.get(legacyKey);
    return old === undefined ? { cards: [], conversations: [] } : migrateLegacy(parse(old, "旧数据"));
  }
  const data = parse(raw, "存储");
  if (!isDatabaseEnvelope(data)) throw new Error("存储版本不兼容或列表损坏");
  if (!data.cards.every(validCard)) throw new Error("卡片记录损坏");
  if (!data.conversations.every(validConversation)) throw new Error("对话、快照或消息记录损坏");
  return { cards: data.cards, conversations: data.conversations.map(copyConversation) };
}

function checkRecords(cards: StoredCard[], chats: StoredConversation[]) {
  unique(cards.map(c => c.id), "卡片");
  unique(chats.map(c => c.id), "对话");
  unique(chats.flatMap(c => c.messages.map(m => m.id)), "消息");
  const invalidTime = (date: string) => !Number.isFinite(Date.parse(date));
  if (cards.some(c => invalidTime(c.createdAt) || invalidTime(c.updatedAt) || !c.name.trim())) {
    throw new Error("卡片名称或时间无效");
  }
  for (const chat of chats) {
    unique(chat.cardSnapshots.map(s => s.id), "对话快照");
    if (invalidTime(chat.createdAt) || invalidTime(chat.updatedAt) || chat.messages.some(m => invalidTime(m.createdAt)) ||
        chat.cardSnapshots.some(s => !Number.isSafeInteger(s.order) || s.order < 0 || invalidTime(s.sourceUpdatedAt))) {
      throw new Error("对话时间或快照顺序无效");
    }
  }
}

export async function decodeSource(raw: string): Promise<DataSet> {
  const values = parseSidecar(raw);
  for (const name of values.keys()) {
    if (/^dewdrop\.(storage|data|chatPreferences|models\.(config|secret|crypto-key)|welcome)\.v\d+$/.test(name)
        && !name.endsWith(".v1")) throw new Error("旧数据版本不兼容");
  }
  const { cards, conversations } = readRecords(values);
  checkRecords(cards, conversations);
  const prefs = parse(values.get(preferencesKey) ?? "{}", "对话偏好") as Partial<DataSet["preferences"]>;
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs) || ("version" in prefs && prefs.version !== 1) ||
      [prefs.stream, prefs.autoTitle].some(p => p !== undefined && typeof p !== "boolean")) {
    throw new Error("对话偏好损坏");
  }
  const welcome = values.get(welcomeKey);
  if (welcome !== undefined && welcome !== "done") throw new Error("引导状态无效");
  const models = parseModels(values.get(modelKeys.config) ?? null, values.get(modelKeys.secrets) ?? null,
    values.get(modelKeys.key) ?? null);
  await verifyCredentials(models);
  return { cards, conversations: conversations.map(c => ({ ...c, archived: !!c.archived, branchId: 1, revision: 0 })), models,
    preferences: { stream: prefs.stream ?? true, autoTitle: prefs.autoTitle ?? true, ...compressionDefaults },
    welcomed: welcome === "done" };
}

// Ignore the property insertion order of SQL rows, never the order of arrays.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
}

async function verify(db: Database, expected: DataSet, staged: Persistence) {
  const { cards, conversations, models, welcomed } = expected;
  const providers = models.config.providers;
  const counts = {
    cards: cards.length, conversations: conversations.length,
    messages: conversations.reduce((n, c) => n + c.messages.length, 0),
    summaries: 0, branches: conversations.length, edits: 0, history: 0,
    snapshots: conversations.reduce((n, c) => n + c.cardSnapshots.length, 0),
    drafts: conversations.filter(c => c.draft).length, providers: providers.length,
    models: providers.reduce((n, p) => n + p.modelIds.length, 0),
    credentials: Object.keys(models.secrets).length, preferences: 1,
    settings: Number(welcomed) + Number(models.key !== null) + Number(models.config.activeProviderId !== null),
  };
  const [[actual]] = await db.read<[Record<string, number>[]]>([["counts", []]], true);
  if (canonical(actual) !== canonical(counts)) throw new Error("临时库记录数量不符");
  const result: DataSet = { cards: await staged.listCards(), conversations: await staged.listChats(),
    preferences: await staged.readPreferences(), models: await staged.readModels(), welcomed: await staged.hasWelcomed() };
  for (const field of Object.keys(expected) as (keyof DataSet)[]) {
    if (canonical(expected[field]) !== canonical(result[field])) throw new Error("临时库内容校验失败 · " + field);
  }
  await verifyCredentials(result.models);
}

export async function openSqlite(db: Database, source = legacySource(), restore = false): Promise<Persistence> {
  const status = await db.status();
  const clearSources = async () => {
    if ((await db.status()).backupTime !== null) await source.clearCopies(await db.recovery(), withoutLegacyChats);
  };
  const live = sqlitePersistence(db, clearSources);
  if (status.active && !restore) {
    await db.check();
    await verifyCredentials(await live.readModels());
    return live;
  }
  if (restore && (!status.active || status.backupTime === null)) throw new Error("没有可用的迁移副本");
  const raw = restore ? await db.recovery() : await source.snapshot();
  if (!restore && await db.backup(raw) !== raw) throw new Error("原始数据副本校验失败");
  const data = await decodeSource(raw);
  await db.stage(importOps(data));
  await verify(db, data, sqlitePersistence(db, clearSources, true));
  if (!restore && await source.snapshot() !== raw) throw new Error("旧数据已更改，请重试");
  await db.publish(restore);
  await db.check();
  return live;
}

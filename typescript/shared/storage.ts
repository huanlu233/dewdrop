import { Storage } from "./appStorage";

export const cardCategories = ["角色卡", "世界书", "补充卡"] as const;
export type CardCategory = typeof cardCategories[number];
export type ConversationRole = "user" | "assistant";

export type StoredCard = {
  id: string;
  category: CardCategory;
  name: string;
  description: string;
  content: string;
  createdAt: string;
  updatedAt: string;
};

export type ConversationMessage = {
  id: string;
  role: ConversationRole;
  content: string;
  createdAt: string;
};

export type StoredCardSnapshot = {
  id: string;
  category: CardCategory;
  name: string;
  content: string;
  sourceUpdatedAt: string;
  order: number;
};

export type StoredConversation = {
  id: string;
  title: string;
  titleMode: "automatic" | "manual";
  createdAt: string;
  updatedAt: string;
  modelProfileId: string | null;
  modelId: string | null;
  officialSystemPrompt: string;
  cardSnapshots: StoredCardSnapshot[];
  messages: ConversationMessage[];
  draft: string;
  archived?: boolean;
};

export type ConversationCreation = {
  title?: string;
  modelProfileId?: string | null;
  modelId?: string | null;
  officialSystemPrompt?: string;
  cardIds?: readonly string[];
  packageCards?: readonly Pick<StoredCard, "category" | "name" | "content">[];
};

type DatabaseV1 = { version: 1; cards: StoredCard[]; conversations: StoredConversation[] };
const key = "dewdrop.storage.v1";
const legacyKey = "dewdrop.data.v1";
const preferencesKey = "dewdrop.chatPreferences.v1";
export type ChatPreferences = { stream: boolean; autoTitle: boolean };
const clearListeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();
let nextId = 0;

function serialized<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation, operation);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

async function readPreferences(): Promise<ChatPreferences> {
  const raw = await Storage.getItem(preferencesKey);
  let prefs: Partial<ChatPreferences> | null;
  try { prefs = raw ? JSON.parse(raw) : null; }
  catch { prefs = null; }
  return { stream: prefs?.stream !== false, autoTitle: prefs?.autoTitle !== false };
}

export function getChatPreferences(): Promise<ChatPreferences> {
  return serialized(readPreferences);
}

export function updateChatPreferences(patch: Partial<ChatPreferences>): Promise<ChatPreferences> {
  return serialized(async () => {
    const current = await readPreferences();
    const next = { stream: patch.stream ?? current.stream, autoTitle: patch.autoTitle ?? current.autoTitle };
    await Storage.setItem(preferencesKey, JSON.stringify(next));
    return next;
  });
}

function emptyDatabase(): DatabaseV1 { return { version: 1, cards: [], conversations: [] }; }

function validCard(value: unknown): value is StoredCard {
  if (!value || typeof value !== "object") return false;
  const card = value as Partial<StoredCard>;
  return typeof card.id === "string" && !!card.id && isCategory(card.category) &&
    typeof card.name === "string" && typeof card.description === "string" && typeof card.content === "string" &&
    typeof card.createdAt === "string" && typeof card.updatedAt === "string";
}

function validConversation(value: unknown): value is StoredConversation {
  if (!value || typeof value !== "object") return false;
  const chat = value as Partial<StoredConversation>;
  return typeof chat.id === "string" && !!chat.id && typeof chat.title === "string" &&
    (chat.titleMode === "automatic" || chat.titleMode === "manual") && typeof chat.createdAt === "string" &&
    typeof chat.updatedAt === "string" && Array.isArray(chat.cardSnapshots) && Array.isArray(chat.messages) &&
    typeof chat.draft === "string" && chat.cardSnapshots.every(validSnapshot) && chat.messages.every(validMessage) &&
    (chat.archived === undefined || typeof chat.archived === "boolean") &&
    (chat.modelProfileId === null || typeof chat.modelProfileId === "string" || chat.modelProfileId === undefined) &&
    (chat.modelId === null || typeof chat.modelId === "string" || chat.modelId === undefined) &&
    (chat.officialSystemPrompt === undefined || typeof chat.officialSystemPrompt === "string");
}

function validSnapshot(value: unknown): value is StoredCardSnapshot {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<StoredCardSnapshot>;
  return typeof item.id === "string" && isCategory(item.category) && typeof item.name === "string" &&
    typeof item.content === "string" && typeof item.sourceUpdatedAt === "string" && typeof item.order === "number";
}

function validMessage(value: unknown): value is ConversationMessage {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ConversationMessage>;
  return typeof item.id === "string" && (item.role === "user" || item.role === "assistant") &&
    typeof item.content === "string" && typeof item.createdAt === "string";
}

function isCategory(value: unknown): value is CardCategory {
  return cardCategories.includes(value as CardCategory);
}

function copyConversation(conversation: StoredConversation): StoredConversation {
  return { ...conversation, modelProfileId: conversation.modelProfileId ?? null,
    modelId: conversation.modelId ?? null, officialSystemPrompt: conversation.officialSystemPrompt ?? "",
    cardSnapshots: conversation.cardSnapshots.map(item => ({ ...item })),
    messages: conversation.messages.map(item => ({ ...item })) };
}

async function read(): Promise<DatabaseV1> {
  const raw = await Storage.getItem(key);
  if (raw !== null) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
    if (parsed && typeof parsed === "object" && "version" in parsed && parsed.version !== 1) {
      throw new Error("存储版本不兼容，已保留原始数据");
    }
    if (!isDatabaseEnvelope(parsed)) return recover(raw, key, emptyDatabase());
    const cards = parsed.cards.filter(validCard);
    const conversations = parsed.conversations.filter(validConversation).map(copyConversation);
    const db: DatabaseV1 = { version: 1, cards, conversations };
    if (cards.length !== parsed.cards.length || conversations.length !== parsed.conversations.length) {
      return recover(raw, key, db);
    }
    return db;
  }

  const legacy = await Storage.getItem(legacyKey);
  if (legacy === null) return emptyDatabase();
  let migrated: DatabaseV1;
  try {
    migrated = migrateLegacy(JSON.parse(legacy));
  } catch {
    return recover(legacy, legacyKey, emptyDatabase());
  }
  await write(migrated);
  return migrated;
}

function isDatabaseEnvelope(value: unknown): value is { version: 1; cards: unknown[]; conversations: unknown[] } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DatabaseV1>;
  return candidate.version === 1 && Array.isArray(candidate.cards) && Array.isArray(candidate.conversations);
}

function migrateLegacy(value: unknown): DatabaseV1 {
  if (!value || typeof value !== "object") throw new Error("旧存储格式无效");
  const source = value as { cards?: unknown; conversations?: unknown };
  if (!Array.isArray(source.cards)) throw new Error("旧卡片仓库无效");
  const cards: StoredCard[] = source.cards.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const old = item as Record<string, unknown>;
    if (!isCategory(old.category) || typeof old.name !== "string") return [];
    const createdAt = typeof old.createdAt === "string" ? old.createdAt :
      typeof old.importedAt === "number" && Number.isFinite(new Date(old.importedAt).getTime())
        ? new Date(old.importedAt).toISOString() : now();
    return [{ id: typeof old.id === "string" && old.id ? old.id : id("card"),
      category: old.category, name: old.name, description: typeof old.description === "string" ? old.description : "",
      content: typeof old.content === "string" ? old.content : "", createdAt,
      updatedAt: typeof old.updatedAt === "string" ? old.updatedAt : createdAt }];
  });
  const conversations = Array.isArray(source.conversations)
    ? source.conversations.filter(validConversation).map(copyConversation) : [];
  return { version: 1, cards, conversations };
}

async function recover(raw: string, sourceKey: string, recovered: DatabaseV1): Promise<DatabaseV1> {
  // Never overwrite a damaged database if its recovery copy could not be saved.
  await Storage.setItem(sourceKey + ".corrupt." + id("backup"), raw);
  await write(recovered);
  return recovered;
}

async function write(db: DatabaseV1): Promise<void> {
  await Storage.setItem(key, JSON.stringify(db));
}

function id(prefix: string): string {
  nextId++;
  return prefix + "_" + Date.now().toString(36) + "_" + nextId.toString(36) + "_" +
    Math.random().toString(36).slice(2, 10);
}

function now(): string { return new Date().toISOString(); }

export async function listRepositoryCards(): Promise<StoredCard[]> {
  return serialized(async () => (await read()).cards.reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}

export async function getRepositoryCard(cardId: string): Promise<StoredCard | undefined> {
  return serialized(async () => (await read()).cards.find(card => card.id === cardId));
}

export async function saveRepositoryCard(input: Omit<StoredCard, "id" | "createdAt" | "updatedAt"> &
  Partial<Pick<StoredCard, "id" | "createdAt" | "updatedAt">>): Promise<StoredCard> {
  return serialized(async () => {
    const db = await read();
    const previous = input.id ? db.cards.find(card => card.id === input.id) : undefined;
    const timestamp = now();
    const card: StoredCard = {
      id: input.id ?? id("card"), category: input.category, name: input.name.trim(),
      description: input.description, content: input.content,
      createdAt: previous?.createdAt ?? input.createdAt ?? timestamp, updatedAt: timestamp,
    };
    if (!card.name) throw new Error("卡片名称不能为空");
    if (!validCard(card)) throw new Error("卡片格式无效");
    db.cards = previous ? db.cards.map(item => item.id === card.id ? card : item) : [...db.cards, card];
    await write(db);
    return { ...card };
  });
}

export async function deleteRepositoryCard(cardId: string): Promise<boolean> {
  return serialized(async () => {
    const db = await read();
    const next = db.cards.filter(card => card.id !== cardId);
    if (next.length === db.cards.length) return false;
    db.cards = next;
    await write(db);
    return true;
  });
}

export function exportRepositoryCard(card: StoredCard): string {
  return JSON.stringify({ format: "dewdrop.card", version: 1, card }, null, 2);
}

export async function importRepositoryCard(serializedCard: string): Promise<StoredCard> {
  let parsed: unknown;
  try { parsed = JSON.parse(serializedCard); }
  catch { throw new Error("卡片文件不是有效 JSON"); }
  const wrapper = parsed as { format?: unknown; version?: unknown; card?: unknown };
  if (wrapper?.format === "dewdrop.card" && wrapper.version !== 1) throw new Error("卡片版本不兼容");
  const candidate = wrapper?.format === "dewdrop.card" ? wrapper.card : parsed;
  if (!validCard(candidate)) throw new Error("卡片文件缺少有效的分类、名称或正文");
  return saveRepositoryCard({ category: candidate.category, name: candidate.name,
    description: candidate.description, content: candidate.content });
}

export async function listConversations(): Promise<StoredConversation[]> {
  return serialized(async () => (await read()).conversations.reverse().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export async function getConversation(conversationId: string): Promise<StoredConversation | undefined> {
  return serialized(async () => {
    const found = (await read()).conversations.find(item => item.id === conversationId);
    return found ? copyConversation(found) : undefined;
  });
}

export async function createConversation(input: ConversationCreation = {}): Promise<StoredConversation> {
  return serialized(async () => {
    const db = await read();
    const timestamp = now();
    const byId = new Map(db.cards.map(card => [card.id, card]));
    const cards: Pick<StoredCard, "id" | "category" | "name" | "content" | "updatedAt">[] = [];
    for (const cardId of new Set(input.cardIds ?? [])) {
      const card = byId.get(cardId);
      if (!card) throw new Error("所选卡片已不存在，请重新选择");
      cards.push(card);
    }
    for (const card of input.packageCards ?? []) {
      if (!isCategory(card.category) || !card.name?.trim() || typeof card.content !== "string") {
        throw new Error("导入的卡片格式无效");
      }
      cards.push({ ...card, id: id("package"), updatedAt: timestamp });
    }
    cards.sort((a, b) => cardCategories.indexOf(a.category) - cardCategories.indexOf(b.category));
    const snapshot = cards.map((card, order) => ({ id: card.id, category: card.category,
      name: card.name, content: card.content, sourceUpdatedAt: card.updatedAt, order }));
    const title = input.title?.trim() || "世界";
    const conversation: StoredConversation = {
      id: id("chat"), title, titleMode: input.title?.trim() ? "manual" : "automatic",
      createdAt: timestamp, updatedAt: timestamp, modelProfileId: input.modelProfileId ?? null,
      modelId: input.modelId ?? null, officialSystemPrompt: input.officialSystemPrompt ?? "",
      cardSnapshots: snapshot, messages: [], draft: "",
    };
    db.conversations.push(conversation);
    await write(db);
    return copyConversation(conversation);
  });
}

async function updateConversation(conversationId: string,
  update: (conversation: StoredConversation) => StoredConversation | Promise<StoredConversation>): Promise<StoredConversation> {
  return serialized(async () => {
    const db = await read();
    const index = db.conversations.findIndex(item => item.id === conversationId);
    if (index < 0) throw new Error("找不到此对话");
    const next = await update(copyConversation(db.conversations[index]));
    next.updatedAt = now();
    db.conversations[index] = next;
    await write(db);
    return copyConversation(next);
  });
}

export function updateConversationDraft(conversationId: string, draft: string): Promise<StoredConversation> {
  return updateConversation(conversationId, item => ({ ...item, draft }));
}

export function updateConversationModel(conversationId: string, modelProfileId: string | null,
  modelId: string | null): Promise<StoredConversation> {
  return updateConversation(conversationId, item => ({ ...item, modelProfileId, modelId }));
}

export function renameConversation(conversationId: string, title: string): Promise<StoredConversation> {
  const normalized = title.trim();
  if (!normalized) return Promise.reject(new Error("对话名称不能为空"));
  return updateConversation(conversationId, item => ({ ...item, title: normalized, titleMode: "manual" }));
}

export function completeConversationTurn(conversationId: string, userText: string, assistantText: string,
  generatedTitle?: string): Promise<StoredConversation> {
  if (!userText.trim() || !assistantText.trim()) return Promise.reject(new Error("对话内容不能为空"));
  return updateConversation(conversationId, async item => {
    const timestamp = now();
    const firstExchange = !item.messages.some(message => message.role === "user");
    const next = { ...item,
      messages: [...item.messages, { id: id("message"), role: "user" as const, content: userText, createdAt: timestamp },
        { id: id("message"), role: "assistant" as const, content: assistantText, createdAt: timestamp }],
      draft: "",
    };
    if (firstExchange && item.titleMode === "automatic" && generatedTitle?.trim() && (await readPreferences()).autoTitle) {
      next.title = generatedTitle.trim();
    }
    return next;
  });
}

export async function deleteConversation(conversationId: string): Promise<boolean> {
  return (await deleteConversations([conversationId])) > 0;
}

export function onConversationsCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => { clearListeners.delete(listener); };
}

export function clearAllConversations(): Promise<number> {
  return serialized(async () => {
    const db = await read();
    const count = db.conversations.length;
    // Clear recognized legacy copies too. Keep their cards and unrelated fields intact.
    for (const name of await Storage.keys()) {
      if (name !== legacyKey && !name.startsWith(key + ".corrupt.") && !name.startsWith(legacyKey + ".corrupt.")) continue;
      const raw = await Storage.getItem(name);
      if (!raw) continue;
      let backup: { conversations?: unknown };
      try { backup = JSON.parse(raw); } catch { continue; }
      if (Array.isArray(backup?.conversations) && backup.conversations.length) {
        await Storage.setItem(name, JSON.stringify({ ...backup, conversations: [] }));
      }
    }
    if (count) await write({ ...db, conversations: [] });
    for (const listener of [...clearListeners]) listener();
    return count;
  });
}

export function deleteConversations(ids: readonly string[]): Promise<number> {
  const selected = new Set(ids);
  return serialized(async () => {
    const db = await read();
    const before = db.conversations.length;
    db.conversations = db.conversations.filter(item => !selected.has(item.id));
    const count = before - db.conversations.length;
    if (count) await write(db);
    return count;
  });
}

export function setConversationsArchived(ids: readonly string[], archived: boolean): Promise<number> {
  const selected = new Set(ids);
  return serialized(async () => {
    const db = await read();
    let count = 0;
    for (const chat of db.conversations) {
      if (selected.has(chat.id) && !!chat.archived !== archived) {
        chat.archived = archived;
        count++;
      }
    }
    if (count) await write(db);
    return count;
  });
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const promptSections: readonly { category: CardCategory; section: string; item: string }[] = [
  { category: "角色卡", section: "role_cards", item: "role_card" },
  { category: "世界书", section: "world_books", item: "world_book" },
  { category: "补充卡", section: "supplement_cards", item: "supplement_card" },
];

export function buildStructuredSystemPrompt(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]): string {
  const parts = [`<official_system_prompt>\n${escapeXml(officialPrompt)}\n</official_system_prompt>`];
  for (const group of promptSections) {
    const items = snapshots.filter(snapshot => snapshot.category === group.category).sort((a, b) => a.order - b.order);
    const content = items.map((snapshot, index) => {
      const safeName = escapeXml(snapshot.name);
      const safeContent = escapeXml(snapshot.content);
      return `<${group.item} index="${index + 1}" name="${safeName}">\n${safeContent}\n</${group.item}>`;
    });
    parts.push(`<${group.section}>${content.length ? `\n${content.join("\n\n")}\n` : ""}</${group.section}>`);
  }
  return parts.join("\n\n");
}

export function conversationSystemPrompt(conversation: StoredConversation): string {
  return buildStructuredSystemPrompt(conversation.officialSystemPrompt, conversation.cardSnapshots);
}

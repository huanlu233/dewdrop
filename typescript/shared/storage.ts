import { serialized } from "./persistence/session";
import { copyConversation, id, isCategory, now, validCard } from "./persistence/records";
import { cardCategories, changedChat, type StoredCard, type StoredConversation, type ConversationCreation,
  type ChatChange, type ChatPreferences, type CardCategory, type StoredCardSnapshot, type Persistence,
  type ConversationSummary } from "./persistence/types";

export { cardCategories, type StoredCard, type StoredConversation, type StoredCardSnapshot, type ConversationRole,
  type CardCategory, type ConversationMessage, type ConversationCreation, type ChatPreferences,
  type ConversationSummary } from "./persistence/types";

const clearListeners = new Set<() => void>();
const compressionListeners = new Set<(id?: string) => void>();
const summaryListeners = new Set<(id: string, summaries: ConversationSummary[]) => void>();

export function onSummariesChanged(listener: (id: string, summaries: ConversationSummary[]) => void) {
  summaryListeners.add(listener);
  return () => { summaryListeners.delete(listener); };
}

export function onCompressionInvalidated(listener: (id?: string) => void) {
  compressionListeners.add(listener);
  return () => { compressionListeners.delete(listener); };
}

function invalidateCompression(id?: string) {
  for (const listener of compressionListeners) listener(id);
}

export function getChatPreferences(): Promise<ChatPreferences> {
  return serialized(db => db.readPreferences());
}

export function updateChatPreferences(patch: Partial<ChatPreferences>): Promise<ChatPreferences> {
  return serialized(async db => {
    const current = await db.readPreferences();
    const next = { ...current, ...patch };
    await db.savePreferences(next);
    if (current.autoCompress !== next.autoCompress || current.smartCompress !== next.smartCompress ||
        current.compressionThreshold !== next.compressionThreshold || current.compressionTurns !== next.compressionTurns) {
      invalidateCompression();
    }
    return next;
  });
}

export async function listRepositoryCards(): Promise<StoredCard[]> {
  return serialized(async db => (await db.listCards()).reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}

export async function getRepositoryCard(cardId: string): Promise<StoredCard | undefined> {
  return serialized(async db => db.getCard(cardId));
}

export async function saveRepositoryCard(input: Omit<StoredCard, "id" | "createdAt" | "updatedAt"> &
  Partial<Pick<StoredCard, "id" | "createdAt" | "updatedAt">>): Promise<StoredCard> {
  return serialized(async db => {
    const previous = input.id ? await db.getCard(input.id) : undefined;
    const timestamp = now();
    const card: StoredCard = {
      id: input.id ?? id("card"), category: input.category, name: input.name.trim(),
      description: input.description, content: input.content,
      createdAt: previous?.createdAt ?? input.createdAt ?? timestamp, updatedAt: timestamp,
    };
    if (!card.name) throw new Error("卡片名称不能为空");
    if (!validCard(card)) throw new Error("卡片格式无效");
    await db.saveCard(card);
    return { ...card };
  });
}

export function deleteRepositoryCard(cardId: string): Promise<boolean> {
  return serialized(db => db.removeCard(cardId));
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
  return serialized(async db => (await db.listChats()).reverse().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export function getConversation(conversationId: string): Promise<StoredConversation | undefined> {
  return serialized(db => db.getChat(conversationId));
}

export async function createConversation(input: ConversationCreation = {}): Promise<StoredConversation> {
  return serialized(async db => {
    const timestamp = now();
    const byId = new Map((await db.listCards()).map(card => [card.id, card]));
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
      cardSnapshots: snapshot, messages: [], summaries: [], draft: "",
    };
    await db.insertChat(conversation);
    return copyConversation(conversation);
  });
}

function updateConversation(conversationId: string,
  update: (chat: StoredConversation, db: Persistence) => ChatChange | Promise<ChatChange>): Promise<StoredConversation> {
  return serialized(async db => {
    const chat = await db.getChat(conversationId);
    if (!chat) throw new Error("找不到此对话");
    const change = await update(chat, db);
    const time = now();
    await db.changeChat(chat, change, time);
    if (change.kind === "binding") invalidateCompression(chat.id);
    return changedChat(chat, change, time);
  });
}

export function updateConversationDraft(conversationId: string, draft: string): Promise<StoredConversation> {
  return updateConversation(conversationId, () => ({ kind: "draft", draft }));
}

// Typing only needs a write. Load the full conversation once at send time.
export function saveTypingDraft(id: string, draft: string) {
  return serialized(db => db.saveDraft(id, draft, now()));
}

export function updateConversationModel(conversationId: string, modelProfileId: string | null,
  modelId: string | null): Promise<StoredConversation> {
  return updateConversation(conversationId, () => ({ kind: "binding", modelProfileId, modelId }));
}

export function renameConversation(conversationId: string, title: string): Promise<StoredConversation> {
  const normalized = title.trim();
  if (!normalized) return Promise.reject(new Error("对话名称不能为空"));
  return updateConversation(conversationId, () => ({ kind: "rename", title: normalized }));
}

export function completeConversationTurn(conversationId: string, userText: string, assistantText: string,
  generatedTitle?: string): Promise<StoredConversation> {
  if (!userText.trim() || !assistantText.trim()) return Promise.reject(new Error("对话内容不能为空"));
  return updateConversation(conversationId, async (item, db): Promise<ChatChange> => {
    const timestamp = now();
    const firstExchange = !item.messages.some(message => message.role === "user");
    const title = firstExchange && item.titleMode === "automatic" && generatedTitle?.trim() &&
      (await db.readPreferences()).autoTitle ? generatedTitle.trim() : item.title;
    return { kind: "turn", title, messages: [
      { id: id("message"), role: "user", content: userText, createdAt: timestamp },
      { id: id("message"), role: "assistant", content: assistantText, createdAt: timestamp },
    ] };
  });
}

export async function deleteConversation(conversationId: string): Promise<boolean> {
  return (await deleteConversations([conversationId])) > 0;
}

// Only the short validation and commit run on the storage queue. New turns and drafts may
// arrive during generation, so never replace the conversation with the request snapshot.
export function saveConversationSummary(source: StoredConversation, summary: ConversationSummary, signal: AbortSignal,
  manual = false) {
  return serialized(async db => {
    const current = await db.getChat(source.id);
    if (!current || (!manual && !(await db.readPreferences()).autoCompress) || signal.aborted) return false;
    if (current.modelProfileId !== source.modelProfileId || current.modelId !== source.modelId ||
        current.summaries.length !== source.summaries.length ||
        source.summaries.some((s, i) => s.content !== current.summaries[i].content) ||
        (current.summaries.at(-1)?.lastTurn ?? 0) + 1 !== summary.firstTurn ||
        source.messages.some((before, i) => {
          const after = current.messages[i];
          return before.id !== after?.id || before.role !== after.role || before.content !== after.content;
        })) throw new Error("对话已变更，已保留原文");
    await db.appendSummary(source.id, summary);
    const summaries = [...current.summaries, summary];
    for (const listener of summaryListeners) listener(source.id, summaries);
    return true;
  });
}

export function editConversationSummary(id: string, before: ConversationSummary, text: string) {
  return serialized(async db => {
    const content = text.trim();
    if (!content) throw new Error("摘要不能为空");
    const current = await db.getChat(id);
    if (!current) throw new Error("找不到此对话");
    await db.editSummary(id, before, content);
    invalidateCompression(id);
    const summaries = current.summaries.map(s => s.firstTurn === before.firstTurn ? { ...s, content } : s);
    for (const listener of summaryListeners) listener(id, summaries);
  });
}

export function onConversationsCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => { clearListeners.delete(listener); };
}

export function clearAllConversations(): Promise<number> {
  return serialized(async db => {
    const count = await db.clearChats();
    invalidateCompression();
    for (const listener of [...clearListeners]) listener();
    return count;
  });
}

export function deleteConversations(ids: readonly string[]): Promise<number> {
  return serialized(async db => {
    const unique = [...new Set(ids)];
    const count = await db.removeChats(unique);
    for (const id of unique) invalidateCompression(id);
    return count;
  });
}

export function setConversationsArchived(ids: readonly string[], archived: boolean): Promise<number> {
  return serialized(db => db.archive([...new Set(ids)], archived));
}

export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const promptSections: readonly { category: CardCategory; section: string; item: string }[] = [
  { category: "角色卡", section: "role_cards", item: "role_card" },
  { category: "世界书", section: "world_books", item: "world_book" },
  { category: "补充卡", section: "supplement_cards", item: "supplement_card" },
];

export function systemPromptParts(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]) {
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
  return parts;
}

export function buildStructuredSystemPrompt(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]): string {
  return systemPromptParts(officialPrompt, snapshots).join("\n\n");
}

export function conversationSystemPrompt(conversation: StoredConversation): string {
  return buildStructuredSystemPrompt(conversation.officialSystemPrompt, conversation.cardSnapshots);
}

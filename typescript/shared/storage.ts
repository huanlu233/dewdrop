import { serialized } from "./persistence/session";
import { locate, redoTarget, samePath, type Redo } from "./chat/branches";
import { cardText, composePrompt, joinPrompt, looksLikeXml } from "./repository/cardText";
import { jsonFieldError, parseCardJson, validateCard, xmlInput } from "./repository/cards";
import { copyConversation, id, invalidCardField, isCategory, now, validCard } from "./persistence/records";
import { cardCategories, changedChat, type StoredCard, type StoredConversation, type ConversationCreation,
  type ChatChange, type ChatPreferences, type StoredCardSnapshot, type Persistence,
  type ConversationSummary } from "./persistence/types";

export { cardCategories, type StoredCard, type StoredConversation, type StoredCardSnapshot, type ConversationRole,
  type CardCategory, type ConversationMessage, type ConversationCreation, type ChatPreferences,
  type ConversationSummary } from "./persistence/types";

const clearListeners = new Set<() => void>();
const compressionListeners = new Set<(id?: string) => void>();
type SummaryListener = (id: string, summaries: ConversationSummary[], branchId: number) => void;
const summaryListeners = new Set<SummaryListener>();

export function onSummariesChanged(listener: SummaryListener) {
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
    validateCard(card);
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
  if (serializedCard.trimStart().startsWith("<")) return saveRepositoryCard(xmlInput(serializedCard));
  const parsed = parseCardJson(serializedCard);
  const wrapper = parsed as { format?: unknown; version?: unknown; card?: unknown };
  if (wrapper?.format === "dewdrop.card" && wrapper.version !== 1) throw jsonFieldError(serializedCard, "version", "卡片版本不兼容");
  const candidate = wrapper?.format === "dewdrop.card" ? wrapper.card : parsed;
  if (!validCard(candidate)) {
    throw jsonFieldError(serializedCard, invalidCardField(candidate) ?? "card", "缺少字段或字段值无效");
  }
  if (looksLikeXml(candidate.content)) {
    const xml = xmlInput(candidate.content);
    return saveRepositoryCard({ ...xml, name: candidate.name, description: candidate.description });
  }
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
    const prepared = cards.map(card => ({ id: card.id, sourceUpdatedAt: card.updatedAt, ...cardText(card) }));
    prepared.sort((a, b) => cardCategories.indexOf(a.category) - cardCategories.indexOf(b.category));
    const snapshot = prepared.map<StoredCardSnapshot>((card, order) => ({ id: card.id, category: card.category,
      name: card.name, content: card.body, contentFormat: "text", sourceUpdatedAt: card.sourceUpdatedAt, order }));
    const greeting = prepared.find(card => card.category === "角色卡")?.greeting;
    const title = input.title?.trim() || "世界";
    const conversation: StoredConversation = {
      id: id("chat"), branchId: 1, revision: 0, title, titleMode: input.title?.trim() ? "manual" : "automatic",
      createdAt: timestamp, updatedAt: timestamp, modelProfileId: input.modelProfileId ?? null,
      modelId: input.modelId ?? null, officialSystemPrompt: input.officialSystemPrompt ?? "",
      cardSnapshots: snapshot, summaries: [], draft: "",
      messages: greeting ? [{ id: id("message"), role: "assistant", content: greeting, createdAt: timestamp }] : [],
    };
    await db.insertChat(conversation);
    return copyConversation(conversation);
  });
}

export class CommittedReadError extends Error {
  constructor() { super("修改已保存，但无法刷新，请退出后重新打开对话"); }
}

function updateConversation(conversationId: string,
  update: (chat: StoredConversation, db: Persistence) => ChatChange | Promise<ChatChange>,
  source?: StoredConversation, signal?: AbortSignal): Promise<StoredConversation> {
  return serialized(async db => {
    const chat = await db.getChat(conversationId);
    if (!chat) throw new Error("找不到此对话");
    if (source && (!samePath(source, chat) || source.modelId !== chat.modelId || source.modelProfileId !== chat.modelProfileId)) {
      throw new Error("对话或模型已变更，请重新打开");
    }
    const change = await update(chat, db);
    if (signal?.aborted) throw new Error("请求已取消");
    if (change.kind === "switch" && change.branchId === chat.branchId) return chat;
    const time = now();
    await db.changeChat(chat, change, time);
    if (change.kind === "fork" || change.kind === "switch" || change.kind === "edit") {
      invalidateCompression(chat.id);
      const saved = await db.getChat(chat.id).catch(() => db.getChat(chat.id)).catch(() => undefined);
      if (!saved) throw new CommittedReadError();
      return saved;
    }
    if (change.kind === "binding") invalidateCompression(chat.id);
    return changedChat(chat, change, time);
  });
}

export function updateConversationDraft(conversationId: string, draft: string): Promise<StoredConversation> {
  return updateConversation(conversationId, () => ({ kind: "draft", draft }));
}

// Typing only needs a write. Load the full conversation once at send time.
export function saveTypingDraft(id: string, draft: string, branchId?: number) {
  return serialized(db => db.saveDraft(id, draft, now(), branchId));
}

export const listBranches = (id: string) => serialized(db => db.branches(id));
export const listVersions = (id: string, message: string) => serialized(db => db.versions(id, message));
export const summaryHistory = (chat: StoredConversation) => serialized(db => db.history(chat.id, chat.branchId ?? 1));

export function switchBranch(chat: StoredConversation, branchId: number) {
  return updateConversation(chat.id, () => ({ kind: "switch", branchId }), chat);
}

export function editMessage(chat: StoredConversation, messageId: string, content: string) {
  return updateConversation(chat.id, current => {
    const { message, target, greeting } = locate(current, messageId);
    if (!target && !greeting) throw new Error("独立消息暂不支持编辑");
    if (!content.trim() || content === message.content) throw new Error("请输入新的消息正文");
    return { kind: "edit", messageId, content, turn: target?.turn ?? 0 };
  }, chat);
}

export function completeRedo(chat: StoredConversation, request: Redo, answer: string, signal?: AbortSignal) {
  return updateConversation(chat.id, async (current, db): Promise<ChatChange> => {
    if (!answer.trim()) throw new Error("模型回复为空");
    const { start, text, turn } = redoTarget(current, request);
    const branchId = (await db.branches(chat.id)).reduce((n, b) => Math.max(n, b.branchId), 0) + 1;
    const rewrite = request.mode === "edit-resend";
    const createdAt = now();
    return { kind: "fork", branchId, source: request.mode, turn, index: start + (rewrite ? 0 : 1), messages: [
      ...(rewrite ? [{ id: id("message"), role: "user" as const, content: text, createdAt }] : []),
      { id: id("message"), role: "assistant", content: answer, createdAt },
    ] };
  }, chat, signal);
}

export function updateConversationModel(conversationId: string, modelProfileId: string | null,
  modelId: string | null, source?: StoredConversation): Promise<StoredConversation> {
  return updateConversation(conversationId, () => ({ kind: "binding", modelProfileId, modelId }), source);
}

export function renameConversation(conversationId: string, title: string): Promise<StoredConversation> {
  const normalized = title.trim();
  if (!normalized) return Promise.reject(new Error("对话名称不能为空"));
  return updateConversation(conversationId, () => ({ kind: "rename", title: normalized }));
}

export function completeConversationTurn(conversationId: string, userText: string, assistantText: string,
  generatedTitle?: string, source?: StoredConversation, signal?: AbortSignal): Promise<StoredConversation> {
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
  }, source, signal);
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
    if (current.branchId !== source.branchId || current.revision !== source.revision ||
        current.modelProfileId !== source.modelProfileId || current.modelId !== source.modelId ||
        current.summaries.length !== source.summaries.length ||
        source.summaries.some((s, i) => s.content !== current.summaries[i].content) ||
        (current.summaries.at(-1)?.lastTurn ?? 0) + 1 !== summary.firstTurn ||
        source.messages.some((before, i) => {
          const after = current.messages[i];
          return before.id !== after?.id || before.role !== after.role || before.content !== after.content;
        })) throw new Error("对话已变更，已保留原文");
    await db.appendSummary(current, summary);
    const summaries = [...current.summaries, summary];
    for (const listener of summaryListeners) listener(source.id, summaries, current.branchId ?? 1);
    return true;
  });
}

export function editConversationSummary(id: string, before: ConversationSummary, text: string, source?: StoredConversation) {
  return serialized(async db => {
    const content = text.trim();
    if (!content) throw new Error("摘要不能为空");
    const current = await db.getChat(id);
    if (!current) throw new Error("找不到此对话");
    if (source && !samePath(current, source)) throw new Error("分支已变更，请重新打开");
    await db.editSummary(current, before, content);
    invalidateCompression(id);
    const summaries = current.summaries.map(s => s.firstTurn === before.firstTurn ? { ...s, content } : s);
    for (const listener of summaryListeners) listener(id, summaries, current.branchId ?? 1);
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

export function systemPromptParts(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]) {
  return composePrompt(officialPrompt, snapshots).sections;
}

export function buildStructuredSystemPrompt(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]): string {
  return joinPrompt(systemPromptParts(officialPrompt, snapshots));
}

export function conversationSystemPrompt(conversation: StoredConversation): string {
  return buildStructuredSystemPrompt(conversation.officialSystemPrompt, conversation.cardSnapshots);
}

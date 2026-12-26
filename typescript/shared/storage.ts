import { serialized } from "./persistence/session";
import { copyConversation, id, isCategory, now, validCard } from "./persistence/records";
import { cardCategories, changedChat, type StoredCard, type StoredConversation, type ConversationCreation,
  type ChatChange, type ChatPreferences, type CardCategory, type StoredCardSnapshot, type Persistence } from "./persistence/types";

export { cardCategories, type StoredCard, type StoredConversation, type StoredCardSnapshot, type ConversationRole,
  type CardCategory, type ConversationMessage, type ConversationCreation, type ChatPreferences } from "./persistence/types";

const clearListeners = new Set<() => void>();

export function getChatPreferences(): Promise<ChatPreferences> {
  return serialized(db => db.readPreferences());
}

export function updateChatPreferences(patch: Partial<ChatPreferences>): Promise<ChatPreferences> {
  return serialized(async db => {
    const current = await db.readPreferences();
    const next = { stream: patch.stream ?? current.stream, autoTitle: patch.autoTitle ?? current.autoTitle };
    await db.savePreferences(next);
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
      cardSnapshots: snapshot, messages: [], draft: "",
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
    return changedChat(chat, change, time);
  });
}

export function updateConversationDraft(conversationId: string, draft: string): Promise<StoredConversation> {
  return updateConversation(conversationId, () => ({ kind: "draft", draft }));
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

export function onConversationsCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => { clearListeners.delete(listener); };
}

export function clearAllConversations(): Promise<number> {
  return serialized(async db => {
    const count = await db.clearChats();
    for (const listener of [...clearListeners]) listener();
    return count;
  });
}

export function deleteConversations(ids: readonly string[]): Promise<number> {
  return serialized(db => db.removeChats([...new Set(ids)]));
}

export function setConversationsArchived(ids: readonly string[], archived: boolean): Promise<number> {
  return serialized(db => db.archive([...new Set(ids)], archived));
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

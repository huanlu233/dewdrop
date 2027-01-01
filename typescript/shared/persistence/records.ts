import { cardCategories, type StoredCard, type StoredCardSnapshot, type StoredConversation,
  type ConversationMessage, type CardCategory } from "./types";

let nextId = 0;
export function id(prefix: string): string {
  nextId++;
  return prefix + "_" + Date.now().toString(36) + "_" + nextId.toString(36) + "_" +
    Math.random().toString(36).slice(2, 10);
}

export function now(): string { return new Date().toISOString(); }

export function invalidCardField(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "card";
  const card = value as Partial<StoredCard>;
  if (typeof card.id !== "string" || !card.id) return "id";
  if (!isCategory(card.category)) return "category";
  return (["name", "description", "content", "createdAt", "updatedAt"] as const)
    .find(key => typeof card[key] !== "string");
}

export function validCard(value: unknown): value is StoredCard {
  return invalidCardField(value) === undefined;
}

export function validConversation(value: unknown): value is StoredConversation {
  if (!value || typeof value !== "object") return false;
  const chat = value as Partial<StoredConversation>;
  return typeof chat.id === "string" && !!chat.id && typeof chat.title === "string" &&
    (chat.titleMode === "automatic" || chat.titleMode === "manual") && typeof chat.createdAt === "string" &&
    typeof chat.updatedAt === "string" && Array.isArray(chat.cardSnapshots) && Array.isArray(chat.messages) &&
    (chat.summaries === undefined || (Array.isArray(chat.summaries) && !chat.summaries.length)) &&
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
    typeof item.content === "string" && (item.contentFormat === undefined || item.contentFormat === "text") &&
    typeof item.sourceUpdatedAt === "string" && typeof item.order === "number";
}

function validMessage(value: unknown): value is ConversationMessage {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ConversationMessage>;
  return typeof item.id === "string" && (item.role === "user" || item.role === "assistant") &&
    typeof item.content === "string" && typeof item.createdAt === "string";
}

export function isCategory(value: unknown): value is CardCategory {
  return cardCategories.includes(value as CardCategory);
}

export function copyConversation(conversation: StoredConversation): StoredConversation {
  return { ...conversation, modelProfileId: conversation.modelProfileId ?? null,
    modelId: conversation.modelId ?? null, officialSystemPrompt: conversation.officialSystemPrompt ?? "",
    cardSnapshots: conversation.cardSnapshots.map(item => ({ ...item })),
    summaries: (conversation.summaries ?? []).map(item => ({ ...item })),
    messages: conversation.messages.map(item => ({ ...item })) };
}

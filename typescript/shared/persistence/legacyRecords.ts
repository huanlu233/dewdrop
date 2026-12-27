import { copyConversation, id, isCategory, now, validConversation } from "./records";
import type { StoredCard, StoredConversation } from "./types";

type DatabaseV1 = { version: 1; cards: StoredCard[]; conversations: StoredConversation[] };
export const welcomeKey = "dewdrop.welcome.v1";
export const key = "dewdrop.storage.v1";
export const legacyKey = "dewdrop.data.v1";
export const preferencesKey = "dewdrop.chatPreferences.v1";

export function withoutLegacyChats(name: string, raw: string): string {
  if (name !== key && name !== legacyKey &&
      !name.startsWith(key + ".corrupt.") && !name.startsWith(legacyKey + ".corrupt.")) return raw;
  let backup: { conversations?: unknown };
  try { backup = JSON.parse(raw); } catch { return raw; }
  return Array.isArray(backup?.conversations) && backup.conversations.length
    ? JSON.stringify({ ...backup, conversations: [] }) : raw;
}

export function isDatabaseEnvelope(value: unknown): value is { version: 1; cards: unknown[]; conversations: unknown[] } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DatabaseV1>;
  return candidate.version === 1 && Array.isArray(candidate.cards) && Array.isArray(candidate.conversations);
}

export function migrateLegacy(value: unknown): DatabaseV1 {
  if (!value || typeof value !== "object") throw new Error("旧存储格式无效");
  const source = value as { version?: unknown; cards?: unknown; conversations?: unknown };
  if (!Array.isArray(source.cards)) throw new Error("旧卡片仓库无效");
  if (source.version !== undefined && source.version !== 1) throw new Error("旧存储版本不兼容");
  if (source.conversations !== undefined && !Array.isArray(source.conversations)) throw new Error("旧对话列表损坏");
  const cards: StoredCard[] = source.cards.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const old = item as Record<string, unknown>;
    if (!isCategory(old.category) || typeof old.name !== "string") return [];
    if ((old.id !== undefined && (typeof old.id !== "string" || !old.id)) ||
        [old.content, old.description, old.createdAt, old.updatedAt].some(v => v !== undefined && typeof v !== "string") ||
        (old.importedAt !== undefined && (typeof old.importedAt !== "number" || !Number.isFinite(new Date(old.importedAt).getTime())))) {
      throw new Error("旧卡片记录损坏");
    }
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
  if (cards.length !== source.cards.length ||
      (Array.isArray(source.conversations) && conversations.length !== source.conversations.length)) {
    throw new Error("旧卡片或对话记录损坏");
  }
  return { version: 1, cards, conversations };
}

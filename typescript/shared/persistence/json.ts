import type { KeyValueStorage } from "../appStorage";
import { copyConversation, id, isCategory, now, validCard, validConversation } from "./records";
import { changedChat, type Persistence, type StoredCard, type StoredConversation, type ChatPreferences } from "./types";
import { parseModels, modelKeys } from "./models";

type DatabaseV1 = { version: 1; cards: StoredCard[]; conversations: StoredConversation[] };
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

export function migrateLegacy(value: unknown, strict = false): DatabaseV1 {
  if (!value || typeof value !== "object") throw new Error("旧存储格式无效");
  const source = value as { version?: unknown; cards?: unknown; conversations?: unknown };
  if (!Array.isArray(source.cards)) throw new Error("旧卡片仓库无效");
  if (strict && source.version !== undefined && source.version !== 1) throw new Error("旧存储版本不兼容");
  if (strict && source.conversations !== undefined && !Array.isArray(source.conversations)) throw new Error("旧对话列表损坏");
  const cards: StoredCard[] = source.cards.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const old = item as Record<string, unknown>;
    if (!isCategory(old.category) || typeof old.name !== "string") return [];
    if (strict && ((old.id !== undefined && (typeof old.id !== "string" || !old.id)) ||
        [old.content, old.description, old.createdAt, old.updatedAt].some(v => v !== undefined && typeof v !== "string") ||
        (old.importedAt !== undefined && (typeof old.importedAt !== "number" || !Number.isFinite(new Date(old.importedAt).getTime()))))) {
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
  if (strict && (cards.length !== source.cards.length ||
      (Array.isArray(source.conversations) && conversations.length !== source.conversations.length))) {
    throw new Error("旧卡片或对话记录损坏");
  }
  return { version: 1, cards, conversations };
}

export function jsonPersistence(storage: KeyValueStorage): Persistence {
  function emptyDatabase(): DatabaseV1 { return { version: 1, cards: [], conversations: [] }; }

  async function readPreferences(): Promise<ChatPreferences> {
    const raw = await storage.getItem(preferencesKey);
    let prefs: Partial<ChatPreferences> | null;
    try { prefs = raw ? JSON.parse(raw) : null; }
    catch { prefs = null; }
    return { stream: prefs?.stream !== false, autoTitle: prefs?.autoTitle !== false };
  }

  async function read(): Promise<DatabaseV1> {
    const raw = await storage.getItem(key);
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

    const legacy = await storage.getItem(legacyKey);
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

  async function recover(raw: string, sourceKey: string, recovered: DatabaseV1): Promise<DatabaseV1> {
    // Never overwrite a damaged database if its recovery copy could not be saved.
    await storage.setItem(sourceKey + ".corrupt." + id("backup"), raw);
    await write(recovered);
    return recovered;
  }

  async function write(db: DatabaseV1): Promise<void> {
    await storage.setItem(key, JSON.stringify(db));
  }

  return {
    listCards: async () => (await read()).cards,
    getCard: async id => (await read()).cards.find(item => item.id === id),
    async saveCard(card) {
      const db = await read();
      const index = db.cards.findIndex(item => item.id === card.id);
      if (index < 0) db.cards.push(card);
      else db.cards[index] = card;
      await write(db);
    },
    async removeCard(id) {
      const db = await read();
      const cards = db.cards.filter(item => item.id !== id);
      if (cards.length === db.cards.length) return false;
      await write({ ...db, cards });
      return true;
    },
    listChats: async () => (await read()).conversations,
    getChat: async id => (await read()).conversations.find(item => item.id === id),
    async insertChat(chat) {
      const db = await read();
      db.conversations.push(chat);
      await write(db);
    },
    async changeChat(before, change, time) {
      const db = await read();
      const index = db.conversations.findIndex(item => item.id === before.id);
      if (index < 0) throw new Error("找不到此对话");
      db.conversations[index] = changedChat(before, change, time);
      await write(db);
    },
    async removeChats(ids) {
      const db = await read();
      const selected = new Set(ids);
      const conversations = db.conversations.filter(item => !selected.has(item.id));
      const count = db.conversations.length - conversations.length;
      if (count) await write({ ...db, conversations });
      return count;
    },
    async archive(ids, archived) {
      const selected = new Set(ids);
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
    },
    async clearChats() {
      const db = await read();
      for (const name of await storage.keys()) {
        if (name === key) continue;
        const raw = await storage.getItem(name);
        if (raw === null) continue;
        const next = withoutLegacyChats(name, raw);
        if (raw !== next) await storage.setItem(name, next);
      }
      if (db.conversations.length) await write({ ...db, conversations: [] });
      return db.conversations.length;
    },
    readPreferences,
    savePreferences: prefs => storage.setItem(preferencesKey, JSON.stringify(prefs)),
    async readModels() {
      return parseModels(await storage.getItem(modelKeys.config), await storage.getItem(modelKeys.secrets),
        await storage.getItem(modelKeys.key));
    },
    async saveModels({ config, secrets, key }) {
      if (key && key !== await storage.getItem(modelKeys.key)) await storage.setItem(modelKeys.key, key);
      await storage.setItem(modelKeys.config, JSON.stringify({ ...config, secrets }));
      await storage.removeItem(modelKeys.secrets).catch(() => undefined);
    },
    hasWelcomed: async () => (await storage.getItem(welcomeKey)) === "done",
    finishWelcome: () => storage.setItem(welcomeKey, "done"),
  };
}

export const welcomeKey = "dewdrop.welcome.v1";

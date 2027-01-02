import { DewdropDatabase } from "dewdrop-storage";
import type { Branch, Version, SummaryBackup, ChatChange, ChatPreferences, ConversationMessage, ConversationSummary, DataSet, ModelData, PersistedProvider,
  PersistedSecret, Persistence, StoredCard, StoredCardSnapshot, StoredConversation } from "./types";

type Operation = [string, (string | number | boolean | null | undefined)[]];
type Status = { active: boolean; backupTime: number | null };
type Setting = { value: string };
type ChatRow = Omit<StoredConversation, "archived" | "messages" | "summaries" | "cardSnapshots"> & { archived: number };
type Child = { conversationId: string };
type Profile = Omit<PersistedProvider, "modelIds" | "context" | "maxTokens" | "upstreamContext" | "upstreamMaxTokens"> &
  { context: number | null; maxTokens: number | null; upstreamContext: number | null; upstreamMaxTokens: number | null };
type Model = { providerId: string; modelId: string; position: number };
type Credential = PersistedSecret & { providerId: string };

export function database(scope: string) {
  async function call<T>(action: string, details: object = {}): Promise<T> {
    try {
      const raw = await DewdropDatabase.run(scope, JSON.stringify({ action, ...details }));
      return JSON.parse(raw) as T;
    } catch (e) {
      const step: Record<string, string> = { readLegacy: "读取便携数据", writeLegacy: "保存便携数据",
        status: "检查目录", check: "校验数据库", backup: "保留原始副本",
        recovery: "读取迁移副本", stage: "导入临时库", publish: "切换数据库", read: "读取数据库",
        write: "提交更改", clear: "清空对话" };
      throw new Error((step[action] ?? "操作数据库") + "失败 · " + (e instanceof Error ? e.message : "请检查存储权限"));
    }
  }

  return {
    readLegacy: () => call<string | null>("readLegacy"),
    writeLegacy: (raw: string) => call<void>("writeLegacy", { raw }),
    status: () => call<Status>("status"),
    check: () => call<void>("check"),
    backup: (raw: string) => call<string>("backup", { raw }),
    recovery: () => call<string>("recovery"),
    stage: (ops: Operation[]) => call<void>("stage", { ops }),
    publish: (restore: boolean) => call<void>("publish", { restore }),
    read: <T extends unknown[][]>(ops: Operation[], staged = false) => call<T>("read", { ops, staged }),
    write: (ops: Operation[]) => call<number[]>("write", { ops }),
    clear: () => call<number>("clear"),
  };
}

export type Database = ReturnType<typeof database>;

function cardOp(c: StoredCard): Operation {
  return ["card", [c.id, c.category, c.name, c.description, c.content, c.createdAt, c.updatedAt]];
}

function messageOp(chat: string, index: number, m: ConversationMessage): Operation {
  return ["message", [chat, index, m.id, m.role, m.content, m.createdAt]];
}

function chatOps(c: StoredConversation): Operation[] {
  const ops: Operation[] = [["chat", [c.id, c.title, c.titleMode, c.createdAt, c.updatedAt, c.modelProfileId,
    c.modelId, c.officialSystemPrompt, !!c.archived]]];
  c.cardSnapshots.forEach((s, i) => ops.push(["snapshot",
    [c.id, i, s.id, s.category, s.name, s.content, s.sourceUpdatedAt, s.order, s.contentFormat ?? null]]));
  c.messages.forEach((m, i) => ops.push(messageOp(c.id, i, m)));
  if (c.draft) ops.push(["draft", [c.id, c.draft]]);
  return ops;
}

function draftOps(id: string, draft: string, time: string, branchId?: number): Operation[] {
  return [branchId ? ["branchDraft", [id, draft, branchId]] : ["draft", [id, draft]], ["touch", [time, id]]];
}

function guard(c: StoredConversation): Operation {
  return ["guard", [c.id, c.branchId ?? 1, c.revision ?? 0, c.messages.at(-1)?.id, c.modelProfileId, c.modelId]];
}

function changeOps(chat: StoredConversation, change: ChatChange, time: string): Operation[] {
  const id = chat.id;
  const activate = (branchId: number): Operation[] => [["deactivate", [id, chat.branchId ?? 1]],
    ["activate", [id, branchId]], ["touch", [time, id]]];
  switch (change.kind) {
    case "edit": return [["editMessage", [id, change.messageId, change.content, time]],
      ["backupSummaries", [id, change.turn, time]], ["invalidate", [id, change.turn]],
      ["revise", [id]], ["touch", [time, id]]];
    case "switch": return activate(change.branchId);
    case "fork": {
      const { branchId, index, turn, source } = change;
      const target = chat.messages[index].id;
      return [["fork", [id, branchId, turn, target, time]], ["inheritEdits", [id, branchId, target]],
        ["inheritSummaries", [id, branchId, turn]], ...activate(branchId),
        ...change.messages.map<Operation>((m, i) => ["node", [id, index + i, m.id, m.role, m.content, time, source]])];
    }
    case "draft": return draftOps(id, change.draft, time);
    case "binding": return [["binding", [change.modelProfileId, change.modelId, time, id]]];
    case "rename": return [["title", [change.title, "manual", time, id]]];
    case "turn": return [
      messageOp(id, chat.messages.length, change.messages[0]),
      messageOp(id, chat.messages.length + 1, change.messages[1]),
      ["title", [change.title, chat.titleMode, time, id]], ["removeDraft", [id]],
    ];
  }
}

function modelOps({ config, secrets, key }: ModelData): Operation[] {
  const ops: Operation[] = [["clearProviders", []]];
  for (const p of config.providers) {
    ops.push(["provider", [p.id, p.name, p.baseUrl, p.selectedModel, p.updatedAt,
      p.context, p.maxTokens, p.upstreamContext, p.upstreamMaxTokens]]);
    p.modelIds.forEach((model, i) => ops.push(["model", [p.id, i, model]]));
    if (Object.hasOwn(secrets, p.id)) {
      const s = secrets[p.id];
      ops.push(["credential", [p.id, s.version, s.iv, s.ciphertext]]);
    }
  }
  for (const [name, value] of [["activeProviderId", config.activeProviderId], ["cryptoKey", key]] as const) {
    ops.push(value === null ? ["removeSetting", [name]] : ["setting", [name, value]]);
  }
  return ops;
}

function preferencesOp(p: ChatPreferences): Operation {
  return ["preferences", [p.stream, p.autoTitle, p.autoCompress, p.smartCompress, p.compressionThreshold, p.compressionTurns]];
}

const welcomeOp: Operation = ["setting", ["welcome", "done"]];

export function importOps(data: DataSet): Operation[] {
  return [...data.cards.map(cardOp), ...data.conversations.flatMap(chatOps),
    ...modelOps(data.models), preferencesOp(data.preferences), ...(data.welcomed ? [welcomeOp] : [])];
}

export function sqlitePersistence(db: Database, clearSources: () => Promise<void>, staged = false): Persistence {
  const read = <T extends unknown[][]>(ops: Operation[]) => db.read<T>(ops, staged);
  const write = async (ops: Operation[]) => {
    if (staged) throw new Error("临时库只允许校验");
    return (await db.write(ops)).reduce((sum, count) => sum + count, 0);
  };

  async function chats(id: string | null) {
    const [rows, snapshots, messages, summaries] = await read<[ChatRow[],
      (Child & Omit<StoredCardSnapshot, "contentFormat"> & { position: number; contentFormat: "text" | null })[],
      (Child & ConversationMessage & { sequence: number })[],
      (Child & ConversationSummary)[]]>(
      [["chats", [id]], ["snapshots", [id]], ["messages", [id]], ["summaries", [id]]]);
    const result = new Map<string, StoredConversation>();
    for (const row of rows) result.set(row.id, { ...row, archived: !!row.archived, cardSnapshots: [], messages: [], summaries: [] });
    for (const { conversationId, position, contentFormat, ...snapshot } of snapshots) {
      const chat = result.get(conversationId);
      if (!chat || position !== chat.cardSnapshots.length) throw new Error("对话快照顺序无效");
      chat.cardSnapshots.push(contentFormat ? { ...snapshot, contentFormat } : snapshot);
    }
    for (const { conversationId, sequence, version, versions, ...message } of messages) {
      const chat = result.get(conversationId);
      if (!chat || sequence !== chat.messages.length) throw new Error("对话消息顺序无效");
      chat.messages.push(versions && versions > 1 ? { ...message, version, versions } : message);
    }
    for (const { conversationId, ...summary } of summaries) {
      const chat = result.get(conversationId);
      if (!chat || summary.firstTurn !== (chat.summaries.at(-1)?.lastTurn ?? 0) + 1) throw new Error("对话摘要范围无效");
      chat.summaries.push(summary);
    }
    return [...result.values()];
  }

  return {
    listCards: async () => (await read<[StoredCard[]]>([["cards", []]]))[0],
    getCard: async id => (await read<[StoredCard[]]>([["card", [id]]]))[0][0],
    async saveCard(card) { await write([cardOp(card)]); },
    removeCard: async id => !!await write([["removeCard", [id]]]),
    listChats: () => chats(null),
    getChat: async id => (await chats(id))[0],
    async insertChat(chat) { await write(chatOps(chat)); },
    branches: async id => (await read<[Branch[]]>([["branches", [id]]]))[0],
    versions: async (id, message) => (await read<[Version[]]>([["versions", [id, message]]]))[0],
    history: async (id, branch) => (await read<[SummaryBackup[]]>([["history", [id, branch]]]))[0],
    async changeChat(chat, change, time) { await write([guard(chat), ...changeOps(chat, change, time)]); },
    async saveDraft(id, draft, time, branchId) {
      if (!await write(draftOps(id, draft, time, branchId))) throw new Error("找不到此对话");
    },
    async appendSummary(chat, s) {
      const count = await write([guard(chat), ["summary", [chat.id, s.firstTurn, s.lastTurn, s.firstMessageId, s.lastMessageId, s.content]]]);
      if (count !== 2) throw new Error("摘要目标已变更，已保留原文");
    },
    async editSummary(chat, s, content) {
      const count = await write([guard(chat), ["editSummary", [content, chat.id, s.firstTurn, s.lastTurn, s.firstMessageId, s.lastMessageId, s.content]]]);
      if (count !== 2) throw new Error("摘要已变更，请重新打开后编辑");
    },
    removeChats: ids => write(ids.map(id => ["removeChat", [id]])),
    archive: (ids, archived) => write(ids.map(id => ["archive", [archived, id]])),
    async clearChats() {
      if (staged) throw new Error("临时库只允许校验");
      await clearSources();
      return db.clear();
    },
    async readPreferences() {
      const [[prefs]] = await read<[Record<keyof ChatPreferences, number>[]]>([["preferences", []]]);
      if (!prefs) throw new Error("缺少对话偏好");
      return { stream: !!prefs.stream, autoTitle: !!prefs.autoTitle, autoCompress: !!prefs.autoCompress,
        smartCompress: !!prefs.smartCompress, compressionThreshold: prefs.compressionThreshold,
        compressionTurns: prefs.compressionTurns };
    },
    async savePreferences(prefs) { await write([preferencesOp(prefs)]); },
    async readModels() {
      const [rows, models, credentials, [active], [key]] =
        await read<[Profile[], Model[], Credential[], Setting[], Setting[]]>([
          ["providers", []], ["models", []], ["credentials", []],
          ["setting", ["activeProviderId"]], ["setting", ["cryptoKey"]],
        ]);
      const ids = new Map<string, string[]>(rows.map(p => [p.id, []]));
      for (const m of models) {
        const list = ids.get(m.providerId);
        if (!list || list.length !== m.position) throw new Error("模型顺序无效");
        list.push(m.modelId);
      }
      const providers = rows.map(p => ({ ...p, modelIds: ids.get(p.id)!,
        context: p.context ?? undefined, maxTokens: p.maxTokens ?? undefined,
        upstreamContext: p.upstreamContext ?? undefined, upstreamMaxTokens: p.upstreamMaxTokens ?? undefined }));
      if (providers.length ? !ids.has(active?.value) : !!active) throw new Error("默认模型配置不存在");
      return { config: { version: 1, providers, activeProviderId: active?.value ?? null },
        secrets: Object.assign(Object.create(null), Object.fromEntries(credentials.map(({ providerId, ...secret }) => [providerId, secret]))),
        key: key?.value ?? null };
    },
    async saveModels(data) { await write(modelOps(data)); },
    hasWelcomed: async () => (await read<[Setting[]]>([["setting", ["welcome"]]]))[0][0]?.value === "done",
    async finishWelcome() { await write([welcomeOp]); },
  };
}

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
  version?: number;
  versions?: number;
  id: string;
  role: ConversationRole;
  content: string;
  createdAt: string;
};

export type ConversationSummary = {
  firstTurn: number;
  lastTurn: number;
  firstMessageId: string;
  lastMessageId: string;
  content: string;
};

export type StoredCardSnapshot = {
  id: string;
  category: CardCategory;
  name: string;
  content: string;
  // Older snapshots can contain the original card document instead of rendered text.
  contentFormat?: "text";
  sourceUpdatedAt: string;
  order: number;
};

export type StoredConversation = {
  branchId?: number;
  revision?: number;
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
  summaries: ConversationSummary[];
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

export const compressionDefaults = {
  autoCompress: false, smartCompress: false, compressionThreshold: 85, compressionTurns: 50,
};
export type ChatPreferences = { stream: boolean; autoTitle: boolean } & typeof compressionDefaults;

export type ModelLimits = {
  context?: number;
  maxTokens?: number;
  upstreamContext?: number;
  upstreamMaxTokens?: number;
};
export type UpstreamModel = { id: string } & Pick<ModelLimits, "upstreamContext" | "upstreamMaxTokens">;
export type ModelProvider = ModelLimits & {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelIds: readonly string[];
  selectedModel: string;
  updatedAt: number;
};
export type ModelProviderSummary = Omit<ModelProvider, "apiKey"> & { hasApiKey: boolean };

export type PersistedProvider = Omit<ModelProvider, "apiKey">;
export type PersistedSecret = { version: 1; iv: string; ciphertext: string };
export type PersistedSecrets = Record<string, PersistedSecret>;
export type ModelStore = { version: 1; providers: PersistedProvider[]; activeProviderId: string | null };

export type ModelData = { config: ModelStore; secrets: PersistedSecrets; key: string | null };
export type DataSet = {
  cards: StoredCard[];
  conversations: StoredConversation[];
  preferences: ChatPreferences;
  models: ModelData;
  welcomed: boolean;
};

export type ChatChange =
  | { kind: "switch"; branchId: number }
  | { kind: "edit"; messageId: string; content: string; turn: number }
  | { kind: "fork"; branchId: number; index: number; turn: number; source: string; messages: ConversationMessage[] }
  | { kind: "draft"; draft: string }
  | { kind: "binding"; modelProfileId: string | null; modelId: string | null }
  | { kind: "rename"; title: string }
  | { kind: "turn"; messages: [ConversationMessage, ConversationMessage]; title: string };

export type Branch = { branchId: number; forkTurn: number; turns: number; preview: string };
export type Version = Branch & { id: string; source: string; createdAt: string };
export type SummaryBackup = Pick<ConversationSummary, "firstTurn" | "lastTurn" | "content"> & { savedAt: string };

export interface Persistence {
  listCards(): Promise<StoredCard[]>;
  getCard(id: string): Promise<StoredCard | undefined>;
  saveCard(card: StoredCard): Promise<void>;
  removeCard(id: string): Promise<boolean>;
  listChats(): Promise<StoredConversation[]>;
  getChat(id: string): Promise<StoredConversation | undefined>;
  insertChat(chat: StoredConversation): Promise<void>;
  changeChat(before: StoredConversation, change: ChatChange, time: string): Promise<void>;
  branches(id: string): Promise<Branch[]>;
  versions(id: string, messageId: string): Promise<Version[]>;
  history(id: string, branchId: number): Promise<SummaryBackup[]>;
  saveDraft(id: string, draft: string, time: string, branchId?: number): Promise<void>;
  appendSummary(chat: StoredConversation, summary: ConversationSummary): Promise<void>;
  editSummary(chat: StoredConversation, before: ConversationSummary, content: string): Promise<void>;
  removeChats(ids: string[]): Promise<number>;
  archive(ids: string[], archived: boolean): Promise<number>;
  clearChats(): Promise<number>;
  readPreferences(): Promise<ChatPreferences>;
  savePreferences(prefs: ChatPreferences): Promise<void>;
  readModels(): Promise<ModelData>;
  saveModels(data: ModelData): Promise<void>;
  hasWelcomed(): Promise<boolean>;
  finishWelcome(): Promise<void>;
}

export function changedChat(chat: StoredConversation, change: Exclude<ChatChange, { kind: "switch" | "edit" | "fork" }>, updatedAt: string): StoredConversation {
  switch (change.kind) {
    case "draft": return { ...chat, draft: change.draft, updatedAt };
    case "binding": return { ...chat, modelProfileId: change.modelProfileId, modelId: change.modelId, updatedAt };
    case "rename": return { ...chat, title: change.title, titleMode: "manual", updatedAt };
    case "turn": return { ...chat, title: change.title, messages: [...chat.messages, ...change.messages], draft: "", updatedAt };
  }
}

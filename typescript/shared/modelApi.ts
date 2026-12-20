import { Storage } from "./appStorage";

const CONFIG_KEY = "dewdrop.models.config.v1";
const SECRET_KEY = "dewdrop.models.secret.v1";
const CRYPTO_KEY = "dewdrop.models.crypto-key.v1";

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

type PersistedProvider = Omit<ModelProvider, "apiKey">;
type PersistedSecret = { version: 1; iv: string; ciphertext: string };
type PersistedSecrets = Record<string, PersistedSecret>;
type ModelStore = { version: 1; providers: PersistedProvider[]; activeProviderId: string | null };
const emptyStore = (): ModelStore => ({ version: 1, providers: [], activeProviderId: null });
let store: ModelStore = emptyStore();
let secrets: PersistedSecrets = {};
let ready: Promise<void> | null = null;
let serial = Promise.resolve();

function queue<T>(task: () => Promise<T>): Promise<T> {
  const result = serial.then(task, task);
  serial = result.then(() => undefined, () => undefined);
  return result;
}

function encode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function encryptionKey() {
  if (!crypto?.subtle) throw new Error("当前运行环境不支持 API Key 加密，密钥未保存");
  const encoded = await Storage.getItem(CRYPTO_KEY);
  if (encoded) return crypto.subtle.importKey("raw", decode(encoded), "AES-GCM", false, ["encrypt", "decrypt"]);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  await Storage.setItem(CRYPTO_KEY, encode(bytes));
  return key;
}

async function encrypt(value: string): Promise<PersistedSecret> {
  const key = await encryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { version: 1, iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

async function decrypt(value: PersistedSecret | undefined) {
  if (!value) return "";
  if (value.version !== 1) throw new Error("API Key 密文版本无法识别");
  try {
    const keyData = await Storage.getItem(CRYPTO_KEY);
    if (!keyData || !crypto?.subtle) throw new Error("加密密钥不可用");
    const key = await crypto.subtle.importKey("raw", decode(keyData), "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(value.iv) },
      key, decode(value.ciphertext));
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new Error("API Key 解密失败，请检查本机设置数据");
  }
}

function parseStore(raw: string | null, legacySecrets: string | null) {
  if (raw === null) return { config: emptyStore(), secrets: {} };
  try {
    const data = JSON.parse(raw) as ModelStore & { secrets?: PersistedSecrets };
    if (data.version !== 1 || !Array.isArray(data.providers)) throw new Error();
    const valid = data.providers.every(item =>
      !!item && typeof item.id === "string" && typeof item.name === "string" &&
      !("apiKey" in item) && typeof item.baseUrl === "string" && Array.isArray(item.modelIds) &&
      item.modelIds.every(model => typeof model === "string") &&
      typeof item.selectedModel === "string" && typeof item.updatedAt === "number" &&
      [item.context, item.maxTokens, item.upstreamContext, item.upstreamMaxTokens]
        .every(value => value === undefined || validLimit(value)));
    const encrypted: PersistedSecrets = data.secrets ?? JSON.parse(legacySecrets ?? "{}");
    if (!valid || new Set(data.providers.map(item => item.id)).size !== data.providers.length ||
        !encrypted || typeof encrypted !== "object" || Array.isArray(encrypted) ||
        !Object.values(encrypted).every(item => item?.version === 1 &&
          typeof item.iv === "string" && typeof item.ciphertext === "string")) throw new Error();
    const config: ModelStore = { version: 1, providers: data.providers,
      activeProviderId: data.providers.some(item => item.id === data.activeProviderId) ?
        data.activeProviderId : data.providers[0]?.id ?? null };
    return { config, secrets: encrypted };
  } catch {
    throw new Error("模型配置数据损坏或版本不兼容，原数据已保留。");
  }
}

export async function loadModelProviders(): Promise<{ providers: ModelProviderSummary[]; activeProviderId: string | null }> {
  if (!ready) ready = (async () => {
    const [config, rawSecrets] = await Promise.all([Storage.getItem(CONFIG_KEY), Storage.getItem(SECRET_KEY)]);
    const parsed = parseStore(config, rawSecrets);
    store = parsed.config;
    secrets = parsed.secrets;
  })().catch(error => { ready = null; throw error; });
  await ready;
  const providers = store.providers.map(item => ({ ...item, hasApiKey: !!secrets[item.id] }));
  return { providers, activeProviderId: store.activeProviderId };
}

export async function getModelProvider(id: string, modelId?: string): Promise<ModelProvider | null> {
  await loadModelProviders();
  const item = store.providers.find(provider => provider.id === id);
  return item ? { ...item, selectedModel: modelId ?? item.selectedModel,
    apiKey: await decrypt(secrets[id]) } : null;
}

async function persist(next: ModelStore, nextSecrets: PersistedSecrets) {
  // Commit metadata and ciphertext together, then update the in-memory snapshot.
  await Storage.setItem(CONFIG_KEY, JSON.stringify({ ...next, secrets: nextSecrets }));
  store = next;
  secrets = nextSecrets;
  await Storage.removeItem(SECRET_KEY).catch(() => undefined);
}

type ProviderInput = Omit<ModelProvider, "updatedAt">;

function validLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validateProvider(provider: ProviderInput): PersistedProvider {
  const { context, maxTokens, upstreamContext, upstreamMaxTokens } = provider;
  if (!provider.id.trim() || !provider.name.trim()) throw new Error("请填写配置名称");
  if (!provider.selectedModel.trim()) throw new Error("请勾选上游模型或输入模型 ID");
  if ([context, maxTokens, upstreamContext, upstreamMaxTokens].some(n => n !== undefined && !validLimit(n))) {
    throw new Error("上下文和最大输出必须是正整数");
  }
  if ((context && upstreamContext && context > upstreamContext) ||
      (maxTokens && upstreamMaxTokens && maxTokens > upstreamMaxTokens)) {
    throw new Error("设置值不能超过上游返回的参数上限");
  }
  if (maxTokens && (context ?? upstreamContext) && maxTokens > (context ?? upstreamContext)!) {
    throw new Error("最大输出不能大于上下文长度");
  }
  return { id: provider.id, name: provider.name.trim(), selectedModel: provider.selectedModel.trim(),
    modelIds: [...new Set([...provider.modelIds, provider.selectedModel.trim()])],
    baseUrl: normalizeBaseUrl(provider.baseUrl), updatedAt: Date.now(),
    context, maxTokens, upstreamContext, upstreamMaxTokens };
}

export async function saveModelProviders(providers: readonly ProviderInput[], clearKey = false) {
  await loadModelProviders();
  if (!providers.length) throw new Error("请勾选上游模型或输入模型 ID");
  const validated = providers.map(validateProvider);
  return queue(async () => {
    const records = new Map(store.providers.map(item => [item.id, item]));
    const nextSecrets = { ...secrets };
    for (const [index, item] of validated.entries()) {
      const previous = records.get(item.id);
      const value = providers[index].apiKey.trim();
      if (!value && !clearKey && previous && previous.baseUrl !== item.baseUrl && secrets[item.id]) {
        throw new Error("API 地址已更改，请重新输入或清除原密钥。");
      }
      if (value) nextSecrets[item.id] = await encrypt(value);
      else if (clearKey || !previous) delete nextSecrets[item.id];
      records.set(item.id, item);
    }
    await persist({ ...store, providers: [...records.values()], activeProviderId: store.activeProviderId ?? validated[0].id }, nextSecrets);
    return validated.map(item => ({ ...item, hasApiKey: !!nextSecrets[item.id] }));
  });
}

export async function saveModelProvider(provider: ProviderInput, clearKey = false) {
  return (await saveModelProviders([provider], clearKey))[0];
}

export async function removeModelProvider(id: string) {
  await loadModelProviders();
  await queue(async () => {
    const providers = store.providers.filter(item => item.id !== id);
    const nextSecrets = { ...secrets };
    delete nextSecrets[id];
    await persist({ ...store, providers,
      activeProviderId: store.activeProviderId === id ? providers[0]?.id ?? null : store.activeProviderId }, nextSecrets);
  });
}

export async function setActiveModel(providerId: string, modelId: string) {
  await loadModelProviders();
  return queue(async () => {
    const selected = store.providers.find(item => item.id === providerId);
    if (!selected) throw new Error("找不到 API 配置");
    if (!selected.modelIds.includes(modelId)) throw new Error("找不到此模型");
    const next = { ...store, activeProviderId: providerId,
      providers: store.providers.map(item => item.id === providerId ? { ...item, selectedModel: modelId } : item) };
    await persist(next, secrets);
  });
}

export async function getActiveModelProvider() {
  const data = await loadModelProviders();
  return data.activeProviderId ? getModelProvider(data.activeProviderId) : null;
}

export function normalizeBaseUrl(value: string) {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请输入有效的 http 或 https API 地址"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("API 地址仅支持 http 或 https");
  if (url.username || url.password) throw new Error("请不要把凭据写在 API 地址中");
  if (/[?#]/.test(value)) throw new Error("API 地址不能包含查询参数或片段");
  return url.toString().replace(/\/+$/, "").replace(/\/(?:models|chat\/completions)$/, "");
}

class ServiceError extends Error {}

async function request<T>(url: string, apiKey: string, read: (response: Response) => Promise<T>,
  body?: string, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("请求已取消");
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, body ? 180_000 : 20_000);
  try {
    const response = await fetch(url, {
      method: body ? "POST" : "GET", body, credentials: "omit", redirect: "error",
      signal: controller.signal,
      headers: { ...(apiKey ? { Authorization: "Bearer " + apiKey } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}) },
    });
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? "请检查 API Key 和访问权限" :
        response.status === 404 ? "请检查 API 地址和模型名称" :
        response.status === 429 ? "请检查额度或稍后重试" : "模型服务请求失败";
      throw new ServiceError("HTTP " + response.status + " · " + hint);
    }
    const result = await read(response);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal?.aborted) throw new Error("请求已取消");
    if (controller.signal.aborted) throw new Error("请求超时，请检查地址与网络");
    if (error instanceof ServiceError) throw error;
    if (error instanceof SyntaxError) throw new Error("服务响应格式无效，请检查 API 地址");
    throw new Error("请求失败，请检查网络与 API 地址");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    controller.abort();
  }
}

function limitFrom(...candidates: unknown[]) {
  return candidates.map(value => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value)
    .find(validLimit);
}

export async function discoverModelDetails(baseUrl: string, apiKey: string, signal?: AbortSignal) {
  return request(normalizeBaseUrl(baseUrl) + "/models", apiKey, async response => {
    const body = await response.json() as { data?: unknown };
    if (!Array.isArray(body?.data)) throw new ServiceError("模型列表响应格式无效，未找到 data 数组");
    const models = new Map<string, UpstreamModel>();
    for (const item of body.data) {
      if (typeof item?.id !== "string" || !item.id.trim()) continue;
      const id = item.id.trim();
      const previous = models.get(id);
      models.set(id, { id,
        upstreamContext: limitFrom(item.context_length, item.context_window, item.max_context_length,
          item.max_model_len, item.top_provider?.context_length, item.context, previous?.upstreamContext),
        upstreamMaxTokens: limitFrom(item.max_output_tokens, item.max_completion_tokens,
          item.top_provider?.max_completion_tokens, item.max_tokens, item.maxTokens, previous?.upstreamMaxTokens),
      });
    }
    if (!models.size) throw new ServiceError("服务已响应，但没有返回可用模型");
    return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
  }, undefined, signal);
}

export async function discoverModels(baseUrl: string, apiKey: string) {
  return (await discoverModelDetails(baseUrl, apiKey)).map(model => model.id);
}

export type ChatCompletionMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatCompletionOptions = {
  reasoningEffort?: "none" | "low" | "medium" | "high";
  signal?: AbortSignal;
  stream?: boolean;
  onToken?: (token: string) => void;
};
export type ChatCompletionResult = { content: string; finishReason: string | null };

type Completion = {
  error?: unknown;
  choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown }; finish_reason?: unknown }>;
};

function readJsonCompletion(data: Completion, options: ChatCompletionOptions): ChatCompletionResult {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  if (data?.error || typeof content !== "string" || !content.trim()) {
    throw new ServiceError("模型未返回有效文本，请检查服务与模型设置");
  }
  options.onToken?.(content);
  return { content, finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null };
}

async function readStream(response: Response, options: ChatCompletionOptions): Promise<ChatCompletionResult> {
  if (!response.body) throw new ServiceError("服务端未提供流式响应内容");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let content = "";
  let finishReason: string | null = null;
  let finished = false;
  function handleLine(line: string) {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === "[DONE]") { finished = true; return; }
    const event = JSON.parse(data) as Completion;
    if (!event || event.error || !Array.isArray(event.choices)) throw new ServiceError("模型流式响应出错");
    const choice = event.choices[0];
    const token = choice?.delta?.content;
    if (typeof token === "string") {
      content += token;
      options.onToken?.(token);
    }
    if (typeof choice?.finish_reason === "string") finishReason = choice.finish_reason;
  }
  try {
    while (!finished) {
      options.signal?.throwIfAborted();
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Some compatible providers ignore stream=true and omit Content-Type.
      if (pending.trimStart().startsWith("{")) {
        if (!done) continue;
        return readJsonCompletion(JSON.parse(pending), options);
      }
      const lines = pending.split(/\r?\n/);
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        handleLine(line);
        if (finished) break;
      }
      if (done) break;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  if (!finished && !finishReason) throw new ServiceError("流式响应中途断开，请重试");
  if (!content.trim()) throw new ServiceError("模型未返回有效文本，请检查服务与模型设置");
  return { content, finishReason };
}

export async function completeChat(provider: Pick<ModelProvider, "baseUrl" | "apiKey" | "selectedModel" | "maxTokens">,
  messages: readonly ChatCompletionMessage[], options: ChatCompletionOptions = {}): Promise<ChatCompletionResult> {
  if (!provider.selectedModel.trim()) throw new Error("请先选择模型");
  const stream = options.stream !== false;
  return request(normalizeBaseUrl(provider.baseUrl) + "/chat/completions", provider.apiKey, async response => {
    if (!stream || response.headers.get("content-type")?.includes("application/json")) {
      return readJsonCompletion(await response.json(), options);
    }
    return readStream(response, options);
  }, JSON.stringify({ model: provider.selectedModel, messages, stream, max_tokens: provider.maxTokens,
    reasoning_effort: options.reasoningEffort }), options.signal);
}

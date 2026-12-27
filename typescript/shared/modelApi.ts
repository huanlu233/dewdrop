import { serialized } from "./persistence/session";
import { decrypt, encrypt } from "./persistence/models";
import { normalizeBaseUrl, validateLimits, validLimit } from "./settings/modelValidation";
export { normalizeBaseUrl } from "./settings/modelValidation";
import type { ModelProvider, ModelProviderSummary, PersistedProvider, UpstreamModel } from "./persistence/types";
export type { ModelProvider, ModelProviderSummary, ModelLimits, UpstreamModel } from "./persistence/types";

export function loadModelProviders(): Promise<{ providers: ModelProviderSummary[]; activeProviderId: string | null }> {
  return serialized(async db => {
    const { config, secrets } = await db.readModels();
    return { providers: config.providers.map(item => ({ ...item, hasApiKey: Object.hasOwn(secrets, item.id) })),
      activeProviderId: config.activeProviderId };
  });
}

async function readProvider(id?: string, modelId?: string): Promise<ModelProvider | null> {
  return serialized(async db => {
    const { config, secrets, key } = await db.readModels();
    const item = config.providers.find(provider => provider.id === (id ?? config.activeProviderId));
    // A legacy profile can list several models but its limits describe the selected one only.
    const limits = item && modelId && modelId !== item.selectedModel
      ? { context: undefined, upstreamContext: undefined, maxTokens: undefined, upstreamMaxTokens: undefined } : {};
    return item ? { ...item, ...limits, selectedModel: modelId ?? item.selectedModel,
      apiKey: await decrypt(Object.hasOwn(secrets, item.id) ? secrets[item.id] : undefined, key) } : null;
  });
}

export const getModelProvider = (id: string, modelId?: string) => readProvider(id, modelId);
export const getActiveModelProvider = () => readProvider();

type ProviderInput = Omit<ModelProvider, "updatedAt">;

function validateProvider(provider: ProviderInput): PersistedProvider {
  const { context, maxTokens, upstreamContext, upstreamMaxTokens } = provider;
  if (!provider.id.trim() || !provider.name.trim()) throw new Error("请填写配置名称");
  if (!provider.selectedModel.trim()) throw new Error("请勾选上游模型或输入模型 ID");
  validateLimits(provider);
  return { id: provider.id, name: provider.name.trim(), selectedModel: provider.selectedModel.trim(),
    modelIds: [...new Set([...provider.modelIds.filter(id => id.trim()), provider.selectedModel.trim()])],
    baseUrl: normalizeBaseUrl(provider.baseUrl), updatedAt: Date.now(),
    context, maxTokens, upstreamContext, upstreamMaxTokens };
}

export async function saveModelProviders(providers: readonly ProviderInput[], clearKey = false) {
  if (!providers.length) throw new Error("请勾选上游模型或输入模型 ID");
  const validated = providers.map(validateProvider);
  const keys = providers.map(p => p.apiKey.trim());
  return serialized(async db => {
    const data = await db.readModels();
    const { config: store, secrets: nextSecrets } = data;
    const records = new Map(store.providers.map(item => [item.id, item]));
    if (new Set(validated.map(item => item.id)).size !== validated.length) throw new Error("模型配置 ID 重复");
    for (const [index, item] of validated.entries()) {
      const previous = records.get(item.id);
      const value = keys[index];
      if (!value && !clearKey && previous && previous.baseUrl !== item.baseUrl && Object.hasOwn(nextSecrets, item.id)) {
        throw new Error("API 地址已更改，请重新输入或清除原密钥。");
      }
      if (value) nextSecrets[item.id] = await encrypt(value, data);
      else if (clearKey || !previous) delete nextSecrets[item.id];
      records.set(item.id, item);
    }
    await db.saveModels({ config: { ...store, providers: [...records.values()],
      activeProviderId: store.activeProviderId ?? validated[0].id }, secrets: nextSecrets, key: data.key });
    return validated.map(item => ({ ...item, hasApiKey: Object.hasOwn(nextSecrets, item.id) }));
  });
}

export async function saveModelProvider(provider: ProviderInput, clearKey = false) {
  return (await saveModelProviders([provider], clearKey))[0];
}

export async function removeModelProvider(id: string) {
  await serialized(async db => {
    const data = await db.readModels();
    const { config: store, secrets: nextSecrets } = data;
    const providers = store.providers.filter(item => item.id !== id);
    delete nextSecrets[id];
    await db.saveModels({ config: { ...store, providers,
      activeProviderId: store.activeProviderId === id ? providers[0]?.id ?? null : store.activeProviderId }, secrets: nextSecrets, key: data.key });
  });
}

export async function setActiveModel(providerId: string, modelId: string) {
  return serialized(async db => {
    const data = await db.readModels();
    const { config: store } = data;
    const selected = store.providers.find(item => item.id === providerId);
    if (!selected) throw new Error("找不到 API 配置");
    if (!selected.modelIds.includes(modelId)) throw new Error("找不到此模型");
    const next = { ...store, activeProviderId: providerId,
      providers: store.providers.map(item => item.id === providerId ? { ...item, selectedModel: modelId } : item) };
    await db.saveModels({ ...data, config: next });
  });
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
  disableThinking?: boolean;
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
    thinking: options.disableThinking ? { type: "disabled" } : undefined,
    reasoning_effort: options.reasoningEffort }), options.signal);
}

import { signal } from "nsh";
import { discoverModelDetails, getModelProvider, loadModelProviders, normalizeBaseUrl,
  removeModelProvider, saveModelProviders, setActiveModel, type ModelProviderSummary,
  type UpstreamModel } from "../modelApi";

type Draft = UpstreamModel & { context: string; maxTokens: string };
const draftOf = (model: UpstreamModel): Draft => ({ ...model, context: String(model.upstreamContext ?? ""),
  maxTokens: String(model.upstreamMaxTokens ?? "") });
const numberOf = (value: string) => value.trim() ? (/^\d+$/.test(value.trim()) ? Number(value) : NaN) : undefined;

export function modelSettings() {
  const providers = signal<ModelProviderSummary[]>([]);
  const activeId = signal<string | null>(null);
  const editing = signal<ModelProviderSummary | null>(null);
  const open = signal(false);
  const confirming = signal("");
  const name = signal("");
  const baseUrl = signal("");
  const apiKey = signal("");
  const revealed = signal(false);
  const clearKey = signal(false);
  const upstream = signal<UpstreamModel[]>([]);
  const query = signal("");
  const limit = signal(24);
  const drafts = signal<Draft[]>([]);
  const manual = signal(draftOf({ id: "" }));
  const index = signal(0);
  const current = () => drafts()[index()] ?? manual();
  const notice = signal("");
  const error = signal("");
  const busy = signal("");
  let fetchController: AbortController | undefined;

  function reset() {
    error.set("");
    notice.set("");
    confirming.set("");
  }

  async function run(action: string, task: () => Promise<void>) {
    if (busy()) return;
    reset();
    busy.set(action);
    try { await task(); }
    catch (reason) {
      if (!fetchController?.signal.aborted) error.set(reason instanceof Error ? reason.message : "操作失败，请重试。");
    } finally { busy.set(""); fetchController = undefined; }
  }

  async function refresh() {
    const data = await loadModelProviders();
    providers.set(data.providers);
    activeId.set(data.activeProviderId);
  }

  function search(value: string) {
    query.set(value);
    limit.set(24);
  }
  const matches = () => upstream().filter(model => model.id.toLowerCase().includes(query().trim().toLowerCase()));

  function edit(item?: ModelProviderSummary) {
    reset();
    editing.set(item ?? null);
    name.set(item?.name ?? "");
    baseUrl.set(item?.baseUrl ?? "");
    apiKey.set("");
    revealed.set(false);
    clearKey.set(false);
    upstream.set([]);
    search("");
    manual.set(draftOf({ id: "" }));
    index.set(0);
    drafts.set(item ? [{ id: item.selectedModel, context: String(item.context ?? ""),
      maxTokens: String(item.maxTokens ?? ""), upstreamContext: item.upstreamContext,
      upstreamMaxTokens: item.upstreamMaxTokens }] : []);
    open.set(true);
  }

  function close() {
    fetchController?.abort();
    open.set(false);
    apiKey.set("");
    reset();
  }

  function changeAddress(value: string) {
    reset();
    baseUrl.set(value);
    upstream.set([]);
    drafts.set([]);
    manual.set(draftOf({ id: "" }));
    index.set(0);
    apiKey.set("");
    revealed.set(false);
  }

  function changeBaseUrl(value: string) {
    reset();
    baseUrl.set(value);
  }

  async function credential(address: string) {
    const selected = editing();
    if (apiKey().trim() || clearKey() || !selected?.hasApiKey) return apiKey().trim();
    if (address !== selected.baseUrl) throw new Error("API 地址已更改，请重新输入或清除原密钥。");
    const provider = await getModelProvider(selected.id);
    if (provider?.baseUrl !== address) throw new Error("配置已更改，请重新打开设置。");
    return provider.apiKey;
  }

  function discover(checkOnly = false) {
    return run(checkOnly ? "正在测试连接…" : "正在拉取模型…", async () => {
      const controller = new AbortController();
      fetchController = controller;
      const address = normalizeBaseUrl(baseUrl());
      const models = await discoverModelDetails(address, await credential(address), controller.signal);
      if (controller.signal.aborted) return;
      if (checkOnly) { notice.set("连接成功，模型服务已返回可用模型。"); return; }
      search("");
      upstream.set(models);
      drafts.set(drafts().map(draft => {
        const model = models.find(item => item.id === draft.id);
        if (!model) return draft;
        return { ...draft, ...model, context: draft.context || String(model.upstreamContext ?? ""),
          maxTokens: draft.maxTokens || String(model.upstreamMaxTokens ?? "") };
      }));
      notice.set("成功读取 " + models.length + " 个模型。");
    });
  }

  function toggle(model: UpstreamModel) {
    reset();
    const existing = drafts().findIndex(item => item.id === model.id);
    if (existing >= 0) {
      const remaining = drafts().filter(item => item.id !== model.id);
      drafts.set(remaining);
      index.set(Math.max(0, Math.min(index(), remaining.length - 1)));
    } else {
      const next = [...drafts(), draftOf(model)];
      drafts.set(next);
      index.set(next.length - 1);
    }
  }

  function change(field: "id" | "context" | "maxTokens", value: string) {
    reset();
    const draft = { ...current(), [field]: value };
    if (field === "id") {
      const m = upstream().find(item => item.id === value);
      draft.upstreamContext = m?.upstreamContext;
      draft.upstreamMaxTokens = m?.upstreamMaxTokens;
      draft.context = String(m?.upstreamContext ?? "");
      draft.maxTokens = String(m?.upstreamMaxTokens ?? "");
    }
    if (!drafts().length) manual.set(draft);
    else drafts.set(drafts().map((item, i) => i === index() ? draft : item));
  }

  function save() {
    return run("正在保存…", async () => {
      const selected = editing();
      const models = drafts().length ? drafts() : [manual()];
      if (new Set(models.map(item => item.id.trim())).size < models.length) throw new Error("模型 ID 不能重复");
      if (!name().trim()) throw new Error("请填写配置名称");
      const address = normalizeBaseUrl(baseUrl());
      const key = models.length > 1 ? await credential(address) : apiKey();
      const original = models.findIndex(item => item.id === selected?.selectedModel);
      await saveModelProviders(models.map((model, i) => {
        const update = selected && i === Math.max(original, 0);
        const id = model.id.trim();
        return { id: update ? selected.id : crypto.randomUUID(),
          name: models.length === 1 || update ? name() : name().trim() + " · " + id,
          baseUrl: address, apiKey: key, selectedModel: id, modelIds: [id],
          upstreamContext: model.upstreamContext, upstreamMaxTokens: model.upstreamMaxTokens,
          context: numberOf(model.context), maxTokens: numberOf(model.maxTokens) };
      }), clearKey());
      await refresh();
      close();
      notice.set("模型配置已保存。");
    });
  }

  function remove(id: string) {
    if (confirming() !== id) { reset(); confirming.set(id); return; }
    return run("正在删除…", async () => {
      await removeModelProvider(id);
      await refresh();
      notice.set("模型配置已删除。");
    });
  }

  function activate(item: ModelProviderSummary) {
    return run("正在切换…", async () => {
      await setActiveModel(item.id, item.selectedModel);
      await refresh();
      notice.set("已设为默认模型。");
    });
  }

  void run("正在读取配置…", refresh);
  return { providers, activeId, editing, open, confirming, name, baseUrl, apiKey, revealed, clearKey,
    upstream, query, limit, drafts, index, current, notice, error, busy, reset, search, matches,
    edit, close, changeAddress, changeBaseUrl, discover, toggle, change, save, remove, activate };
}
export type ModelUI = ReturnType<typeof modelSettings>;

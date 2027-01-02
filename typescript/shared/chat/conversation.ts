import { cleanup, computed, signal, type ListRef } from "nsh";
import { replacement } from "./generation";
import { samePath, type Redo } from "./branches";
import type { MessagePage } from "./messageActions";
import { completeChat, getModelProvider, type ModelProvider } from "../modelApi";
import { assessContext, effectiveContext, overflow, unknownWindow, type CompressionPlan } from "./compression";
import { cancelCompression, compressionState, startCompression } from "./compressionTask";
import { modelChoices } from "./modelChoice";
import { completeConversationTurn, completeRedo, editMessage, switchBranch, saveTypingDraft, getChatPreferences,
  updateChatPreferences, updateConversationModel, renameConversation, onConversationsCleared,
  onSummariesChanged, getConversation, editConversationSummary, CommittedReadError,
  type ChatPreferences, type StoredConversation, type ConversationSummary } from "../storage";

const generating = new Set<string>();

function firstTitle(question: string, answer: string) {
  const part = (s: string) => Array.from(s.trim().split(/[。！？!?\n]/)[0].trim() || s.trim()).slice(0, 10).join("");
  return part(question) + " · " + part(answer);
}

export function conversationUI(initial: StoredConversation) {
  const chat = signal(initial);
  const draft = signal(initial.draft);
  const error = signal("");
  const notice = signal("");
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const partial = signal("");
  const sending = signal(false);
  const replacing = signal(false);
  const inPlace = signal<Pick<ReturnType<typeof replacement>, "prefix" | "text"> | undefined>(undefined);
  const committing = signal(false);
  const action = signal<{ id: string; page: MessagePage } | undefined>(undefined);
  const retry = signal<Redo | undefined>(undefined);
  const anchors = new Map<number, { id: string; index: number; offset: number }>();
  let list: ListRef | undefined;
  async function remember() {
    const current = chat();
    const anchor = await list?.measureScrollPosition().catch(() => null);
    const id = anchor && current.messages[anchor.index]?.id;
    if (anchor && id) anchors.set(current.branchId ?? 1, { id, index: anchor.index, offset: anchor.offset });
  }
  function restore(messageId?: string) {
    const current = chat();
    const anchor = messageId ? { id: messageId, index: current.messages.length, offset: 0 } : anchors.get(current.branchId ?? 1);
    const index = current.messages.findIndex(m => m.id === anchor?.id);
    setTimeout(() => {
      if (closed || cleared() || !samePath(current, chat())) return;
      if (anchor && current.messages.length) list?.scrollToIndex({
        index: index >= 0 ? index : Math.max(0, Math.min(anchor.index, current.messages.length) - 1),
        viewOffset: index >= 0 ? -anchor.offset : 0, animated: false });
      else list?.scrollToEnd({ animated: false });
    }, 0);
  }
  const stream = signal(true);
  const preferences = signal<ChatPreferences | undefined>(undefined);
  const preview = computed(() => {
    try { return { context: effectiveContext(chat()) }; }
    catch (e) { return { error: e instanceof Error ? e.message : "无法读取上下文" }; }
  });
  const context = () => preview().context;
  const contextError = () => preview().error;
  const cleared = signal(false);
  const models = modelChoices();
  const changing = signal(false);
  const budgetHint = signal("");
  const compression = () => compressionState(initial.id);
  const renaming = signal(false);
  const thinkingLevel = signal<"off" | "low" | "medium" | "high">("high");
  let controller: AbortController | undefined;
  let closed = false;
  let revision = 0;
  function notify(message: string) {
    if (closed || cleared()) return;
    clearTimeout(noticeTimer);
    notice.set(message);
    noticeTimer = setTimeout(() => notice.set(""), 2000);
  }
  function fail(e: unknown) {
    if (closed || cleared()) return;
    error.set(e instanceof Error ? e.message : "请求失败，已保留草稿");
  }
  async function refresh() {
    if (cleared()) return;
    changing.set(true);
    try {
      const [prefs] = await Promise.all([getChatPreferences(), models.refresh(chat())]);
      stream.set(prefs.stream);
      preferences.set(prefs);
      budgetHint.set(prefs.autoCompress && models.choice() && !models.choice()?.context ? unknownWindow : "");
    }
    catch (e) { fail(e); } finally { changing.set(false); }
  }
  void refresh();

  cleanup(onSummariesChanged((id, summaries, branchId) => {
    if (id !== initial.id || (chat().branchId ?? 1) !== branchId || closed || cleared()) return;
    chat.set({ ...chat(), summaries });
    budgetHint.set("");
  }));

  async function manualCompression(preview: CompressionPlan, count: number) {
    const choice = models.choice();
    if (!choice || changing() || sending() || cleared() || compression()?.controller) throw new Error("请稍后重试");
    changing.set(true);
    try {
      const [saved, provider, prefs] = await Promise.all([getConversation(initial.id),
        getModelProvider(choice.profile, choice.model), getChatPreferences()]);
      if (closed || cleared() || !saved || !provider || !samePath(chat(), saved)) throw new Error("对话或模型已变更");
      const plan = assessContext(effectiveContext(saved), provider, prefs, count).plan;
      if (!plan || plan.input !== preview.input || plan.maxTokens !== preview.maxTokens ||
          plan.target.firstMessageId !== preview.target.firstMessageId || plan.target.lastMessageId !== preview.target.lastMessageId ||
          chat().modelId !== saved.modelId || chat().modelProfileId !== saved.modelProfileId) {
        throw new Error("上下文已变更，请重新确认压缩范围");
      }
      const current = saved.modelProfileId === choice.profile && saved.modelId === choice.model
        ? saved : await updateConversationModel(initial.id, choice.profile, choice.model);
      if (closed || cleared()) return;
      chat.set(current);
      if (!startCompression(current, provider, plan, undefined, true)) throw new Error("正在压缩，请稍后重试");
      budgetHint.set("");
      error.set("");
    } finally { changing.set(false); }
  }

  async function editSummary(before: ConversationSummary, content: string) {
    if (changing() || sending() || cleared() || compression()?.controller) throw new Error("请稍后重试");
    changing.set(true);
    try {
      await editConversationSummary(initial.id, before, content, chat());
      notify("已保存摘要");
    } finally { changing.set(false); }
  }

  function checkContext(current: StoredConversation, provider: ModelProvider, prefs: ChatPreferences, text?: string) {
    const context = effectiveContext(current, text);
    const { fits, warning, plan } = assessContext(context, provider, prefs);
    const started = plan ? startCompression(current, provider, plan, text) : false;
    budgetHint.set(warning ?? "");
    if (!fits && text !== undefined) {
      throw new Error(compression()?.controller ? "剩余空间不足，请在压缩完成后重发，草稿已保留" : warning ?? overflow);
    }
    return { messages: context.messages, started };
  }

  async function toggleStream() {
    if (sending() || changing() || cleared()) return;
    changing.set(true);
    try {
      const prefs = await updateChatPreferences({ stream: !stream() });
      stream.set(prefs.stream);
      error.set("");
    } catch (e) { fail(e); } finally { changing.set(false); }
  }

  function changeDraft(text: string) {
    if (sending() || cleared() || action()) return;
    draft.set(text);
    const ticket = ++revision;
    error.set("");
    void saveTypingDraft(initial.id, text, chat().branchId ?? 1).catch(e => {
      if (ticket === revision) fail(e);
    });
  }
  async function choose(value: string) {
    if (sending() || changing() || cleared()) return;
    const option = models.items().find(o => o.value === value);
    if (!option || models.selected() === value) return;
    changing.set(true);
    try {
      const next = await updateConversationModel(initial.id, option.profile, option.model);
      if (closed || cleared()) return;
      chat.set(next);
      models.selected.set(value);
      notify("已切换模型为 " + option.model);
      error.set("");
      const [provider, prefs] = await Promise.all([getModelProvider(option.profile, option.model), getChatPreferences()]);
      if (provider && !closed && !cleared()) checkContext(next, provider, prefs);
    } catch (e) { fail(e); } finally { changing.set(false); }
  }
  async function rename(title: string) {
    if (renaming() || cleared()) return false;
    renaming.set(true);
    error.set("");
    try {
      const next = await renameConversation(initial.id, title);
      if (closed || cleared()) return false;
      chat.set(next);
      notify("已更新标题");
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally { renaming.set(false); }
  }
  function stop() { if (!committing()) controller?.abort(); }
  function openAction(id: string, page: MessagePage = "消息操作") {
    if (closed || cleared() || changing() || action() || (sending() && page !== "消息操作")) return;
    error.set("");
    action.set({ id, page });
  }
  function resetAction() { action.set(undefined); retry.set(undefined); }
  function requireReopen(e: CommittedReadError) {
    resetAction();
    cleared.set(true);
    error.set(e.message);
  }
  async function changeHistory(source: StoredConversation, change: { branch: number; message?: string } | { id: string; content: string }) {
    if (sending() || changing() || cleared() || !samePath(chat(), source)) throw new Error("对话已变更，请重新打开");
    if ("branch" in change && (source.branchId ?? 1) === change.branch) { action.set(undefined); return; }
    changing.set(true);
    try {
      if ("branch" in change) {
        await remember();
        await saveTypingDraft(source.id, draft(), source.branchId);
      }
      if (closed || cleared()) return;
      const next = "branch" in change ? await switchBranch(source, change.branch) : await editMessage(source, change.id, change.content);
      if (closed || cleared()) return;
      chat.set(next);
      if ("branch" in change) { revision++; draft.set(next.draft); restore(change.message); }
      else notify("已保存修改");
      resetAction();
      error.set("");
      const prefs = preferences();
      const ctx = context();
      budgetHint.set(ctx && prefs && !assessContext(ctx, models.choice() ?? {}, { ...prefs, autoCompress: false }).fits
        ? "上下文空间不足，请手动压缩或切换模型" : "");
    } catch (e) {
      if (e instanceof CommittedReadError) requireReopen(e);
      else throw e;
    } finally { changing.set(false); }
  }
  cleanup(onConversationsCleared(() => {
    cleared.set(true);
    resetAction();
    inPlace.set(undefined);
    anchors.clear();
    notice.set("");
    stop();
    revision++;
    draft.set("");
    partial.set("");
    error.set("");
    budgetHint.set("");
    chat.set({ ...chat(), title: "对话已清空", draft: "", messages: [], summaries: [], cardSnapshots: [], officialSystemPrompt: "" });
  }));
  cleanup(() => { closed = true; clearTimeout(noticeTimer); controller?.abort(); resetAction(); });

  async function generate(request?: Redo, source = chat()) {
    if (closed || generating.has(initial.id) || sending() || changing() || cleared() || (!request && (action() || !draft().trim()))) return;
    const panel = action();
    const model = models.choice();
    if (!model) { error.set("请先配置并选择模型"); return; }
    const text = draft();
    generating.add(initial.id);
    replacing.set(!!request);
    sending.set(true);
    partial.set("");
    error.set("");
    controller = new AbortController();
    const signal = controller.signal;
    let committed = false;
    try {
      if (!request || text !== source.draft) await saveTypingDraft(initial.id, text, source.branchId ?? 1);
      const saved = await getConversation(initial.id);
      if (!saved || !samePath(source, saved) || saved.modelId !== chat().modelId || saved.modelProfileId !== chat().modelProfileId ||
          closed || signal.aborted) throw new Error("对话已变更或请求已取消");
      const current = saved.modelProfileId === model.profile && saved.modelId === model.model
        ? saved : await updateConversationModel(initial.id, model.profile, model.model, saved);
      if (closed || signal.aborted) throw new Error("请求已取消");
      chat.set(current);
      const [provider, prefs] = await Promise.all([getModelProvider(model.profile, model.model), getChatPreferences()]);
      if (!provider) throw new Error("模型配置已删除，请重新选择");
      if (closed || signal.aborted) throw new Error("请求已取消");
      const redo = request && replacement(current, request, provider, prefs);
      const { messages, started } = redo ? { messages: redo.messages, started: false } : checkContext(current, provider, prefs, text);
      if (redo) {
        await remember();
        if (signal.aborted || closed) throw new Error("请求已取消");
        inPlace.set({ prefix: redo.prefix, text: redo.text });
        budgetHint.set(!provider.context && !provider.upstreamContext && prefs.autoCompress ? unknownWindow : "");
        action.set(undefined);
      }
      const effort = thinkingLevel();
      const result = await completeChat(provider, messages, {
        signal, stream: stream(), reasoningEffort: effort === "off" ? "none" : effort,
        onToken: token => { if (!signal.aborted && controller?.signal === signal && !closed) partial.set(partial() + token); },
      });
      if (closed || signal.aborted) throw new Error("请求已取消");
      if (result.finishReason && result.finishReason !== "stop") throw new Error("模型回复未完整结束，草稿已保留");
      const latest = await getModelProvider(model.profile, model.model);
      if (!latest || latest.updatedAt !== provider.updatedAt || latest.baseUrl !== provider.baseUrl) throw new Error("模型配置已变更，请重试");
      if (closed || signal.aborted) throw new Error("请求已取消");
      committing.set(true);
      const next = request ? await completeRedo(current, request, result.content, signal) :
        await completeConversationTurn(initial.id, text, result.content,
          current.messages.some(message => message.role === "user") ? undefined : firstTitle(text, result.content), current, signal);
      committed = true;
      if (closed || cleared()) return;
      resetAction();
      chat.set(next);
      draft.set(next.draft);
      if (prefs.autoCompress && !started && !compression()?.controller) {
        const latestPrefs = await getChatPreferences();
        if (!closed && !cleared() && samePath(next, chat())) checkContext(next, provider, latestPrefs);
      }
    } catch (e) {
      if (e instanceof CommittedReadError) { requireReopen(e); return; }
      if (!committed && request && !closed && !cleared()) {
        retry.set(request);
        if (inPlace()) restore();
      }
      fail(e);
    } finally {
      generating.delete(initial.id);
      controller = undefined; committing.set(false); sending.set(false); replacing.set(false); inPlace.set(undefined); partial.set("");
      // Reopen only after the original transcript is back and the editor can restore the retry.
      if (!committed && request && panel && !action() && !closed && !cleared() && !signal.aborted) action.set(panel);
    }
  }
  const send = () => generate();
  return { chat, draft, changeDraft, error, notice, notify, sending, partial, models, stream, toggleStream, cleared,
    action, retry, openAction, generate, changeHistory, replacing, committing, inPlace, setList: (node: ListRef) => { list = node; },
    changing, choose, renaming, rename, thinkingLevel, setThinkingLevel: (level: "off" | "low" | "medium" | "high") => thinkingLevel.set(level),
    compression, budgetHint, context, contextError, preferences, manualCompression, editSummary,
    cancelCompression: () => cancelCompression(initial.id), send, stop, refresh };
}
export type ConversationUI = ReturnType<typeof conversationUI>;

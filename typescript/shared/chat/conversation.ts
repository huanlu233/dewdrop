import { cleanup, computed, signal } from "nsh";
import { completeChat, getModelProvider, type ModelProvider } from "../modelApi";
import { assessContext, effectiveContext, overflow, unknownWindow, type CompressionPlan } from "./compression";
import { cancelCompression, compressionState, startCompression } from "./compressionTask";
import { modelChoices } from "./modelChoice";
import { completeConversationTurn, updateConversationDraft, saveTypingDraft, getChatPreferences,
  updateChatPreferences, updateConversationModel, renameConversation, onConversationsCleared,
  onSummariesChanged, getConversation, editConversationSummary,
  type ChatPreferences, type StoredConversation, type ConversationSummary } from "../storage";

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

  cleanup(onSummariesChanged((id, summaries) => {
    if (id !== initial.id || closed || cleared()) return;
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
      if (closed || cleared() || !saved || !provider) throw new Error("对话或模型已变更");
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
      await editConversationSummary(initial.id, before, content);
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
    if (sending() || cleared()) return;
    draft.set(text);
    const ticket = ++revision;
    error.set("");
    void saveTypingDraft(initial.id, text).catch(e => {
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
  function stop() { controller?.abort(); }
  cleanup(onConversationsCleared(() => {
    cleared.set(true);
    notice.set("");
    stop();
    revision++;
    draft.set("");
    partial.set("");
    error.set("");
    budgetHint.set("");
    chat.set({ ...chat(), title: "对话已清空", draft: "", messages: [], summaries: [], cardSnapshots: [], officialSystemPrompt: "" });
  }));
  cleanup(() => { closed = true; clearTimeout(noticeTimer); stop(); });

  async function send() {
    if (sending() || changing() || cleared() || !draft().trim()) return;
    const model = models.choice();
    if (!model) { error.set("请先配置并选择模型"); return; }
    const text = draft();
    sending.set(true);
    partial.set("");
    error.set("");
    controller = new AbortController();
    const signal = controller.signal;
    try {
      const saved = await updateConversationDraft(initial.id, text);
      const current = saved.modelProfileId === model.profile && saved.modelId === model.model
        ? saved : await updateConversationModel(initial.id, model.profile, model.model);
      const [provider, prefs] = await Promise.all([getModelProvider(model.profile, model.model), getChatPreferences()]);
      if (!provider) throw new Error("模型配置已删除，请重新选择");
      if (closed || signal.aborted) throw new Error("请求已取消");
      const { messages, started } = checkContext(current, provider, prefs, text);
      const effort = thinkingLevel();
      const result = await completeChat(provider, messages, {
        signal, stream: stream(), reasoningEffort: effort === "off" ? "none" : effort,
        onToken: token => { if (!signal.aborted) partial.set(partial() + token); },
      });
      if (closed || signal.aborted) throw new Error("请求已取消");
      if (result.finishReason && result.finishReason !== "stop") throw new Error("模型回复未完整结束，草稿已保留");
      const next = await completeConversationTurn(initial.id, text, result.content,
        current.messages.some(message => message.role === "user") ? undefined : firstTitle(text, result.content));
      if (closed || cleared()) return;
      chat.set(next);
      draft.set("");
      if (prefs.autoCompress && !started && !compression()?.controller) {
        checkContext(next, provider, await getChatPreferences());
      }
    } catch (e) { fail(e); }
    finally { controller = undefined; sending.set(false); partial.set(""); }
  }
  return { chat, draft, changeDraft, error, notice, notify, sending, partial, models, stream, toggleStream, cleared,
    changing, choose, renaming, rename, thinkingLevel, setThinkingLevel: (level: "off" | "low" | "medium" | "high") => thinkingLevel.set(level),
    compression, budgetHint, context, contextError, preferences, manualCompression, editSummary,
    cancelCompression: () => cancelCompression(initial.id), send, stop, refresh };
}
export type ConversationUI = ReturnType<typeof conversationUI>;

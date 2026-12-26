import { cleanup, signal } from "nsh";
import { completeChat, getModelProvider, type ChatCompletionMessage } from "../modelApi";
import { modelChoices } from "./modelChoice";
import { completeConversationTurn, conversationSystemPrompt, updateConversationDraft, getChatPreferences,
  updateChatPreferences, updateConversationModel, renameConversation, onConversationsCleared,
  type StoredConversation } from "../storage";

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
  const cleared = signal(false);
  const models = modelChoices();
  const changing = signal(false);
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
    }
    catch (e) { fail(e); } finally { changing.set(false); }
  }
  void refresh();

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
    void updateConversationDraft(initial.id, text).catch(e => {
      if (ticket === revision) fail(e);
    });
  }
  async function choose(value: string) {
    if (sending() || changing() || cleared()) return;
    const option = models.items().find(o => o.value === value);
    if (!option) return;
    changing.set(true);
    try {
      const next = await updateConversationModel(initial.id, option.profile, option.model);
      if (closed || cleared()) return;
      chat.set(next);
      models.selected.set(value);
      notify("已切换模型为 " + option.model);
      error.set("");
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
    chat.set({ ...chat(), title: "对话已清空", draft: "", messages: [], cardSnapshots: [], officialSystemPrompt: "" });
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
      const provider = await getModelProvider(model.profile, model.model);
      if (!provider) throw new Error("模型配置已删除，请重新选择");
      const messages: ChatCompletionMessage[] = [
        { role: "system", content: conversationSystemPrompt(current) },
        ...current.messages.map(({ role, content }) => ({ role, content })),
        { role: "user", content: text },
      ];
      if (closed || signal.aborted) throw new Error("请求已取消");
      const effort = thinkingLevel();
      const result = await completeChat(provider, messages, {
        signal, stream: stream(), reasoningEffort: effort === "off" ? "none" : effort,
        onToken: token => { if (!signal.aborted) partial.set(partial() + token); },
      });
      if (closed || signal.aborted) throw new Error("请求已取消");
      const next = await completeConversationTurn(initial.id, text, result.content,
        current.messages.length ? undefined : firstTitle(text, result.content));
      if (closed || cleared()) return;
      chat.set(next);
      draft.set("");
    } catch (e) { fail(e); }
    finally { controller = undefined; sending.set(false); partial.set(""); }
  }
  return { chat, draft, changeDraft, error, notice, notify, sending, partial, models, stream, toggleStream, cleared,
    changing, choose, renaming, rename, thinkingLevel, setThinkingLevel: (level: "off" | "low" | "medium" | "high") => thinkingLevel.set(level),
    send, stop, refresh };
}
export type ConversationUI = ReturnType<typeof conversationUI>;

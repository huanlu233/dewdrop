import { signal } from "nsh";
import { completeChat, type ModelProvider } from "../modelApi";
import { onCompressionInvalidated, saveConversationSummary, type StoredConversation } from "../storage";
import { effectiveContext, quotesLaterText, type CompressionPlan } from "./compression";

type TaskState = { lastMessage: string; status: string; controller?: AbortController };
const states = signal(new Map<string, TaskState>());

function update(id: string, state?: TaskState) {
  const next = new Map(states());
  if (state) next.set(id, state);
  else next.delete(id);
  states.set(next);
}

export function compressionState(id: string) { return states().get(id); }

export function cancelCompression(id: string) {
  const state = compressionState(id);
  if (!state?.controller) return;
  state.controller.abort();
  update(id, { lastMessage: state.lastMessage, status: "已取消压缩，原文已保留" });
}

onCompressionInvalidated(id => {
  for (const [key, state] of states()) {
    if (id !== undefined && id !== key) continue;
    state.controller?.abort();
    update(key);
  }
});

// Remember the evaluated history boundary even on failure. A draft edit or a second
// send against the same saved turn must not incur another summary charge.
export function startCompression(chat: StoredConversation, provider: ModelProvider, plan: CompressionPlan, pending?: string,
  manual = false) {
  const previous = compressionState(chat.id);
  const lastMessage = JSON.stringify([chat.branchId, chat.revision, chat.modelProfileId, chat.modelId, chat.messages.at(-1)!.id]);
  if (previous?.controller || (!manual && previous?.lastMessage === lastMessage)) return false;
  const controller = new AbortController();
  const { target } = plan;
  const range = "第 " + target.firstTurn + " 至 " + target.lastTurn + " 轮";
  update(chat.id, { lastMessage, controller, status: "正在压缩" + range + "…" });
  async function run() {
    const result = await completeChat({ ...provider, maxTokens: plan.maxTokens }, plan.messages,
      { stream: false, signal: controller.signal, disableThinking: new URL(provider.baseUrl).hostname === "api.deepseek.com" });
    if (controller.signal.aborted) return;
    if (result.finishReason !== "stop") throw new Error("摘要生成未完整结束");
    const summary = { ...target, content: result.content.trim() };
    const after = { ...chat, summaries: [...chat.summaries, summary] };
    const released = effectiveContext(chat).input - effectiveContext(after).input;
    if (released <= 0) throw new Error("摘要未节省上下文空间");
    if (quotesLaterText(chat, summary, pending)) throw new Error("摘要可能引用了后续情节");
    if (!await saveConversationSummary(chat, summary, controller.signal, manual)) return;
    return "已压缩" + range + "，估计节省 " + released + " tokens";
  }
  function finish(status?: string) {
    if (compressionState(chat.id)?.controller !== controller) return;
    update(chat.id, { lastMessage, status: status ?? "压缩已停止，原文已保留" });
  }
  void run().then(finish, e => finish("压缩失败，原文已保留 · " + (e instanceof Error ? e.message : "生成摘要失败")));
  return true;
}

import type { ChatPreferences, StoredConversation } from "../storage";
import type { ModelLimits } from "../modelApi";
import { redoTarget, type Redo } from "./branches";
import { assessContext, effectiveContext } from "./compression";

// The temporary instruction exists only in the transport copy. Never return a
// compression plan for this request, even if automatic compression is enabled.
export function replacement(chat: StoredConversation, request: Redo, limits: ModelLimits, prefs: ChatPreferences) {
  const { start, turn, text, answer } = redoTarget(chat, request);
  const prefix = chat.messages.slice(0, start);
  const summaries = chat.summaries.filter(s => s.lastTurn < turn);
  const pending = request.mode !== "guided" ? text : ["【用户原始发言】\n" + text,
    "【本次生成要求】\n" + request.guidance,
    ...(request.referenceOriginal ? ["【上一版回答，仅供改写参考】\n" + answer.content] : []),
    "请根据原发言和生成要求重写本轮，只输出新的角色回复正文。"].join("\n\n");
  const context = effectiveContext({ ...chat, messages: prefix, summaries }, pending);
  const { fits } = assessContext(context, limits, { ...prefs, autoCompress: false });
  if (!fits) throw new Error("当前内容超出模型上下文限制。请" + (request.mode === "guided"
    ? (request.referenceOriginal ? "关闭参考原回答、" : "") + "缩短生成要求或" : "") + "切换模型。");
  return { messages: context.messages, input: context.input, prefix, text };
}

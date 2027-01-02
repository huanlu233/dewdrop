import type { ConversationMessage, StoredConversation } from "../persistence/types";

export function isPair(first?: ConversationMessage, last?: ConversationMessage) {
  return first?.role === "user" && last?.role === "assistant" && !!first.content.trim() && !!last.content.trim();
}

export function locate(chat: StoredConversation, messageId: string) {
  const messages = chat.messages;
  const index = messages.findIndex(m => m.id === messageId);
  if (index < 0) throw new Error("消息不在当前分支");
  let turns = 0;
  let target;
  for (let i = 0; i < messages.length; i++) {
    if (!isPair(messages[i], messages[i + 1])) continue;
    turns++;
    if (index === i || index === i + 1) target = { turn: turns, start: i, user: messages[i], answer: messages[i + 1] };
    i++;
  }
  return { message: messages[index], target, turns, greeting: index === 0 && messages[0].role === "assistant" };
}

export function samePath(a: StoredConversation, b: StoredConversation) {
  return a.id === b.id && (a.branchId ?? 1) === (b.branchId ?? 1) && (a.revision ?? 0) === (b.revision ?? 0) &&
    a.messages.at(-1)?.id === b.messages.at(-1)?.id;
}

export type Redo = { targetMessageId: string } & (
  | { mode: "resend" | "regenerate" }
  | { mode: "edit-resend"; text: string }
  | { mode: "guided"; guidance: string; referenceOriginal: boolean }
);

export function redoTarget(chat: StoredConversation, request: Redo) {
  const { target, message } = locate(chat, request.targetMessageId);
  if (!target || (message.role === "user") !== (request.mode === "resend" || request.mode === "edit-resend")) {
    throw new Error("本轮消息不完整，无法重做");
  }
  const text = request.mode === "edit-resend" ? request.text : target.user.content;
  if (!text.trim() || (request.mode === "guided" && !request.guidance.trim())) throw new Error("内容不能为空");
  return { ...target, text };
}

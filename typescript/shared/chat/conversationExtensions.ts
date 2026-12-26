import { signal } from "nsh";
import type { IconName } from "../Icon";
import type { StoredConversation } from "../storage";

export type ConversationExtension = {
  id: string;
  title: string;
  icon?: IconName;
  onSelect: (conversation: StoredConversation) => void;
};

const extensions = signal<readonly ConversationExtension[]>([]);
const owners = new Map<string, object>();

/** Add a future conversation composer action. The shipped app registers none. */
export function registerConversationExtension(extension: ConversationExtension): () => void {
  if (!extension.id.trim() || !extension.title.trim()) throw new Error("聊天扩展需要非空 ID 和标题");
  if (owners.has(extension.id)) throw new Error("聊天扩展 ID 已存在: " + extension.id);
  const owner = {};
  owners.set(extension.id, owner);
  extensions.set([...extensions(), extension]);
  return () => {
    if (owners.get(extension.id) !== owner) return;
    owners.delete(extension.id);
    extensions.set(extensions().filter(item => item.id !== extension.id));
  };
}

export const getConversationExtensions = extensions;

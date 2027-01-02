import { cleanup, signal } from "nsh";
import { listConversations, deleteConversations, renameConversation, setConversationsArchived, onConversationsCleared, onSummariesChanged,
  type StoredConversation } from "../storage";
import { shortDate } from "../repository/cards";

export function createChatUI(onOpen: (chat: StoredConversation) => void) {
  const query = signal("");
  const multi = signal(false);
  const selected = signal<string[]>([]);
  const chats = signal<StoredConversation[]>([]);
  const archived = signal(false);
  const confirm = signal(false);
  const editing = signal(false);
  const title = signal("");
  const error = signal("");
  const busy = signal(false);
  const fail = (e: unknown) => error.set(e instanceof Error ? e.message : "操作失败");
  const visible = () => chats().filter(chat => !!chat.archived === archived() &&
    chat.title.toLowerCase().includes(query().trim().toLowerCase()))
    .map(chat => ({ ...chat, time: shortDate(chat.updatedAt).slice(0, 5) }));
  let revision = 0;
  async function refresh() {
    const request = ++revision;
    try {
      const latest = await listConversations();
      if (request === revision) chats.set(latest);
    }
    catch (e) { fail(e); }
  }
  void refresh();
  // A background task may finish while the user is back on the recent chats page.
  cleanup(onSummariesChanged((id, summaries, branchId) => {
    chats.set(chats().map(chat => chat.id === id && (chat.branchId ?? 1) === branchId ? { ...chat, summaries } : chat));
  }));
  cleanup(onConversationsCleared(() => {
    revision++;
    chats.set([]);
    query.set("");
    title.set("");
    archived.set(false);
    multi.set(false);
    reset();
  }));
  function reset() {
    selected.set([]);
    confirm.set(false);
    editing.set(false);
    error.set("");
  }
  function toggleMode() {
    reset();
    multi.set(!multi());
  }
  function toggle(id: string) {
    if (busy()) return;
    const chat = chats().find(item => item.id === id);
    if (!chat) return;
    if (!multi()) { onOpen(chat); return; }
    editing.set(false);
    confirm.set(false);
    selected.set(selected().includes(id) ? selected().filter(t => t !== id) : [...selected(), id]);
  }
  function switchList() {
    reset();
    query.set("");
    multi.set(false);
    archived.set(!archived());
  }
  async function act(action: string) {
    if (busy() || !selected().length) return;
    if (action === "删除") { confirm.set(true); return; }
    if (action === "取消") { confirm.set(false); editing.set(false); return; }
    if (action === "改名") {
      title.set(chats().find(c => c.id === selected()[0])?.title ?? "");
      editing.set(true);
      return;
    }
    busy.set(true);
    try {
      if (action === "确认删除") await deleteConversations(selected());
      else if (action === "保存") await renameConversation(selected()[0], title());
      else await setConversationsArchived(selected(), !archived());
      query.set("");
      toggleMode();
      await refresh();
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  const actions = () => confirm() ? ["取消", "确认删除"] : editing() ? ["取消", "保存"] :
    [...(selected().length === 1 ? ["改名"] : []), archived() ? "恢复" : "归档", "删除"];
  return { query, multi, selected, visible, toggleMode, toggle, archived, switchList, act, actions, reset,
    refresh, editing, title, busy, error };
}

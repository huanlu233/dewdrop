import { Picker, signal, cleanup } from "nsh";
import { cardCategories, createConversation, listRepositoryCards, type StoredConversation } from "../storage";
import { displayCard, jsonFieldError, parseCard, parseCardJson, type CardInput } from "../repository/cards";
import { modelChoices } from "./modelChoice";

export const categories = cardCategories;
type Category = typeof categories[number];
export type Card = ReturnType<typeof displayCard>;

export function createNewChatUI(onStart: (chat: StoredConversation) => void) {
  const cards = signal<Card[]>([]);
  const models = modelChoices();
  const busy = signal(true);
  const name = signal("");
  const selected = signal<string[]>([]);
  let alive = true;
  cleanup(() => { alive = false; });
  const draft = signal<string[]>([]);
  const category = signal<Category>("角色卡");
  const query = signal("");
  const open = signal(false);
  const file = signal<{ name: string; size: number; cards: CardInput[] } | null>(null);
  const error = signal("");
  const fail = (e: unknown) => error.set(e instanceof Error ? e.message : "加载失败");
  void Promise.all([listRepositoryCards().then(data => cards.set(data.map(displayCard))), models.refresh()])
    .catch(fail).finally(() => busy.set(false));

  const locked = (group: Category) => !!file() && group !== "补充卡";
  const chosen = (group: Category) => cards().filter(c => c.category === group && selected().includes(c.id));
  const summary = (group: Category) => {
    if (locked(group)) return "已被数据包禁用";
    const count = chosen(group).length;
    return count ? "已选 " + count + " 个" : "未选择";
  };
  const available = () => cards().filter(c => c.category === category());
  const filtered = () => {
    const term = query().trim().toLowerCase();
    return available().filter(c => c.name.toLowerCase().includes(term) || c.excerpt.toLowerCase().includes(term));
  };
  const toggle = (id: string) => {
    draft.set(draft().includes(id) ? draft().filter(item => item !== id) : [...draft(), id]);
  };
  const choose = (group: Category) => {
    if (locked(group)) return;
    category.set(group);
    draft.set(selected().filter(id => chosen(group).some(c => c.id === id)));
    query.set("");
    open.set(true);
  };
  const close = () => open.set(false);
  const confirm = () => {
    const others = selected().filter(id => !available().some(c => c.id === id));
    selected.set([...others, ...draft()]);
    close();
  };
  const clear = () => {
    file.set(null);
    error.set("");
  };
  async function pick() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const [item] = await Picker.pickFiles({
        filters: [{ name: "JSON 数据包", extensions: ["json", "dewdrop"] }], maxSize: 4 * 1024 * 1024 });
      if (!item) return;
      if (!item.file) throw new Error("数据包不得超过 4 MB");
      const json = await item.file.text();
      const data = parseCardJson(json) as { cards?: unknown };
      if (!Array.isArray(data?.cards) || !data.cards.length) throw jsonFieldError(json, "cards", "需要非空的卡片数组");
      const entries = data.cards.map((entry: unknown, index: number) => {
        try { return parseCard(entry, "", "角色卡"); }
        catch (e) {
          throw new Error("数据包第 " + (index + 1) + " 张卡片，" + (e instanceof Error ? e.message : "格式错误"));
        }
      });
      file.set({ name: item.name, size: item.size, cards: entries });
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  async function start() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const model = models.choice();
      const chat = await createConversation({ title: name(), modelProfileId: model?.profile, modelId: model?.model,
        officialSystemPrompt: "你是 Dewdrop 的对话助手。请依据以下卡片设定，结合对话历史回应用户。",
        cardIds: selected().filter(id => cards().some(c => c.id === id && !locked(c.category))),
        packageCards: file()?.cards });
      if (alive) onStart(chat);
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  return { name, file, error, locked, summary, draft, category, query, open, available, filtered,
    toggle, choose, close, confirm, pick, clear, busy, start };
}
export type NewChatUI = ReturnType<typeof createNewChatUI>;

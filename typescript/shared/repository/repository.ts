import { cleanup, Clipboard, Picker, signal } from "nsh";
import { getRepositoryCard, deleteRepositoryCard, exportRepositoryCard, listRepositoryCards, saveRepositoryCard,
  type CardCategory } from "../storage";
import { cardDetails, displayCard, readCard, xmlInput } from "./cards";
import { looksLikeXml } from "./cardText";

export type RepositoryCard = ReturnType<typeof displayCard>;
export function createRepositoryUI() {
  const cards = signal<RepositoryCard[]>([]);
  const category = signal<CardCategory>("角色卡");
  const query = signal("");
  const panel = signal<"detail" | "import" | null>(null);
  const current = signal<(RepositoryCard & ReturnType<typeof cardDetails>) | null>(null);
  const file = signal("");
  const error = signal("");
  const group = signal<CardCategory>("角色卡");
  const name = signal("");
  const description = signal("");
  const content = signal("");
  const notice = signal("");
  const deleting = signal(false);
  const busy = signal(false);
  let timer: ReturnType<typeof setTimeout>;
  cleanup(() => clearTimeout(timer));

  function notify(message: string) {
    clearTimeout(timer);
    notice.set(message);
    timer = setTimeout(() => notice.set(""), 3000);
  }
  function fail(reason: unknown) {
    const message = reason instanceof Error ? reason.message : "操作失败，请重试";
    if (panel()) error.set(message);
    else notify(message);
  }
  void listRepositoryCards().then(items => cards.set(items.map(displayCard))).catch(fail);

  function filtered() {
    const term = query().trim().toLowerCase();
    return cards().filter(c => c.category === category() &&
      (c.name.toLowerCase().includes(term) || c.excerpt.toLowerCase().includes(term)));
  }
  function close() { if (!busy()) panel.set(null); }
  function details(card: RepositoryCard) {
    current.set({ ...card, ...cardDetails(card) });
    error.set("");
    deleting.set(false);
    panel.set("detail");
  }
  async function remove(card: RepositoryCard) {
    if (busy()) return;
    if (panel() !== "detail" || !deleting()) {
      details(card);
      deleting.set(true);
      return;
    }
    busy.set(true);
    try {
      await deleteRepositoryCard(card.id);
      cards.set(cards().filter(item => item.id !== card.id));
      panel.set(null);
      notify("已删除「" + card.name + "」");
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  function showImport() {
    group.set(category());
    name.set("");
    description.set("");
    content.set("");
    file.set("");
    error.set("");
    panel.set("import");
  }
  async function pick() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const [item] = await Picker.pickFiles({
        filters: [{ name: "卡片", extensions: ["xml", "json", "png", "md", "txt"] }], maxSize: 8 * 1024 * 1024,
      });
      if (!item) return;
      if (!item.file) throw new Error("请选择不超过 8 MB 的文件");
      const card = await readCard(item.file, group());
      file.set(item.name);
      name.set(card.name);
      group.set(card.category);
      content.set(card.content);
      description.set(card.description);
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  async function submit() {
    if (busy()) return;
    const pastedXml = !content() && looksLikeXml(description());
    if ((!name().trim() && !pastedXml) || !(content() || description()).trim()) {
      error.set("请填写名称并选择文件，或在简介中填写卡片正文");
      return;
    }
    busy.set(true);
    try {
      const saved = await saveRepositoryCard(pastedXml ? xmlInput(description()) : {
        category: group(), name: name(), description: description().trim(), content: content() || description() });
      cards.set([displayCard(saved), ...cards()]);
      category.set(saved.category);
      query.set("");
      panel.set(null);
      notify("已导入「" + saved.name + "」");
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  async function copyExport() {
    const card = current();
    if (!card || busy()) return;
    busy.set(true);
    try {
      const stored = await getRepositoryCard(card.id);
      if (!stored) throw new Error("找不到原卡片");
      if (await Clipboard.writeText(exportRepositoryCard(stored)) === "failed") throw new Error("复制失败，请重试");
      panel.set(null);
      notify("卡片 JSON 已复制到剪贴板");
    } catch (e) { fail(e); } finally { busy.set(false); }
  }
  return { category, query, filtered, panel, current, details, remove, close, copyExport, notice, deleting,
    showImport, file, error, pick, group, name, description, submit, busy, xml: () => looksLikeXml(content()) };
}

export type RepositoryUI = ReturnType<typeof createRepositoryUI>;

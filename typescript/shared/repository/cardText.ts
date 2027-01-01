import { DewdropCards } from "dewdrop-storage";
import { cardCategories, type CardCategory, type StoredCard, type StoredCardSnapshot } from "../persistence/types";

const character = {
  age: "年龄", gender: "性别", identity: "身份", appearance: "外貌", personality: "性格", speech: "说话风格",
  likes: "喜好", dislikes: "厌恶", skills: "能力", background: "背景", relationships: "人际关系", goals: "目标",
};
const supplement = {
  scenario: "情境", style: "文风", perspective: "叙事视角", pacing: "叙事节奏", rules: "互动规则", format: "输出格式", content: "",
};
const labels: Record<CardCategory, Record<string, string>> = {
  角色卡: character, 世界书: { entry: "" }, 补充卡: supplement,
};
const line = (label: string, text: string) => (label ? "【" + label + "】" : "") + text;
type CardSource = Pick<StoredCard, "category" | "name" | "content">;

// Catch card documents even inside a markdown fence or an escaped text field.
// Don't mistake plain comparisons or roleplay placeholders like <user> for cards.
const cardMarkup = /(?:<|&lt;)(?:\?xml\b|!doctype\b|\/?(?:[\w.-]+:)?(?:character|worldbook|supplement|author|role_card|world_book|supplement_card)\b)/i;
export function looksLikeXml(content: string) {
  return cardMarkup.test(content) || /^\s*<[\w:.-]+(?:\s|\/>)/.test(content);
}

function checkPlainText(text: string) {
  if (cardMarkup.test(text)) throw new Error("卡片字段中不能嵌入 XML 卡片或作者标签");
}

export function parseXmlCard(content: string) {
  const { root, name, fields } = DewdropCards.parseXml(content);
  checkPlainText(name);
  const category: CardCategory = root === "character" ? "角色卡" : root === "worldbook" ? "世界书" : "补充卡";
  const allowed = labels[category];
  const seen = new Set<string>();
  const lines: string[] = [];
  let description = "", greeting = "";
  for (const { key, text } of fields) {
    if (key !== "entry" && seen.has(key)) throw new Error(category + "字段重复，请合并 " + key);
    seen.add(key);
    const value = text.replace(/\r\n?/g, "\n");
    if (key === "description") {
      description = value;
      continue;
    }
    checkPlainText(value);
    if (key === "greeting" && category === "角色卡") greeting = value;
    else {
      if (!Object.hasOwn(allowed, key)) throw new Error(category + "不支持字段 " + key);
      if (!value && category === "角色卡") continue;
      if (!value) throw new Error(category + "的 " + key + " 不能为空");
      lines.push(line(allowed[key], value));
    }
  }
  if (!lines.length && category !== "角色卡") throw new Error(category + "至少需要一项正文");
  return { category, name, description, greeting, body: lines.join(category === "世界书" ? "\n\n" : "\n") };
}

// Older PNG/JSON imports may contain the entire serialized source object.
// Project only narrative fields, never arbitrary creator data or extensions.
function jsonBody(source: Record<string, unknown>, category: CardCategory) {
  const data = source.data && typeof source.data === "object" ? source.data as Record<string, unknown> : source;
  const lines: string[] = [];
  const allowed: Record<string, string> = category === "角色卡"
    ? { ...character, description: "", scenario: "情境", mes_example: "对话示例", content: "" }
    : { ...labels[category], content: "" };
  for (const [key, value] of Object.entries(data)) {
    if (key === "entries" && value && typeof value === "object") {
      for (const entry of Object.values(value)) {
        const body = typeof entry === "string" ? entry : entry?.content;
        if (typeof body === "string" && body.trim()) lines.push(body.trim());
      }
    } else if (Object.hasOwn(allowed, key) && typeof value === "string" && value.trim()) {
      lines.push(line(allowed[key], value.trim()));
    }
  }
  if (!lines.length) throw new Error("卡片 JSON 缺少有效正文");
  return lines.join(category === "世界书" ? "\n\n" : "\n");
}

export function cardText(card: CardSource) {
  const { name, category } = card;
  let body = card.content.trim();
  if (body.startsWith("{")) {
    let data: unknown;
    try { data = JSON.parse(body); } catch { /* Free-form text can start with a brace. */ }
    if (data && typeof data === "object") body = jsonBody(data as Record<string, unknown>, category);
  }
  if (looksLikeXml(body)) return parseXmlCard(body);
  if (category === "角色卡") checkPlainText(name);
  return { name, category, body, greeting: "" };
}

export type PromptCard = { heading: string; body: string };
export function composePrompt(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]) {
  const cards = [...snapshots].sort((a, b) => a.order - b.order).map(cardText);
  const groups = cardCategories.map(category => {
    const group = cards.filter(c => c.category === category && (c.body || (category === "角色卡" && c.name.trim())));
    return group.map(({ name, body }, index) => {
      const heading = category === "角色卡" ? "【角色】" + name.replace(/\s+/g, " ").trim()
        : "【" + category + (group.length > 1 ? " " + (index + 1) : "") + "】";
      return { heading, body };
    });
  });
  const sections = groups.map(group => group.map(c => c.body ? c.heading + "\n" + c.body : c.heading).join("\n\n"));
  return { sections: [officialPrompt.trim(), ...sections], cards: groups.flat() };
}

export const joinPrompt = (sections: readonly string[]) => sections.filter(Boolean).join("\n\n");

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

// Only the XML parser may consume tags. Plain text can still contain comparisons.
const markup = /<\/?([\p{L}_:][\p{L}\p{N}\p{M}_.:\u00b7-]*|[!?][\w-]*)(?=[\s/>?])(?=[^<]*>)/u;
function findTag(text: string) {
  const decoded = text.includes("&") ? text.replace(/&(?:lt|#0*60|#x0*3c);/gi, "<")
    .replace(/&(?:gt|#0*62|#x0*3e);/gi, ">") : text;
  return markup.exec(decoded);
}
const rootTag = /^\s*<(?:character|worldbook|supplement)(?=\s|\/?>|$)/;
export function looksLikeXml(content: string) {
  return rootTag.test(content) || (!/^\s*\{/.test(content) && !!findTag(content));
}

export function checkPlainText(text: string, field: string, start = 1) {
  const match = findTag(text);
  if (!match) return;
  const row = start + (match.input.slice(0, match.index).match(/\r\n?|\n/g)?.length ?? 0);
  throw new Error("第 " + row + " 行，" + field + " 中不允许标签 <" + match[1] + ">，请只填写纯文字");
}

export function parseXmlCard(content: string) {
  if (!rootTag.test(content) && !/^\s*<(?:\?|!)/.test(content)) checkPlainText(content, "卡片正文");
  const { root, line: rootLine, name, fields } = DewdropCards.parseXml(content.replace(/\r\n?/g, "\n"));
  checkPlainText(name, "name");
  const category: CardCategory = root === "character" ? "角色卡" : root === "worldbook" ? "世界书" : "补充卡";
  const allowed = labels[category];
  const seen = new Set<string>();
  const lines: string[] = [];
  let description = "", greeting = "";
  for (const { key, text, line: row, start } of fields) {
    const field = "<" + key + ">";
    const location = "第 " + row + " 行，" + category + "字段 " + field;
    if (key !== "description" && !(key === "greeting" && category === "角色卡") && !Object.hasOwn(allowed, key)) {
      throw new Error("第 " + row + " 行，" + category + "不支持字段 " + field);
    }
    if (key !== "entry" && seen.has(key)) throw new Error(location + " 重复，请合并为一个字段");
    seen.add(key);
    checkPlainText(text, field, start);
    const value = text.trim().replace(/\r\n?/g, "\n");
    if (key === "description") {
      description = value;
      continue;
    }
    if (key === "greeting" && category === "角色卡") greeting = value;
    else {
      if (!value && category === "角色卡") continue;
      if (!value) throw new Error(location + " 不能为空");
      lines.push(line(allowed[key], value));
    }
  }
  if (!lines.length && category !== "角色卡") {
    throw new Error("第 " + rootLine + " 行，<" + root + "> 至少需要一个 " +
      (category === "世界书" ? "<entry> 条目" : "正文字段，例如 <content>"));
  }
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
  if (!lines.length) throw new Error("第 1 行，卡片 JSON 缺少有效正文，请检查 content 或 entries 字段");
  return lines.join(category === "世界书" ? "\n\n" : "\n");
}

export function cardText(card: CardSource) {
  const { name, category } = card;
  if (looksLikeXml(card.content)) return parseXmlCard(card.content);
  let body = card.content.trim();
  if (body.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(body, (key, value) => {
        if (typeof value === "string") checkPlainText(value, key);
        return value;
      });
    } catch (error) {
      // Free-form text can start with a brace. Never swallow a validation failure.
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (data && typeof data === "object") body = jsonBody(data as Record<string, unknown>, category);
  }
  checkPlainText(body, "卡片正文");
  checkPlainText(name, "name");
  return { name, category, body, greeting: "" };
}

export type PromptCard = { heading: string; body: string };
function snapshotText(snapshot: StoredCardSnapshot) {
  if (snapshot.contentFormat !== "text") return cardText(snapshot);
  // A worldbook entry may itself be a JSON object. Never parse the rendered body again.
  const { name, category, content } = snapshot;
  checkPlainText(name, "name");
  checkPlainText(content, "卡片正文");
  return { name, category, body: content };
}

export function composePrompt(officialPrompt: string, snapshots: readonly StoredCardSnapshot[]) {
  const cards = [...snapshots].sort((a, b) => a.order - b.order).map(snapshotText);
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

import { DewdropCards } from "dewdrop-storage";
import { cardCategories, type CardCategory, type StoredCard } from "../persistence/types";
import { cardText, checkPlainText, looksLikeXml, parseXmlCard } from "./cardText";

export function shortDate(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(d.getMonth()+1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

export function cardDetails(card: StoredCard) {
  try {
    const { body, greeting } = cardText(card);
    return { body, greeting };
  } catch (e) {
    // A bad legacy file must still be accessible for export or deletion.
    return { body: "", greeting: "", error: e instanceof Error ? e.message : "无法解析卡片" };
  }
}

export function displayCard(card: StoredCard) {
  const details = card.description ? undefined : cardDetails(card);
  const excerpt = card.description || details?.body.slice(0, 100) ||
    (card.category === "角色卡" && !details?.error ? "仅有角色名" : "无法预览卡片");
  return { ...card, date: shortDate(card.createdAt), excerpt };
}

export type CardInput = Pick<StoredCard, "name" | "category" | "description" | "content">;
export function validateCard(card: CardInput) {
  checkPlainText(card.name, "name");
  checkPlainText(card.description, "description");
  // Validate JSON/PNG narrative fields before they can enter the repository or a package.
  cardText(card);
  return card;
}

export function xmlInput(content: string): CardInput {
  const { name, category, description } = parseXmlCard(content);
  return { name, category, description, content };
}

function field(value: unknown) { return typeof value === "string" ? value : ""; }

function pngText(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const decoder = new TextDecoder();
  if (bytes.length < 8 || data.getUint32(0) !== 0x89504e47) throw new Error("无效 PNG 文件");
  for (let i = 8; i + 12 <= bytes.length;) {
    const len = data.getUint32(i);
    if (i + 12 + len > bytes.length) break;
    if (data.getUint32(i+4) === 0x74455874) {
      const text = decoder.decode(bytes.subarray(i+8, i+8+len));
      if (/^(chara|ccv3)\0/.test(text)) {
        const raw = atob(text.slice(text.indexOf("\0")+1));
        return decoder.decode(Uint8Array.from(raw, c => c.charCodeAt(0)));
      }
    }
    i += len + 12;
  }
  throw new Error("PNG 中没有找到 chara 或 ccv3 角色卡");
}

export function parseCardJson(content: string): unknown {
  const json = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  try { return JSON.parse(json); }
  catch {
    const row = DewdropCards.jsonErrorLine(json);
    const key = /^\s*"([^"\\]{1,64})"\s*:/.exec(json.split("\n")[row - 1] ?? "")?.[1];
    throw new Error("JSON 第 " + row + " 行" + (key ? "，字段 " + key : "") + " 格式错误，请检查引号、逗号和括号");
  }
}

export function jsonFieldError(json: string, key: string, reason: string) {
  // A value (for instance a card named "content") may precede the actual property.
  const offset = json.search(new RegExp(JSON.stringify(key).replace(/[.*+?^$(){}|[\]\\]/g, "\\$&") + "\\s*:"));
  const row = 1 + (json.slice(0, Math.max(0, offset)).match(/\r\n?|\n/g)?.length ?? 0);
  return new Error("第 " + row + " 行，字段 " + key + " " + reason);
}

function checkJsonField<T>(json: string, key: string, check: () => T): T {
  try { return check(); }
  catch (error) {
    if (!json || !(error instanceof Error)) throw error;
    throw jsonFieldError(json, key, "内的内容无效（" + error.message + "）");
  }
}

export function parseCard(value: unknown, fallback: string, category: CardCategory, json = ""): CardInput {
  const invalid = (key: string, reason: string) => { throw jsonFieldError(json, key, reason); };
  if (typeof value === "string" && looksLikeXml(value)) return xmlInput(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("card", "应为 JSON 对象");
  const raw = value as Record<string, unknown>;
  const wrapped = raw.format === "dewdrop.card";
  if (wrapped && raw.version !== 1) invalid("version", "仅支持卡片版本 1");
  const source = (wrapped ? raw.card : raw) as Record<string, unknown>;
  if (!source || typeof source !== "object" || Array.isArray(source)) invalid("card", "缺少卡片数据");
  const nested = source.data && typeof source.data === "object" ? source.data as Record<string, unknown> : source;
  const group = source.category as CardCategory | undefined;
  if (group !== undefined && !cardCategories.includes(group)) invalid("category", "卡片分类无效");
  const name = field(nested.name).trim() || fallback;
  const description = field(nested.description);
  const direct = field(source.content);
  checkJsonField(json, "name", () => checkPlainText(name, "name"));
  checkJsonField(json, "description", () => checkPlainText(description, "description"));
  if (looksLikeXml(direct)) {
    const xml = checkJsonField(json, "content", () => xmlInput(direct));
    return { ...xml, name: field(nested.name).trim() || xml.name, description: wrapped ? description : xml.description };
  }
  const content = direct || (!wrapped && (source.entries || nested.entries || description || nested.scenario)
    ? JSON.stringify(source) : "");
  if (!content.trim()) invalid("content", "缺少有效正文");
  if (!name) invalid("name", "缺少卡片名称");
  const card = { name, category: group ?? category, description, content };
  if (direct) checkJsonField(json, "content", () => cardText(card));
  else cardText(card);
  return card;
}

export async function readCard(file: File, category: CardCategory): Promise<CardInput> {
  const name = file.name.replace(/\.[^.]+$/, "");
  const png = /\.png$/i.test(file.name);
  const content = png ? pngText(new Uint8Array(await file.arrayBuffer())) : await file.text();
  if (!content.trim()) throw new Error("第 1 行，卡片正文为空");
  if (/\.xml$/i.test(file.name)) return xmlInput(content);
  if (/\.(txt|md)$/i.test(file.name)) {
    if (looksLikeXml(content)) return xmlInput(content);
    checkPlainText(content, "卡片正文");
    return { name, category, content, description: "" };
  }
  if (!png && !/\.json$/i.test(file.name)) throw new Error("不支持此文件类型");
  return parseCard(parseCardJson(content), name, png ? "角色卡" : category, content);
}

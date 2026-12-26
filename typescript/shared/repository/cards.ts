import { cardCategories, type CardCategory, type StoredCard } from "../storage";

export function shortDate(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(d.getMonth()+1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

export function displayCard(card: StoredCard) {
  return { ...card, date: shortDate(card.createdAt), description: card.description || card.content.slice(0, 100) };
}

export type CardInput = Pick<StoredCard, "name" | "category" | "description" | "content">;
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

export function parseCard(value: unknown, fallback: string, category: CardCategory): CardInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("卡片 JSON 应为对象");
  const raw = value as Record<string, unknown>;
  const wrapped = raw.format === "dewdrop.card";
  if (wrapped && raw.version !== 1) throw new Error("不支持此卡片版本");
  const source = (wrapped ? raw.card : raw) as Record<string, unknown>;
  if (!source || typeof source !== "object") throw new Error("缺少卡片数据");
  const nested = source.data && typeof source.data === "object" ? source.data as Record<string, unknown> : source;
  const group = source.category as CardCategory | undefined;
  if (group !== undefined && !cardCategories.includes(group)) throw new Error("卡片分类无效");
  const name = field(nested.name).trim() || fallback;
  const description = field(nested.description);
  const content = field(source.content) || (wrapped ? "" :
    (source.entries || nested.entries || description || nested.scenario || source.content ? JSON.stringify(source) : ""));
  if (!content.trim() || !name) throw new Error("卡片缺少名称或有效正文");
  return { name, category: group ?? category, description, content };
}

export async function readCard(file: File, category: CardCategory): Promise<CardInput> {
  const name = file.name.replace(/\.[^.]+$/, "");
  const png = /\.png$/i.test(file.name);
  const content = png ? pngText(new Uint8Array(await file.arrayBuffer())) : await file.text();
  if (!content.trim()) throw new Error("文件内容为空");
  if (/\.(txt|md)$/i.test(file.name)) return { name, category, content, description: "" };
  if (!png && !/\.json$/i.test(file.name)) throw new Error("不支持此文件类型");
  let value: unknown;
  try { value = JSON.parse(content.replace(/^\uFEFF/, "")); }
  catch { throw new Error("卡片 JSON 格式错误"); }
  return parseCard(value, name, png ? "角色卡" : category);
}

import { normalizeBaseUrl, validateLimits, validLimit } from "../settings/modelValidation";
import type { ModelData, ModelStore, PersistedSecret, PersistedSecrets } from "./types";

export const modelKeys = {
  config: "dewdrop.models.config.v1",
  secrets: "dewdrop.models.secret.v1",
  key: "dewdrop.models.crypto-key.v1",
};

const emptyStore = (): ModelStore => ({ version: 1, providers: [], activeProviderId: null });

function encode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export async function encrypt(value: string, data: ModelData): Promise<PersistedSecret> {
  if (!crypto?.subtle) throw new Error("当前运行环境不支持 API Key 加密，密钥未保存");
  data.key ??= encode(crypto.getRandomValues(new Uint8Array(32)));
  const key = await crypto.subtle.importKey("raw", decode(data.key), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { version: 1, iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function decrypt(value: PersistedSecret | undefined, keyData: string | null) {
  if (!value) return "";
  if (value.version !== 1) throw new Error("API Key 密文版本无法识别");
  try {
    if (!keyData || !crypto?.subtle) throw new Error("加密密钥不可用");
    const key = await crypto.subtle.importKey("raw", decode(keyData), "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(value.iv) },
      key, decode(value.ciphertext));
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new Error("API Key 解密失败，请检查本机设置数据");
  }
}

export async function verifyCredentials(data: ModelData) {
  if (data.key !== null) {
    try {
      if (decode(data.key).length !== 32) throw new Error();
    } catch { throw new Error("本机加密密钥无效"); }
  }
  for (const secret of Object.values(data.secrets)) {
    if (!await decrypt(secret, data.key)) throw new Error("模型密钥无效");
  }
}

export function parseModels(raw: string | null, legacySecrets: string | null, key: string | null,
  strict = false): ModelData {
  if (raw === null) {
    if (strict && legacySecrets !== null && legacySecrets !== "{}") throw new Error("缺少密文对应的模型配置");
    return { config: emptyStore(), secrets: Object.create(null), key };
  }
  try {
    const data = JSON.parse(raw) as ModelStore & { secrets?: PersistedSecrets };
    if (data.version !== 1 || !Array.isArray(data.providers)) throw new Error();
    const valid = data.providers.every(item =>
      !!item && typeof item.id === "string" && typeof item.name === "string" &&
      !("apiKey" in item) && typeof item.baseUrl === "string" && Array.isArray(item.modelIds) &&
      item.modelIds.every(model => typeof model === "string") &&
      typeof item.selectedModel === "string" && typeof item.updatedAt === "number" &&
      [item.context, item.maxTokens, item.upstreamContext, item.upstreamMaxTokens]
        .every(value => value === undefined || validLimit(value)));
    const encrypted: PersistedSecrets = data.secrets ?? JSON.parse(legacySecrets ?? "{}");
    if (!valid || new Set(data.providers.map(item => item.id)).size !== data.providers.length ||
        !encrypted || typeof encrypted !== "object" || Array.isArray(encrypted) ||
        !Object.values(encrypted).every(item => item?.version === 1 &&
          typeof item.iv === "string" && typeof item.ciphertext === "string")) throw new Error();
    if (strict) {
      for (const p of data.providers) {
        normalizeBaseUrl(p.baseUrl);
        validateLimits(p);
        if (!p.id.trim() || !p.name.trim() || !p.selectedModel.trim() || p.modelIds.some(id => !id.trim()) ||
            !p.modelIds.includes(p.selectedModel) || !Number.isSafeInteger(p.updatedAt) ||
            new Set(p.modelIds).size !== p.modelIds.length) throw new Error();
      }
      const ids = new Set(data.providers.map(p => p.id));
      if ((ids.size ? !data.activeProviderId || !ids.has(data.activeProviderId) : data.activeProviderId != null) ||
          Object.keys(encrypted).some(id => !ids.has(id))) throw new Error();
    }
    const config: ModelStore = { version: 1, providers: data.providers,
      activeProviderId: data.providers.some(item => item.id === data.activeProviderId) ?
        data.activeProviderId : data.providers[0]?.id ?? null };
    return { config, secrets: Object.assign(Object.create(null), encrypted), key };
  } catch {
    throw new Error("模型配置数据损坏或版本不兼容，原数据已保留。");
  }
}

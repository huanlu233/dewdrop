import type { ModelLimits } from "../persistence/types";

export function normalizeBaseUrl(value: string) {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请输入有效的 http 或 https API 地址"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("API 地址仅支持 http 或 https");
  if (url.username || url.password) throw new Error("请不要把凭据写在 API 地址中");
  if (/[?#]/.test(value)) throw new Error("API 地址不能包含查询参数或片段");
  return url.toString().replace(/\/+$/, "").replace(/\/(?:models|chat\/completions)$/, "");
}

export function validLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function validateLimits({ context, maxTokens, upstreamContext, upstreamMaxTokens }: ModelLimits) {
  if ([context, maxTokens, upstreamContext, upstreamMaxTokens].some(n => n !== undefined && !validLimit(n))) {
    throw new Error("上下文和最大输出必须是正整数");
  }
  if ((context && upstreamContext && context > upstreamContext) ||
      (maxTokens && upstreamMaxTokens && maxTokens > upstreamMaxTokens)) {
    throw new Error("设置值不能超过上游返回的参数上限");
  }
  if (maxTokens && (context ?? upstreamContext) && maxTokens > (context ?? upstreamContext)!) {
    throw new Error("最大输出不能大于上下文长度");
  }
}

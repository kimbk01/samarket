import type { MessageKey } from "@/lib/i18n/messages";
import { isAdminOperatorSentence } from "@/lib/admin/operator-ux/operator-labels";
import { adminErrorCodeKey } from "@/lib/admin/ui/admin-error-message";

type TranslateFn = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * 관리자 API `error` 코드 → `t()` 메시지 (snake_case key 화면 노출 금지).
 * 코드 → 키 표는 `lib/admin/ui/admin-error-message.ts` 한 곳 (재감사 v2 §6-13).
 */
export function resolveAdminApiErrorMessage(
  codeOrMessage: string | null | undefined,
  t: TranslateFn,
  fallbackKey: MessageKey = "common_error"
): string {
  const raw = (codeOrMessage ?? "").trim();
  if (!raw) return t(fallbackKey);
  const key = adminErrorCodeKey(raw);
  if (key) return t(key);
  // 운영자용 한글 문장만 그대로 — 코드·DB/런타임 원문은 화면에 보이지 않는다 (오류 맵 · 재설계 R3).
  if (isAdminOperatorSentence(raw)) return raw;
  return t(fallbackKey);
}

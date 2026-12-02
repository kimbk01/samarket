import type { MessageKey } from "@/lib/i18n/messages";

/**
 * 정보 공유 어드민 저장 결과 배너 — 서버 `app_cache` 로 「앱 반영 완료」 판정 (정보 공유 6단계 F6 · 시안 §4-11).
 * - `"cleared"` = 앱 캐시를 비웠다 → 「… · 앱 반영 완료 (캐시 비움)」
 * - 그 외(`"failed"`·응답에 없음) = 경고 배너 「… · 앱 캐시를 비우지 못했어요 — 최대 5분 뒤 반영」
 * 순수 함수 — 화면·시험 공용.
 */
export type InfoShareSavedBanner = { ok: true; message: string; tone?: "warning" };

export function infoShareAppCacheBanner(
  base: string,
  appCache: unknown,
  tr: (key: MessageKey, params?: Record<string, string | number>) => string
): InfoShareSavedBanner {
  if (appCache === "cleared") return { ok: true, message: tr("admin_info_share_p_result_synced", { base }) };
  return { ok: true, tone: "warning", message: tr("admin_info_share_p_result_cache_failed", { base }) };
}

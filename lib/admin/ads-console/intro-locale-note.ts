/**
 * 광고 감사 2026-12-01 §2 (인트로) — 콘솔 「앱에 나오나」 보조 문구 (서버가 붙인 `introLocale` 로).
 * 앱은 'all' + 기기 언어 소재만 받는다(`launchIntroPoolForDevice`).
 */
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";

/** 「앱에 나오나」 보조 문구 키 — 노출 중·예약인 언어 한정 인트로만 */
export function adsConsoleIntroLocaleNoteKey(
  row: Pick<AdsConsoleRow, "kind" | "status"> & { introLocale?: "ko" | "en" | null }
): "ads_console_intro_locale_only_ko" | "ads_console_intro_locale_only_en" | null {
  if (row.kind !== "intro" || (row.status !== "live" && row.status !== "scheduled")) return null;
  if (row.introLocale === "ko") return "ads_console_intro_locale_only_ko";
  if (row.introLocale === "en") return "ads_console_intro_locale_only_en";
  return null;
}

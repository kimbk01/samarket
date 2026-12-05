import type { AppLanguageCode } from "@/lib/i18n/config";
import { localeTagForAppLanguage } from "@/lib/i18n/locale-for-app-language";

/**
 * 라운지 목록 카드 숫자(조회·공감·댓글) — 라운지 목록 카드 SSOT `docs/audit/lounge-list-card-meta-ssot-2026-12-05.md` §3 (C11).
 * 9,999 까지는 숫자 그대로(쉼표 없음 — 숫자 묶음 폭을 일정하게), 1만부터 언어별 줄여 쓰기(ko 「1.2만」 · en 「12K」).
 * 단위 글자는 브라우저 표준 서식(`Intl` compact)이 언어에 맞게 붙인다 — 코드 안 문장 없음.
 */
export const COMMUNITY_COUNT_COMPACT_FROM = 10_000;

const compactFormatters = new Map<string, Intl.NumberFormat>();

function compactFormatter(lang: AppLanguageCode): Intl.NumberFormat {
  const loc = localeTagForAppLanguage(lang);
  let f = compactFormatters.get(loc);
  if (!f) {
    f = new Intl.NumberFormat(loc, { notation: "compact", maximumFractionDigits: 1 });
    compactFormatters.set(loc, f);
  }
  return f;
}

export function formatCommunityCount(value: number | null | undefined, lang: AppLanguageCode): string {
  const n = Number.isFinite(value) ? Math.max(0, Math.trunc(Number(value))) : 0;
  if (n < COMMUNITY_COUNT_COMPACT_FROM) return String(n);
  return compactFormatter(lang).format(n);
}

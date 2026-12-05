import type { AppLanguageCode } from "./config";
import { localeTagForAppLanguage } from "./locale-for-app-language";
import { translate, type MessageKey } from "./messages";

/**
 * 날짜 서식기는 언어별 1개만 만들어 다시 쓴다 — `toLocaleDateString` 은 부를 때마다 서식기를 새로 만든다
 * (C4 · 샤오미 첫 화면 측정 10~16ms). 같은 언어·옵션이라 결과는 같다.
 */
const monthDayFormatters = new Map<string, Intl.DateTimeFormat>();
function monthDayFormatter(loc: string): Intl.DateTimeFormat {
  let f = monthDayFormatters.get(loc);
  if (!f) {
    f = new Intl.DateTimeFormat(loc, { month: "short", day: "numeric" });
    monthDayFormatters.set(loc, f);
  }
  return f;
}

const yearMonthDayFormatters = new Map<string, Intl.DateTimeFormat>();
function yearMonthDayFormatter(loc: string): Intl.DateTimeFormat {
  let f = yearMonthDayFormatters.get(loc);
  if (!f) {
    f = new Intl.DateTimeFormat(loc, { year: "numeric", month: "short", day: "numeric" });
    yearMonthDayFormatters.set(loc, f);
  }
  return f;
}

export type RelativeTimeAgoOptions = {
  /**
   * 7일 지난 날짜가 올해가 아니면 연도까지 (라운지 목록 카드 SSOT 2026-12-05 §3 · C17).
   * 기본 끔 — 다른 화면의 표시는 바꾸지 않는다.
   */
  yearWhenDifferent?: boolean;
  /** 시험·서버 시각 맞춤용 — 없으면 기기 지금 시각 */
  now?: Date;
};

/** 피드·목록 등 UI 상대 시각 (게시글 본문 아님) */
export function formatRelativeTimeAgo(
  isoString: string,
  lang: AppLanguageCode,
  options?: RelativeTimeAgoOptions
): string {
  const date = new Date(isoString);
  const now = options?.now ?? new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / (1000 * 60));
  const diffHour = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDay = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const loc = localeTagForAppLanguage(lang);

  const tr = (key: MessageKey, vars?: Record<string, string | number>) => translate(lang, key, vars);

  if (diffMin < 1) return tr("mypage_hub_time_just_now");
  if (diffMin < 60) return tr("mypage_hub_time_minutes_ago", { count: diffMin });
  if (diffHour < 24) return tr("mypage_hub_time_hours_ago", { count: diffHour });
  if (diffDay < 7) return tr("mypage_hub_time_days_ago", { count: diffDay });
  if (options?.yearWhenDifferent && date.getFullYear() !== now.getFullYear()) {
    return yearMonthDayFormatter(loc).format(date);
  }
  return monthDayFormatter(loc).format(date);
}

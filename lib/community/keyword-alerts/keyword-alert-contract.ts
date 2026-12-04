/**
 * 정보 공유 키워드 알림 계약 — 단일 정의 (docs/audit/info-share-read-audit-2026-12-05.md §7).
 * DB 표 `community_keyword_alerts`·상한 트리거(마이그레이션 20271205130000)와 같은 값.
 * 순수 상수·함수 — 클라이언트·서버 모두 import 가능.
 */

/** 회원당 키워드 수 (DB 트리거 `community_keyword_alerts_enforce_cap` 와 같은 값) */
export const COMMUNITY_KEYWORD_ALERT_MAX_PER_USER = 30;
/** 키워드 1개 글자 수 (DB check 와 같은 값) */
export const COMMUNITY_KEYWORD_ALERT_MAX_LENGTH = 30;

/** 화면·API 입력 → 저장 값. 앞 `#`·앞뒤 공백 제거, 연속 공백 1칸. 비거나 너무 길면 null. */
export function normalizeCommunityKeywordAlertInput(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/^#+/, "").replace(/\s+/g, " ").trim();
  if (!v) return null;
  if (Array.from(v).length > COMMUNITY_KEYWORD_ALERT_MAX_LENGTH) return null;
  return v;
}

/** 같은 키워드 판정(DB `keyword_norm` = lower(btrim(keyword)) 와 같음) */
export function communityKeywordAlertKey(keyword: string): string {
  return keyword.trim().toLowerCase();
}

/** 예전 기기 저장(localStorage) 키 — 로그인 회원 첫 실행 때 서버로 1회 옮기고 지운다 */
export const COMMUNITY_KEYWORD_ALERT_LEGACY_LOCAL_KEY = "philife:interest-tags:";

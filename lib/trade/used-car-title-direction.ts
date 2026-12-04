/**
 * 중고차 글 제목 머리말(「삽니다 · 」「팝니다 · 」) — 글쓰기가 거래 방향을 제목 앞에 붙여 저장한 값.
 * 상세 헤더는 아래 구분 뱃지와 겹치지 않게 빼고, 게시물 번역은 원문 언어 판정·번역 전에 뺀다(번역문에 방향이 두 번 나오지 않게).
 * 글자는 i18n SSOT §1 에 따라 \u 표기.
 */
/** 글쓰기 카탈로그 `trade_write_auto_title_buy/sell` 의 ko·en 머리말 둘 다 (읽기 감사 2026-12-05 결함 8 — 영어로 쓴 글은 「Selling · 」가 남았다) */
const USED_CAR_DIRECTION_PREFIX_RE = /^(삽니다|팝니다|Buying|Selling)\s*·\s*/u;

/** 머리말을 뺀 제목. 빼면 비는 제목은 원문 그대로 */
export function stripUsedCarTradeDirectionPrefix(title: string): string {
  const t = title.trim();
  const stripped = t.replace(USED_CAR_DIRECTION_PREFIX_RE, "").trim();
  return stripped || t;
}

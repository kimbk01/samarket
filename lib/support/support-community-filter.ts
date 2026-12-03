/**
 * 커뮤니티 문의·이의신청 필터 (커뮤니티 Admin 설계 §C-16 · §F-4 · C-23).
 * 같은 `support_cases` 를 걸러 보는 화면 — 별도 테이블·중복 처리 없음.
 * 카테고리 그룹(SUPPORT_CATEGORY_GROUPS)은 카테고리마다 정확히 1그룹이라 커뮤니티는
 * 「참조 유형 + 카테고리」 교차 필터로 둔다. 클라이언트·서버 공용 (상수·순수 함수만).
 */

/** 커뮤니티 전용 참조 유형 */
export const SUPPORT_COMMUNITY_REFERENCE_TYPES = [
  "COMMUNITY_POST",
  "COMMUNITY_COMMENT",
  "COMMUNITY_REPORT",
  "COMMUNITY_SANCTION",
] as const;

export type SupportCommunityReferenceType = (typeof SUPPORT_COMMUNITY_REFERENCE_TYPES)[number];

/**
 * 커뮤니티 워크스페이스에서 함께 보는 참조 유형 (참조 고르기·표시용) — 범위 판정은 `service_domain` 칸으로 한다
 * (충전·홍보 주문 참조는 그 신청·주문의 서비스 구분을 DB 트리거가 옮겨 적음 · 20271202250200).
 */
export const SUPPORT_COMMUNITY_RELATED_REFERENCE_TYPES = [
  ...SUPPORT_COMMUNITY_REFERENCE_TYPES,
  "POINT_CHARGE_REQUEST",
  "POINT_PROMOTION_ORDER",
] as const;

/** 신고 카테고리 (이의신청 판정에서 제외하는 값) */
export const SUPPORT_COMMUNITY_CATEGORIES = ["REPORT"] as const;

/** 이의신청: 제재 참조 전부 + 게시물·댓글 참조 중 신고 카테고리가 아닌 것 */
export const SUPPORT_APPEAL_SANCTION_REFERENCE_TYPES = ["COMMUNITY_SANCTION"] as const;
export const SUPPORT_APPEAL_CONTENT_REFERENCE_TYPES = ["COMMUNITY_POST", "COMMUNITY_COMMENT"] as const;

export type SupportCaseScope = "community" | "trade" | null;
export type SupportCaseKind = "appeal" | null;

/** `?group=community|trade` (대소문자 무시). 다른 값은 null — 기존 카테고리 그룹 처리 그대로. */
export function parseSupportCaseScope(raw: string | null | undefined): SupportCaseScope {
  const v = String(raw ?? "").trim().toLowerCase();
  return v === "community" ? "community" : v === "trade" ? "trade" : null;
}

/**
 * 거래 문의 범위 (거래 Admin 설계 v2 §G-4 · D-29) — 같은 support_cases 를 거래 참조로 거른다.
 * 홍보 주문 참조(POINT_PROMOTION_ORDER)는 거래·커뮤니티 공용 유형이라 주문 도메인으로 나눈다
 * — 도메인 판정은 DB 계산 열 `support_case_promotion_domain` (20270601190000) 하나로 한다
 * (주문 id 를 미리 모아 `in(...)` 으로 거르던 500건 상한 경로 제거).
 */
export const SUPPORT_TRADE_REFERENCE_TYPES = ["TRADE_POST", "TRADE_CHAT_ROOM", "TRADE_SANCTION"] as const;
export const SUPPORT_TRADE_APPEAL_REFERENCE_TYPES = ["TRADE_SANCTION"] as const;
/** 거래 문의 카테고리 (참조 없이 고객센터에서 고른 거래 문의도 포함) */
export const SUPPORT_TRADE_CATEGORY = "TRADE";
/** 거래 문의 카테고리의 이의신청 세부 유형 */
export const SUPPORT_TRADE_APPEAL_ISSUE_TYPE = "TRADE_RESTRICTION_APPEAL";
/** support_cases 계산 열 — 참조한 홍보 주문의 도메인(trade·community), 홍보 주문 참조가 아니면 null */
export const SUPPORT_CASE_PROMOTION_DOMAIN_COLUMN = "support_case_promotion_domain";

export function supportTradeScopeOrFilter(): string {
  return [
    `reference_type.in.(${SUPPORT_TRADE_REFERENCE_TYPES.join(",")})`,
    `category.eq.${SUPPORT_TRADE_CATEGORY}`,
    `${SUPPORT_CASE_PROMOTION_DOMAIN_COLUMN}.eq.trade`,
  ].join(",");
}

/**
 * 거래 이의신청: 거래 제재 참조 + 「거래 제한 이의신청」 세부 유형
 * + 거래글 참조 중 신고·일반 거래 문의가 아닌 것 (계정·기타로 들어온 숨김·삭제 이의)
 */
export function supportTradeAppealOrFilter(): string {
  return [
    `reference_type.in.(${SUPPORT_TRADE_APPEAL_REFERENCE_TYPES.join(",")})`,
    `issue_type.eq.${SUPPORT_TRADE_APPEAL_ISSUE_TYPE}`,
    `and(reference_type.eq.TRADE_POST,category.not.in.(${SUPPORT_COMMUNITY_CATEGORIES[0]},${SUPPORT_TRADE_CATEGORY}))`,
  ].join(",");
}

/** 메모리 판정 — 위 or() 식과 같은 규칙 (`promotion_domain` = 계산 열 support_case_promotion_domain 값) */
export function isSupportCaseInTradeScope(c: {
  category?: string | null;
  reference_type?: string | null;
  promotion_domain?: string | null;
}): boolean {
  const ref = String(c.reference_type ?? "");
  if (String(c.category ?? "") === SUPPORT_TRADE_CATEGORY) return true;
  if ((SUPPORT_TRADE_REFERENCE_TYPES as readonly string[]).includes(ref)) return true;
  return c.promotion_domain === "trade";
}

/** `?type=appeal` → "appeal" */
export function parseSupportCaseKind(raw: string | null | undefined): SupportCaseKind {
  return String(raw ?? "").trim().toLowerCase() === "appeal" ? "appeal" : null;
}

/** 문의 처리(PATCH) 범위 값 — `?scope=community` 면 서버가 `service_domain = 'community'` 문의만 처리 (그 외 403 out_of_scope) */
export const SUPPORT_CASE_SCOPE_COMMUNITY = "community";

/** PATCH 범위 파싱 — `community` 만 인정, 그 외·없음 = null(공통 화면 동작 그대로) */
export function parseSupportCasePatchScope(raw: unknown): "community" | null {
  return String(raw ?? "").trim().toLowerCase() === SUPPORT_CASE_SCOPE_COMMUNITY ? "community" : null;
}

/** support_cases 서비스 구분 칸 (트리거가 채움 · 마이그레이션 20271202250200) */
export const SUPPORT_CASE_SERVICE_DOMAIN_COLUMN = "service_domain";

/**
 * PostgREST `or()` 식 — 정보 공유(커뮤니티) 범위 = `service_domain = 'community'` 하나 (정보 공유 5단계 B · 설계 D4).
 * 칸은 DB 트리거가 참조로 정한다: 커뮤니티 참조 · 정보 공유 시트에서 시작한 충전 · 커뮤니티 홍보 주문.
 * (예전 추정식: 충전 문의 전부·참조 없는 신고 전부가 섞였다 — 없앰.)
 */
export function supportCommunityScopeOrFilter(): string {
  return `${SUPPORT_CASE_SERVICE_DOMAIN_COLUMN}.eq.community`;
}

/** PostgREST `or()` 식 — 이의신청 */
export function supportAppealOrFilter(): string {
  return [
    `reference_type.in.(${SUPPORT_APPEAL_SANCTION_REFERENCE_TYPES.join(",")})`,
    `and(reference_type.in.(${SUPPORT_APPEAL_CONTENT_REFERENCE_TYPES.join(",")}),category.neq.${SUPPORT_COMMUNITY_CATEGORIES[0]})`,
  ].join(",");
}

/**
 * G-07 (감사 2026-10-30) — 중앙 고객지원 `?type=appeal`(도메인 범위 없음) = 전 도메인 이의신청.
 * 커뮤니티 이의신청 ∪ 거래 이의신청 (같은 support_cases · 같은 판정식을 합친 것뿐, 새 데이터 없음).
 */
/** 어드민 감사 5단계 G7 — 서비스 범위 밖 이의신청 참조 (계정 정지 · 모임 제재). 중앙 고객지원 「이의신청」 보기에만 */
export const SUPPORT_PLATFORM_APPEAL_REFERENCE_TYPES = ["ACCOUNT_MODERATION", "MOIM_SANCTION"] as const;

export function supportAllDomainAppealOrFilter(): string {
  return [
    supportAppealOrFilter(),
    supportTradeAppealOrFilter(),
    `reference_type.in.(${SUPPORT_PLATFORM_APPEAL_REFERENCE_TYPES.join(",")})`,
  ].join(",");
}

/** 메모리 판정 (테스트·상세 범위 검사용) — 위 or() 식과 같은 규칙 */
export function isSupportCaseInCommunityScope(c: { service_domain?: string | null }): boolean {
  return c.service_domain === "community";
}

export function isSupportCaseAppeal(c: { category?: string | null; reference_type?: string | null }): boolean {
  const ref = String(c.reference_type ?? "");
  if ((SUPPORT_APPEAL_SANCTION_REFERENCE_TYPES as readonly string[]).includes(ref)) return true;
  return (
    (SUPPORT_APPEAL_CONTENT_REFERENCE_TYPES as readonly string[]).includes(ref) &&
    String(c.category ?? "") !== SUPPORT_COMMUNITY_CATEGORIES[0]
  );
}

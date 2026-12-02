/**
 * 관리자 포인트 충전 신청 범위 (정보 공유 5단계 B · 설계 D6) — 클라이언트·서버 공용 (순수 함수만).
 * 범위판(정보 공유 › 포인트 › 충전 신청)은 목록·상세·처리 API 에 `?scope=community` 를 붙인다.
 * 서버는 그때 `point_charge_requests.service_domain = 'community'` 인 신청만 보여 주고 처리한다(그 외 403 `out_of_scope`).
 * 범위가 없으면 공통 화면 동작 그대로(전체).
 */
export const POINT_CHARGE_ADMIN_SCOPE_COMMUNITY = "community";

/** `community` 만 인정 — 그 외·없음 = null */
export function parsePointChargeAdminScope(raw: unknown): "community" | null {
  return typeof raw === "string" && raw.trim().toLowerCase() === POINT_CHARGE_ADMIN_SCOPE_COMMUNITY ? "community" : null;
}

/** 범위가 맞는지 — 범위 없음 = 항상 통과, community = 신청 서비스 구분이 community 일 때만 */
export function isPointChargeInAdminScope(
  scope: "community" | null,
  row: { service_domain?: string | null } | null | undefined
): boolean {
  if (!scope) return true;
  return row?.service_domain === scope;
}

/** 주소에 범위 쿼리 붙이기 (범위 없음 = 주소 그대로) */
export function withPointChargeAdminScope(url: string, scope: "community" | null | undefined): string {
  if (!scope) return url;
  return `${url}${url.includes("?") ? "&" : "?"}scope=${scope}`;
}

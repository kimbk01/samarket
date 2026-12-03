/**
 * 관리자 포인트 충전 신청 범위 (정보 공유 5단계 B · 설계 D6) — 클라이언트·서버 공용 (순수 함수만).
 * 범위판(정보 공유 › 포인트 › 충전 신청 · 어드민 감사 6단계부터 마켓 › 포인트 › 충전 신청)은 목록·상세·처리 API 에
 * `?scope=community|trade` 를 붙인다. 서버는 그때 `point_charge_requests.service_domain = <범위>` 인 신청만 보여 주고 처리한다
 * (그 외 403 `out_of_scope`). 범위가 없으면 공통 화면 동작 그대로(전체).
 * 권한은 범위와 상관없이 원래 point 키 — `community` 키는 community 범위에서만 인정된다(`scopedPermissionVerdict`).
 */
export const POINT_CHARGE_ADMIN_SCOPE_COMMUNITY = "community";

/** 충전 범위 값 = 충전을 시작한 서비스 값(service_domain CHECK) 과 같다 */
export const POINT_CHARGE_ADMIN_SCOPES = ["community", "trade"] as const;
export type PointChargeAdminScope = (typeof POINT_CHARGE_ADMIN_SCOPES)[number];

/** `community`·`trade` 만 인정 — 그 외·없음 = null */
export function parsePointChargeAdminScope(raw: unknown): PointChargeAdminScope | null {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (POINT_CHARGE_ADMIN_SCOPES as readonly string[]).includes(v) ? (v as PointChargeAdminScope) : null;
}

/** 범위가 맞는지 — 범위 없음 = 항상 통과, 범위 = 신청 서비스 구분이 그 범위일 때만 */
export function isPointChargeInAdminScope(
  scope: PointChargeAdminScope | null,
  row: { service_domain?: string | null } | null | undefined
): boolean {
  if (!scope) return true;
  return row?.service_domain === scope;
}

/** 주소에 범위 쿼리 붙이기 (범위 없음 = 주소 그대로) */
export function withPointChargeAdminScope(url: string, scope: PointChargeAdminScope | null | undefined): string {
  if (!scope) return url;
  return `${url}${url.includes("?") ? "&" : "?"}scope=${scope}`;
}

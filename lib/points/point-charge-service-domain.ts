/**
 * 포인트 충전을 시작한 서비스 (정보 공유 5단계 B · 설계 D6) — 클라이언트·서버 공용 (순수 함수만).
 * 포인트 지갑은 하나다. 충전 신청이 「정보 공유」인 것은 회원이 정보 공유 상위노출 시트에서 충전으로 넘어왔을 때뿐이고,
 * 「거래」는 같은 시트의 거래 쪽에서 넘어왔을 때뿐이다. 그 외(마이페이지·고객센터 충전 등)와 기존 신청은 null(모름).
 * DB: point_charge_requests.service_domain CHECK ('community','trade') (20271202250200).
 */
export const POINT_CHARGE_SERVICE_DOMAINS = ["community", "trade"] as const;
export type PointChargeServiceDomain = (typeof POINT_CHARGE_SERVICE_DOMAINS)[number];

/** 충전 화면 주소의 서비스 구분 쿼리 이름 (`/mypage/points/charge?domain=community`) */
export const POINT_CHARGE_DOMAIN_QUERY = "domain";

/** 허용 목록(community·trade)만 — 그 외·빈 값은 null */
export function parsePointChargeServiceDomain(raw: unknown): PointChargeServiceDomain | null {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (POINT_CHARGE_SERVICE_DOMAINS as readonly string[]).includes(v) ? (v as PointChargeServiceDomain) : null;
}

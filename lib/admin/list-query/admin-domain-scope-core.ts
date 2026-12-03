/**
 * 도메인 거름 URL 키·값 정규화만 (문구 없음) — 회원 화면 묶음에 실려도 어드민 문구 키를 끌고 오지 않게
 * `admin-domain-scope.ts`(라벨 포함)에서 분리했다 (어드민 감사 5단계 · 2026-12-03).
 */
export const ADMIN_DOMAIN_SCOPE_QUERY_KEY = "domain" as const;

export const ADMIN_DOMAIN_SCOPES = ["delivery", "trade", "community"] as const;
export type AdminDomainScope = (typeof ADMIN_DOMAIN_SCOPES)[number];

/** 허용 밖 값·빈 값 → "" (전체). */
export function normalizeAdminDomainScope(raw: unknown): AdminDomainScope | "" {
  const v = String(raw ?? "").trim().toLowerCase();
  return (ADMIN_DOMAIN_SCOPES as readonly string[]).includes(v) ? (v as AdminDomainScope) : "";
}

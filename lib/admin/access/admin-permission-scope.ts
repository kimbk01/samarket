/**
 * 범위 권한 (정보 공유 어드민 5단계 D7 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D7 · §5-1 원칙 2 · §6 「커뮤니티 범위 권한」).
 *
 * 권한 키 `community`(정보 공유 운영)만 가진 관리자는 정보 공유(`/admin/community/**`) 안 모든 일을 한다 —
 * 공통 기능 범위판(광고·포인트·충전·고객지원·알림·이벤트·회원 조치)도 포함하되 **범위가 정보 공유일 때만**.
 * - 서버: 범위판이 보낸 `scope=community` 를 route 가 읽고, 그 같은 값으로 범위 밖 대상을 403 `out_of_scope` 로 거부한다.
 *   권한 판정은 그 값을 받아 `community` 키를 인정한다 → `community` 키로 통과했다면 반드시 범위 검사가 scope=community 로 돌았다.
 *   범위가 없으면(공통 화면) `community` 키는 아무것도 열지 않는다.
 * - 화면: `/admin/community/**` 경로는 `community` 키로 열리고, 그 안에서 쓰는 공통 부품의 쓰기 판정도 같은 키를 인정한다.
 *   공통 화면(정보 공유 밖)은 그대로 닫힌다.
 * Client-safe (서버 모듈 import 없음).
 */
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

export const COMMUNITY_SCOPE_PERMISSION_KEY = "community" as const satisfies AdminPermissionKey;

/** 범위 — 지금은 정보 공유 하나 */
export type AdminPermissionScope = "community";

/** `community` 만 인정 — 그 밖·없음 = null (범위 없음) */
export function parseAdminPermissionScope(raw: unknown): AdminPermissionScope | null {
  return typeof raw === "string" && raw.trim().toLowerCase() === "community" ? "community" : null;
}

/** 정보 공유 어드민 경로인지 (`/admin/community` 와 그 아래 — `/admin/community-reports` 같은 다른 경로는 아님) */
export function isCommunityScopeAdminPath(pathname: string | null | undefined): boolean {
  const p = String(pathname ?? "").split(/[?#]/)[0]!.replace(/\/+$/, "");
  return p === "/admin/community" || p.startsWith("/admin/community/");
}

export function hasCommunityScopePermission(permissions: readonly string[] | null | undefined): boolean {
  return (permissions ?? []).includes(COMMUNITY_SCOPE_PERMISSION_KEY);
}

/** 권한 키 판정 — 단일 정의 `adminPermissionKeyAllowed` */
function keyAllowed(permissions: readonly string[], key: AdminPermissionKey): boolean {
  return adminPermissionKeyAllowed(permissions, key);
}

/**
 * 범위 권한 판정 — "key"(원래 키·최고관리자) · "community_scope"(범위가 정보 공유이고 `community` 키) · null(거부).
 */
export function scopedPermissionVerdict(
  actor: { isSuperAdmin: boolean; permissions: readonly string[] | null | undefined },
  key: AdminPermissionKey,
  // 어드민 감사 6단계: 마켓·배달 범위판 값(trade·delivery)도 받지만 community 키는 정보 공유 범위에서만 인정 (권한이 넓어지지 않음)
  scope: AdminPermissionScope | string | null | undefined
): "key" | "community_scope" | null {
  if (actor.isSuperAdmin) return "key";
  const perms = actor.permissions ?? [];
  if (keyAllowed(perms, key)) return "key";
  if (scope === "community" && hasCommunityScopePermission(perms)) return "community_scope";
  return null;
}

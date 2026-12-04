/**
 * 범위 권한 서버 가드 (정보 공유 5단계 D7 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D7 · §5-1 원칙 2).
 * 클라이언트에서 import 금지.
 *
 * - 최고관리자 또는 원래 키(`requireAdminPermission(key)`) → 통과 (`via: "key"`)
 * - 아니면 `scope === "community"` 이고 `community`(정보 공유 운영) 키 → 통과 (`via: "community_scope"`)
 * - 그 밖 → 원래 키 가드의 403 forbidden_permission 그대로
 *
 * 불변식: `scope` 는 route 가 범위 밖 대상을 거부(403 out_of_scope)할 때 쓰는 **같은 값**이어야 한다.
 * 그래서 `community` 키로 통과했다면 범위 검사가 반드시 scope=community 로 돈다 (범위 없음 → 403).
 * 목록 조회는 `via === "community_scope"` 면 범위 필터가 이미 강제된 상태다(범위 없이는 통과하지 못하므로).
 *
 * `scope` 는 값 또는 늦게 읽는 함수(대상 행에서 범위를 읽어야 하는 경우 — 예: 알림 캠페인 service_domain).
 * 함수는 원래 키가 없고 `community` 키가 있는 관리자일 때만 부른다(그 밖의 요청은 추가 조회 없음).
 */
import "server-only";
import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import {
  gateAdminActorPermission,
  requireAdminApiActor,
  requireAdminPermission,
  type AdminApiActor,
} from "@/lib/admin/require-admin-permission";
import {
  hasCommunityScopePermission,
  scopedPermissionVerdict,
  type AdminPermissionScope,
} from "@/lib/admin/access/admin-permission-scope";
import { currentAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";

export type AdminPermissionInScopeGate =
  | { ok: true; actor: AdminApiActor; sb: SupabaseClient; via: "key" | "community_scope" }
  | { ok: false; response: NextResponse };

/**
 * 범위 값 — 어드민 감사 6단계부터 광고 범위판 값(trade·delivery)도 그대로 넘긴다.
 * `community` 키는 `community` 범위에서만 인정되고(`scopedPermissionVerdict`), 그 밖 범위는 원래 키 판정 그대로다.
 */
export type AdminPermissionScopeInput =
  | AdminPermissionScope
  | string
  | null
  | undefined
  | (() => Promise<AdminPermissionScope | string | null>);

export async function requireAdminPermissionInScope(
  key: AdminPermissionKey,
  scope: AdminPermissionScopeInput
): Promise<AdminPermissionInScopeGate> {
  const byKey = await requireAdminPermission(key);
  if (byKey.ok) {
    // 바깥 범위 문맥(`runWithAdminPermissionScope`) 안에서 `community` 키로 통과한 경우만 community_scope — 그 밖은 원래 키
    const viaContext =
      currentAdminPermissionScope() === "community" && scopedPermissionVerdict(byKey.actor, key, null) !== "key";
    return { ...byKey, via: viaContext ? "community_scope" : "key" };
  }
  // 범위가 없거나 권한 거부가 아닌 실패(로그인·관리자 아님·정지 등)는 그대로
  if (!scope || byKey.response.status !== 403) return byKey;
  const base = await requireAdminApiActor();
  if (!base.ok || !hasCommunityScopePermission(base.actor.permissions)) return byKey;
  const resolved = typeof scope === "function" ? await scope() : scope;
  if (scopedPermissionVerdict(base.actor, key, resolved) !== "community_scope") return byKey;
  return { ...base, via: "community_scope" };
}

/**
 * `requireAdminPermissionInScope` 와 같은 판정을 이미 확인한 관리자(`requireAdminFirst`)에 — 관리자 재조회 없음
 * (재감사 v2 §4-8 공통 처리기 틀: 관리자 확인 → 본문 검사 → 키·범위 판정).
 */
export async function gateAdminActorPermissionInScope(
  base: { ok: true; actor: AdminApiActor; sb: SupabaseClient },
  key: AdminPermissionKey,
  scope: AdminPermissionScopeInput
): Promise<AdminPermissionInScopeGate> {
  const byKey = gateAdminActorPermission(base, key);
  if (byKey.ok) {
    const viaContext =
      currentAdminPermissionScope() === "community" && scopedPermissionVerdict(byKey.actor, key, null) !== "key";
    return { ...byKey, via: viaContext ? "community_scope" : "key" };
  }
  if (!scope || !hasCommunityScopePermission(base.actor.permissions)) return byKey;
  const resolved = typeof scope === "function" ? await scope() : scope;
  if (scopedPermissionVerdict(base.actor, key, resolved) !== "community_scope") return byKey;
  return { ...base, via: "community_scope" };
}

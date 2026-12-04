import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { isPrivilegedAdminRole, normalizeAdminRole } from "@/lib/auth/admin-policy";
import { isSuspendedMemberAccount } from "@/lib/auth/member-account-state";
import type { ProfileRow } from "@/lib/profile/types";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import {
  isAdminStaffPermissionsSchemaError,
  isSuperAdminRole,
  loadEffectiveStaffPermissions,
  permissionKeyAllowed,
} from "@/lib/admin/admin-user-server";
import { scopedPermissionVerdict } from "@/lib/admin/access/admin-permission-scope";
import { currentAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";

export type AdminApiActor = {
  userId: string;
  profile: ProfileRow;
  role: string;
  permissions: AdminPermissionKey[];
  isSuperAdmin: boolean;
};

function createServiceClient(): SupabaseClient | null {
  const env = requireSupabaseEnv({ requireServiceKey: true });
  if (!env.ok) return null;
  return createClient(env.url, env.serviceKey, { auth: { persistSession: false } });
}

type AdminApiUserOk = Extract<Awaited<ReturnType<typeof requireAdminApiUser>>, { ok: true }>;
type AdminActorResult = { ok: true; actor: AdminApiActor; sb: SupabaseClient } | { ok: false; response: NextResponse };

export async function requireAdminApiActor(): Promise<AdminActorResult> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin;
  return adminActorFromApiUser(admin);
}

/**
 * 이미 통과한 `requireAdminApiUser` 결과로 운영자 권한을 만든다 — 같은 요청에서 로그인·운영자 확인을 다시 돌지 않는다
 * (알림 1단계 재감사 2026-12-02: 시험 푸시·시험 발송이 본인 외 회원일 때 권한 확인을 두 번 하던 것).
 */
export async function adminActorFromApiUser(admin: AdminApiUserOk): Promise<AdminActorResult> {
  // 같은 요청에서 requireAdminApiUser 가 읽은 profile·membership 을 그대로 쓴다 (재조회 없음).
  const { profile, membership } = admin;

  const sb = createServiceClient();
  if (!sb) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "service_role_missing" }, { status: 500 }),
    };
  }

  // Application authority: active admin_memberships ONLY (requireAdmin 이 같은 판정식으로 통과시킨 행)
  const effectiveRole = normalizeAdminRole(membership.role);
  if (!effectiveRole || !isPrivilegedAdminRole(effectiveRole)) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "admin_only" }, { status: 403 }),
    };
  }
  const isSuperAdmin = isSuperAdminRole(effectiveRole);
  // AD-07 (Owner 결정 §5.4): 정지(suspended) 운영자는 모든 관리자 API 차단 — 최고관리자는 잠김 방지를 위해 제외.
  // 판정은 거래 가드(`requireTradeAdmin`)와 같은 `isSuspendedMemberAccount(profile)`.
  if (!isSuperAdmin && isSuspendedMemberAccount(profile)) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "admin_actor_suspended" }, { status: 403 }),
    };
  }
  // R6-A2: tier authority = admin_memberships.admin_tier only (no profile-column fallback).
  // NULL tier → loadEffectiveStaffPermissions / adminTierToUiRole canonical default (operator).
  const adminTier = membership?.admin_tier ?? null;

  let permissions: AdminPermissionKey[];
  try {
    permissions = await loadEffectiveStaffPermissions(
      sb,
      admin.userId,
      effectiveRole,
      adminTier
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    // v4 W1 API-12: 내부 오류 원문(detail)은 서버 로그만 — 응답은 고정 코드.
    console.error("[requireAdminApiActor] staff permissions load failed", detail);
    // SCHEMA ERROR ≠ valid empty — do not absorb into [] / tier-default.
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: isAdminStaffPermissionsSchemaError(detail)
            ? "admin_permissions_schema_error"
            : "admin_permissions_load_failed",
        },
        { status: 500 }
      ),
    };
  }

  return {
    ok: true,
    actor: {
      userId: admin.userId,
      profile,
      role: effectiveRole,
      permissions,
      isSuperAdmin,
    },
    sb,
  };
}

export async function requireAdminPermission(key: AdminPermissionKey): Promise<AdminActorResult> {
  return gateAdminPermission(await requireAdminApiActor(), key);
}

/** `requireAdminApiUser` 를 이미 통과한 요청에서 권한 하나만 더 본다(로그인·운영자 재확인 없음). */
export async function requireAdminPermissionForApiUser(
  admin: AdminApiUserOk,
  key: AdminPermissionKey
): Promise<AdminActorResult> {
  return gateAdminPermission(await adminActorFromApiUser(admin), key);
}

/**
 * 이미 확인한 관리자(`requireAdminFirst` = `requireAdminApiActor`)에 키 하나를 판정 — 재조회 없음 (재감사 v2 §4-8 공통 처리기 틀).
 * 판정·응답은 `requireAdminPermission(key)` 와 같다.
 */
export function gateAdminActorPermission(base: AdminActorResult, key: AdminPermissionKey): AdminActorResult {
  return gateAdminPermission(base, key);
}

function gateAdminPermission(base: AdminActorResult, key: AdminPermissionKey): AdminActorResult {
  if (!base.ok) return base;

  if (base.actor.isSuperAdmin) return base;

  const { actor } = base;
  const allowed = permissionKeyAllowed(actor.permissions, key);
  if (!allowed) {
    // 정보 공유 5단계 D7: 바깥 route 가 범위(scope=community) 검사를 하고 감싼 문맥(`runWithAdminPermissionScope`) 안이면
    // `community` 키도 인정 — 광고 조치가 다시 부르는 기존 처리기용. 문맥 밖에서는 `community` 키가 아무것도 열지 않는다.
    if (scopedPermissionVerdict(actor, key, currentAdminPermissionScope()) === "community_scope") return base;
    return forbiddenPermission(key);
  }
  return base;
}

function forbiddenPermission(key: AdminPermissionKey): { ok: false; response: NextResponse } {
  return {
    ok: false,
    response: NextResponse.json({ ok: false, error: "forbidden_permission", permission: key }, { status: 403 }),
  };
}

export async function requireSuperAdmin(): Promise<
  | { ok: true; actor: AdminApiActor; sb: SupabaseClient }
  | { ok: false; response: NextResponse }
> {
  const base = await requireAdminApiActor();
  if (!base.ok) return base;
  if (!base.actor.isSuperAdmin) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "super_admin_only" }, { status: 403 }),
    };
  }
  return base;
}

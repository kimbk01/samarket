import { releaseSupportAssignmentsIfNoSupportPermission } from "@/lib/support/support-assignee-permission-sync";
import { NextRequest, NextResponse } from "next/server";
import { checkAdminSetPassword, mapSupabaseWeakPasswordError } from "@/lib/auth/admin-set-password-policy";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { ensureManualLoginEmailAligned } from "@/lib/auth/manual-member-login-credential";
import {
  isSuperAdminRole,
  loadStaffPermissionKeys,
  replaceStaffPermissions,
  uiRoleToAdminTier,
} from "@/lib/admin/admin-user-server";
import {
  resolveEffectiveAdminRole,
  revokeActiveAdminMembership,
  upsertActiveAdminMembership,
} from "@/lib/admin/admin-membership";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import type { AdminRole } from "@/lib/admin-menu-config";
import { isPrivilegedAdminRole } from "@/lib/auth/admin-policy";
import { invalidateTradeSellerPublicSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  const staffId = id?.trim();
  if (!staffId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: {
    displayName?: string;
    role?: AdminRole;
    permissions?: AdminPermissionKey[];
    disabled?: boolean;
    password?: string;
    /** 운영자 해제 사유 (재감사 v2 §4-7 — 고정 문자열 대신 입력 사유) */
    reason?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const disableReason = body.disabled === true ? parseAdminReason(body.reason) : null;
  if (body.disabled === true && !disableReason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const { sb, actor } = gate;
  const { data: profile, error: profileErr } = await sb
    .from("profiles")
    .select("id, role, nickname")
    .eq("id", staffId)
    .maybeSingle();
  if (profileErr) {
    return internalErrorResponse("save_failed", "[/api/admin/staff/[id] PATCH]", profileErr);
  }
  if (!profile) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const profileRoleRaw = (profile as { role?: string }).role ?? null;
  void profileRoleRaw;
  const effectiveRole = await resolveEffectiveAdminRole(sb, staffId).catch(() => null);
  if (!effectiveRole || !isPrivilegedAdminRole(effectiveRole)) {
    return NextResponse.json({ ok: false, error: "not_staff" }, { status: 400 });
  }
  if (isSuperAdminRole(effectiveRole) && body.role && body.role !== "master") {
    return NextResponse.json({ ok: false, error: "cannot_demote_super_admin" }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  if (body.displayName !== undefined) {
    const name = String(body.displayName).trim();
    patch.nickname = name;
    patch.display_name = name;
  }
  // 고객 문의 남은 위험 ⑤ (6차 재감사 1): 등급·권한을 바꿨으면 — 중간에 return·오류가 나도 — 끝에 **현재 권한**으로 한 번 판정해
  // 고객지원 권한이 없으면 담당 문의를 미배정으로.
  let privilegeChanged = false;
  try {
    if (body.role && !isSuperAdminRole(effectiveRole)) {
      if (body.role === "master") {
        return NextResponse.json({ ok: false, error: "cannot_promote_to_super_admin" }, { status: 400 });
      }
      await upsertActiveAdminMembership(sb, {
        userId: staffId,
        role: "admin",
        adminTier: uiRoleToAdminTier(body.role),
        grantedBy: actor.userId,
      });
      privilegeChanged = true;
    }
    if (body.disabled === true) {
      if (staffId === actor.userId) {
        return NextResponse.json({ ok: false, error: "self_mutation_forbidden" }, { status: 403 });
      }
      if (isSuperAdminRole(effectiveRole)) {
        return NextResponse.json({ ok: false, error: "cannot_disable_super_admin" }, { status: 403 });
      }
      const revoked = await revokeActiveAdminMembership(sb, {
        userId: staffId,
        revokedBy: actor.userId,
        reason: disableReason ?? "",
      });
      if (!revoked.ok && revoked.error !== "not_admin") {
        return adminErrorResponse(revoked.error, 400);
      }
      // R6-B: privilege revoke only — do not withdraw the member profile.
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: actor.userId,
        target_type: "staff",
        target_id: staffId,
        action: "revoke_admin_privilege",
        after_json: {
          membership_revoked: revoked.ok,
          axis: "staff_privilege",
          lifecycle_unchanged: true,
          via: "staff_patch_disabled",
          reason: disableReason,
        },
      });
    }
    // disabled=false does not re-grant membership or mutate profile lifecycle.

    if (Object.keys(patch).length > 0) {
      const { error: updateErr } = await sb.from("profiles").update(patch).eq("id", staffId);
      if (updateErr) {
        return internalErrorResponse("save_failed", "[/api/admin/staff/[id] PATCH]", updateErr);
      }
      /** 이름이 바뀌었을 수 있다 — 뒤 단계가 실패해도 거래 상세 판매자 공개 정보 공유 캐시는 지운다 */
      invalidateTradeSellerPublicSharedCache([staffId]);
    }

    if (body.permissions && !isSuperAdminRole(effectiveRole)) {
      privilegeChanged = true; // 저장이 실패(throw)해도 아래 finally 에서 지금 권한으로 판정
      await replaceStaffPermissions(sb, staffId, body.permissions, actor.userId);
    }

    const passwordRaw = body.password;
    const hasPassword = passwordRaw !== undefined && passwordRaw !== null && String(passwordRaw).length > 0;
    if (hasPassword) {
      // Super Admin may reset any staff password (operator/manager/master), including other SA.
      // Non-SA actors cannot reset a Super Admin password.
      if (isSuperAdminRole(effectiveRole) && !actor.isSuperAdmin) {
        return NextResponse.json({ ok: false, error: "forbidden_super_admin_target" }, { status: 403 });
      }
      const pwd = String(passwordRaw);
      const passwordRule = checkAdminSetPassword(pwd, "staff");
      if (!passwordRule.ok) {
        return NextResponse.json(
          { ok: false, error: passwordRule.error, errorKey: passwordRule.errorKey },
          { status: 400 },
        );
      }
      const { error: pwdErr } = await sb.auth.admin.updateUserById(staffId, { password: pwd });
      const weakPassword = pwdErr ? mapSupabaseWeakPasswordError(pwdErr) : null;
      if (weakPassword) {
        return NextResponse.json(
          { ok: false, error: weakPassword.error, reasons: weakPassword.reasons, errorKey: weakPassword.errorKey },
          { status: 422 },
        );
      }
      if (pwdErr) {
        /** DB·Auth 원문은 화면에 보내지 않는다(가입 후속 감사) — 서버 로그에만 */
        console.error("[admin/staff] password update failed", pwdErr.message);
        return NextResponse.json(
          { ok: false, error: "password_update_failed" },
          { status: 500 },
        );
      }
      void ensureManualLoginEmailAligned(sb, staffId);
      void appendAuditLog(sb, {
        actor_type: "admin",
        actor_id: actor.userId,
        target_type: "staff",
        target_id: staffId,
        action: "admin_password_reset",
        after_json: { via: "staff_patch" },
      });
    }

    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "staff",
      target_id: staffId,
      action: "update_staff",
      after_json: { ...patch, permissions: body.permissions },
    });

    const permissions = isSuperAdminRole(effectiveRole)
      ? []
      : body.permissions ?? (await loadStaffPermissionKeys(sb, staffId));

    return NextResponse.json({ ok: true, permissions });
  } finally {
    if (privilegeChanged && !isSuperAdminRole(effectiveRole)) {
      await releaseSupportAssignmentsIfNoSupportPermission(sb, { userId: staffId, changedBy: actor.userId });
    }
  }
}

/**
 * R6-B: REMOVE PLATFORM STAFF PRIVILEGE (not member account withdrawal).
 * Revokes active admin_memberships (+ clears admin_staff_permissions via revoke helper).
 * Preserves profiles.status / deleted_at / auth.users / member-owned data.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  // 재감사 v2 §4-7: 권한 제거 사유 = 입력 필수 (예전 고정 문자열 "staff_privilege_removed")
  const deleteBody = (await req.json().catch(() => null)) as { reason?: unknown } | null;
  const removeReason = parseAdminReason(deleteBody?.reason);
  if (!removeReason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const { id } = await context.params;
  const staffId = id?.trim();
  if (!staffId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  const { sb, actor } = gate;
  if (staffId === actor.userId) {
    return NextResponse.json({ ok: false, error: "self_mutation_forbidden" }, { status: 403 });
  }

  const { data: profile } = await sb.from("profiles").select("id, role").eq("id", staffId).maybeSingle();
  if (!profile) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const deleteEffective = await resolveEffectiveAdminRole(sb, staffId).catch(() => null);
  if (isSuperAdminRole(deleteEffective)) {
    return NextResponse.json({ ok: false, error: "cannot_disable_super_admin" }, { status: 403 });
  }

  const revoked = await revokeActiveAdminMembership(sb, {
    userId: staffId,
    revokedBy: actor.userId,
    reason: removeReason,
  });
  if (!revoked.ok && revoked.error === "last_super_admin") {
    return adminErrorResponse(revoked.error, 400);
  }
  if (!revoked.ok && revoked.error === "not_admin") {
    return NextResponse.json({ ok: false, error: "not_staff" }, { status: 400 });
  }
  if (!revoked.ok) {
    return adminErrorResponse(revoked.error, 400);
  }

  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actor.userId,
    target_type: "staff",
    target_id: staffId,
    action: "revoke_admin_privilege",
    after_json: {
      membership_revoked: true,
      axis: "staff_privilege",
      lifecycle_unchanged: true,
      via: "staff_delete",
      reason: removeReason,
    },
  });

  return NextResponse.json({ ok: true, privilege: "member" });
}

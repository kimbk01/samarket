import { releaseSupportAssignmentsIfNoSupportPermission } from "@/lib/support/support-assignee-permission-sync";
import { NextRequest, NextResponse } from "next/server";
import { checkAdminSetPassword, mapSupabaseWeakPasswordError } from "@/lib/auth/admin-set-password-policy";
import { writeMemberMarketingConsent } from "@/lib/legal/marketing-consent.server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  adminTierToUiRole,
  defaultPermissionsForUiRole,
  loadStaffPermissionsMap,
  replaceStaffPermissions,
  resolveEffectiveStaffPermissionsFromStored,
  uiRoleToAdminTier,
} from "@/lib/admin/admin-user-server";
import {
  hasActiveAdminMembershipOrLegacyRole,
  upsertActiveAdminMembership,
} from "@/lib/admin/admin-membership";
import { buildManualMemberAuthEmail } from "@/lib/auth/manual-member-email";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import type { AdminRole } from "@/lib/admin-menu-config";
import { normalizeAdminRole } from "@/lib/auth/admin-policy";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StaffRow = {
  id: string;
  username: string | null;
  email: string | null;
  nickname: string | null;
  display_name: string | null;
  role: string | null;
  status: string | null;
  deleted_at: string | null;
  created_at: string | null;
};

type MembershipLite = {
  user_id: string;
  role: string;
  admin_tier: string | null;
  status: string;
  granted_by: string | null;
  created_at: string | null;
};

function isMissingMembershipTable(message: string | undefined): boolean {
  const m = String(message ?? "").toLowerCase();
  return m.includes("admin_memberships") && (m.includes("does not exist") || m.includes("schema cache"));
}

function mapStaffRow(
  row: StaffRow,
  permissions: AdminPermissionKey[],
  effectiveRole: string | null,
  membership: MembershipLite,
  lastLoginAt: string | null
): {
  id: string;
  loginId: string;
  displayName: string;
  role: AdminRole;
  permissions: AdminPermissionKey[];
  adminTier: string | null;
  status: string;
  createdAt: string;
  createdBy?: string;
  lastLoginAt?: string;
  disabled: boolean;
} {
  const loginId =
    String(row.username ?? "").trim() ||
    String(row.email ?? "").split("@")[0] ||
    row.id;
  const displayName = String(row.nickname ?? row.display_name ?? loginId);
  const uiRole = adminTierToUiRole(membership.admin_tier, effectiveRole);
  return {
    id: row.id,
    loginId,
    displayName,
    role: uiRole,
    permissions,
    adminTier: membership.admin_tier,
    status: membership.status,
    createdAt: membership.created_at ?? row.created_at ?? new Date().toISOString(),
    createdBy: membership.granted_by ?? undefined,
    lastLoginAt: lastLoginAt ?? undefined,
    disabled: Boolean(row.deleted_at) || String(row.status ?? "") === "deleted",
  };
}

async function loadAdminLastSignInMap(
  sb: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  userIds: string[]
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (userIds.length === 0) return out;
  const { data, error } = await sb.rpc("admin_auth_last_sign_in", { p_user_ids: userIds });
  if (error || !Array.isArray(data)) return out;
  for (const row of data as Array<{ user_id?: string | null; last_sign_in_at?: string | null }>) {
    const id = String(row.user_id ?? "").trim();
    if (id) out.set(id, row.last_sign_in_at ?? null);
  }
  return out;
}

export async function GET() {
  /** 어드민 감사 2단계 PM11 (2026-12-03) — 관리자 목록(이메일·권한)은 최고관리자만(화면 /admin/staff 와 같은 규칙) */
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;

  const { sb } = gate;

  // CURRENT: active admin_memberships only (legacy privileged profiles.role alone is not Staff)
  let memberships: MembershipLite[] = [];
  const { data: membershipData, error: membershipErr } = await sb
    .from("admin_memberships")
    .select("user_id, role, admin_tier, status, granted_by, created_at")
    .eq("status", "active");
  if (membershipErr) {
    if (!isMissingMembershipTable(membershipErr.message)) {
      return internalErrorResponse("load_failed", "[/api/admin/staff GET]", membershipErr);
    }
  } else {
    memberships = (membershipData ?? []) as MembershipLite[];
  }
  const membershipByUser = new Map(
    memberships.map((m) => [String(m.user_id), m] as const)
  );
  const membershipUserIds = [...membershipByUser.keys()];

  const byId = new Map<string, StaffRow>();
  if (membershipUserIds.length > 0) {
    const { data: membershipProfiles, error: mpErr } = await sb
      .from("profiles")
      .select("id, username, email, nickname, display_name, role, status, deleted_at, created_at")
      .in("id", membershipUserIds);
    if (mpErr) {
      return internalErrorResponse("load_failed", "[/api/admin/staff GET]", mpErr);
    }
    for (const row of (membershipProfiles ?? []) as StaffRow[]) {
      byId.set(row.id, row);
    }
  }

  const rows = [...byId.values()].sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
  );

  const adminIds = rows
    .filter((row) => {
      const m = membershipByUser.get(row.id);
      const effective = m?.role;
      return effective && normalizeAdminRole(effective) !== "super_admin";
    })
    .map((row) => row.id);
  const permMap = await loadStaffPermissionsMap(sb, adminIds).catch(
    () => new Map<string, AdminPermissionKey[]>()
  );
  /** 재감사 v2 §5-5: 마지막 로그인 = auth.users.last_sign_in_at 을 한 번에 (예전 관리자마다 getUserById — N+1) */
  const lastLoginByUser = await loadAdminLastSignInMap(
    sb,
    rows.map((row) => row.id)
  );
  const staff = rows.map((row) => {
    const m = membershipByUser.get(row.id);
    const effectiveRole = m?.role ?? null;
    const adminTier = m?.admin_tier ?? null;
    const uiRole = adminTierToUiRole(adminTier, effectiveRole);
    const perms =
      normalizeAdminRole(effectiveRole) === "super_admin"
        ? defaultPermissionsForUiRole("master")
        : resolveEffectiveStaffPermissionsFromStored(permMap.get(row.id), uiRole);
    return mapStaffRow(row, perms, effectiveRole, m as MembershipLite, lastLoginByUser.get(row.id) ?? null);
  });

  return NextResponse.json({ ok: true, staff });
}

export async function POST(req: NextRequest) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;

  let body: {
    loginId?: string;
    password?: string;
    displayName?: string;
    role?: string;
    permissions?: AdminPermissionKey[];
    userId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const { sb, actor } = gate;
  const existingUserId = String(body.userId ?? "").trim();

  if (existingUserId) {
    const { data: profile } = await sb
      .from("profiles")
      .select("id, role")
      .eq("id", existingUserId)
      .maybeSingle();
    if (!profile) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    const alreadyAdmin = await hasActiveAdminMembershipOrLegacyRole(
      sb,
      existingUserId,
      (profile as { role?: string }).role
    ).catch(() => false);
    if (alreadyAdmin) {
      return NextResponse.json({ ok: false, error: "already_admin" }, { status: 400 });
    }

    const uiRole = (String(body.role ?? "operator") as AdminRole) || "operator";
    if (uiRole === "master") {
      return NextResponse.json({ ok: false, error: "use_super_admin_promotion" }, { status: 400 });
    }

    const permissions =
      // AD-05: 명시 배열(빈 배열 포함)은 그대로 저장 — 빈 배열 = 권한 키 없음. 생략 시에만 역할 기본 권한.
      Array.isArray(body.permissions)
        ? body.permissions
        : defaultPermissionsForUiRole(uiRole);

    await upsertActiveAdminMembership(sb, {
      userId: existingUserId,
      role: "admin",
      adminTier: uiRoleToAdminTier(uiRole),
      grantedBy: actor.userId,
    });
    await replaceStaffPermissions(sb, existingUserId, permissions, actor.userId);
    // 고객 문의 남은 위험 ⑤: 고객지원 권한이 빠졌으면 담당 문의를 미배정으로
    await releaseSupportAssignmentsIfNoSupportPermission(sb, { userId: existingUserId, changedBy: actor.userId });

    void appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: actor.userId,
      target_type: "staff",
      target_id: existingUserId,
      action: "promote_to_admin",
      after_json: { role: uiRole, permissions, membership: true },
    });

    return NextResponse.json({ ok: true, id: existingUserId });
  }

  const loginId = String(body.loginId ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const displayName = String(body.displayName ?? "").trim() || loginId;
  const uiRole = (String(body.role ?? "operator") as AdminRole) || "operator";

  if (loginId.length < 2) {
    return NextResponse.json({ ok: false, error: "login_id_required" }, { status: 400 });
  }
  const passwordRule = checkAdminSetPassword(password, "staff");
  if (!passwordRule.ok) {
    return NextResponse.json(
      { ok: false, error: passwordRule.error, errorKey: passwordRule.errorKey },
      { status: 400 },
    );
  }
  if (uiRole === "master") {
    return NextResponse.json({ ok: false, error: "cannot_create_super_admin" }, { status: 400 });
  }

  const email = buildManualMemberAuthEmail(loginId);
  const { data: created, error: createErr } = await sb.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { nickname: displayName, username: loginId, login_id: loginId, auth_provider: "admin_manual" },
  } as never);

  const weakPassword = createErr ? mapSupabaseWeakPasswordError(createErr) : null;
  if (weakPassword) {
    return NextResponse.json(
      { ok: false, error: weakPassword.error, reasons: weakPassword.reasons, errorKey: weakPassword.errorKey },
      { status: 422 },
    );
  }
  if (createErr || !created.user) {
    return internalErrorResponse("auth_create_failed", "[/api/admin/staff POST]", createErr);
  }

  const userId = created.user.id;
  const permissions =
    // AD-05: 명시 배열(빈 배열 포함)은 그대로 저장 — 생략 시에만 역할 기본 권한.
    Array.isArray(body.permissions)
      ? body.permissions
      : defaultPermissionsForUiRole(uiRole);

  await sb.from("profiles").upsert({
    id: userId,
    email,
    auth_login_email: email,
    username: loginId,
    nickname: displayName,
    display_name: displayName,
    role: "user",
    is_admin: false,
    member_type: "normal",
    status: "verified_user",
    provider: "manual",
    auth_provider: "admin_manual",
    manual_account_type: "admin",
  });

  // 직원 계정도 가입 동의 화면을 거치지 않는다 → 혜택·이벤트 동의 OFF 기록 (재감사 D-3)
  const marketingRecord = await writeMemberMarketingConsent(sb as never, userId, {
    enabled: false,
    source: "admin_created",
    version: null,
  });
  if (!marketingRecord.ok) {
    console.warn("[admin/staff] marketing consent record failed", { code: marketingRecord.error });
  }

  await upsertActiveAdminMembership(sb, {
    userId,
    role: "admin",
    adminTier: uiRoleToAdminTier(uiRole),
    grantedBy: actor.userId,
  });

  await replaceStaffPermissions(sb, userId, permissions, actor.userId);
  // 고객 문의 남은 위험 ⑤: 고객지원 권한이 빠졌으면 담당 문의를 미배정으로
  await releaseSupportAssignmentsIfNoSupportPermission(sb, { userId: userId, changedBy: actor.userId });

  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actor.userId,
    target_type: "staff",
    target_id: userId,
    action: "create_admin",
    after_json: { loginId, role: uiRole, permissions, membership: true },
  });

  return NextResponse.json({ ok: true, id: userId });
}

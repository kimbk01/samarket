import "server-only";

/**
 * 고객센터 담당자 후보 (어드민 감사 5단계 NS7) — 담당 지정 서버 판정(`adminAssignSupportCase` →
 * `resolveAdminRecipientAuthority` + `authorityAllows(…, "support")`)과 같은 규칙을 **묶음 조회**로 계산한다:
 *   활성 멤버십 1건(같은 사람 활성 행이 둘 이상이면 단건 판정의 maybeSingle 오류와 같게 제외)
 *   → 역할 = 그 행 role (`normalizeAdminRole` · 운영자급 아니면 제외)
 *   → 최고관리자 아니면 프로필 status 정지·차단·탈퇴 제외 (프로필 조회 실패 = 전부 실패 응답 — 넓게 보이지 않음)
 *   → 권한 = `loadEffectiveStaffPermissions` 와 같은 식 (저장 행 없음 = 티어 기본 · 있음 = 저장값) → support 키.
 * 이름 = 프로필 표시 이름(없으면 닉네임). 서버가 지정 때 다시 판정하므로 목록은 고르기용일 뿐이다.
 * 조회 (재감사 2026-12-03 요청 예산): 멤버십 1 + 프로필 1 + 저장 권한 1 = 3회 (관리자 수와 무관 · 예전 관리자당 약 3회).
 * 같은 규칙인지는 시험 `lib/admin/__tests__/admin-audit-s5-reaudit-write.test.ts` 가 단건 판정과 결과를 대조해 고정한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPrivilegedAdminRole, normalizeAdminRole } from "@/lib/auth/admin-policy";
import {
  adminTierToUiRole,
  isSuperAdminRole,
  loadStaffPermissionsMap,
  permissionKeyAllowed,
  resolveEffectiveStaffPermissionsFromStored,
} from "@/lib/admin/admin-user-server";
import { isLoginDeniedMemberAccount, isSuspendedMemberAccount } from "@/lib/auth/member-account-state";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import type { SupportAssigneeCandidate } from "@/lib/support/support-assignee-display";

type MembershipRow = { user_id?: unknown; role?: unknown; admin_tier?: unknown };
type ProfileRow = { id: string; status?: string | null; display_name?: string | null; nickname?: string | null };

export async function listSupportAssigneeCandidates(
  sb: SupabaseClient
): Promise<{ ok: true; assignees: SupportAssigneeCandidate[] } | { ok: false; error: string }> {
  const { data, error } = await sb.from("admin_memberships").select("user_id, role, admin_tier").eq("status", "active");
  if (error) return { ok: false, error: "memberships_load_failed" };

  const byUser = new Map<string, MembershipRow[]>();
  for (const r of (data ?? []) as MembershipRow[]) {
    const uid = String(r.user_id ?? "").trim();
    if (!uid) continue;
    byUser.set(uid, [...(byUser.get(uid) ?? []), r]);
  }
  const members: Array<{ uid: string; role: string; tier: string | null; isSuper: boolean }> = [];
  for (const [uid, rows] of byUser) {
    if (rows.length !== 1) continue;
    const row = rows[0]!;
    const role = normalizeAdminRole(String(row.role ?? ""));
    if (!role || !isPrivilegedAdminRole(role)) continue;
    members.push({
      uid,
      role,
      tier: typeof row.admin_tier === "string" ? row.admin_tier : null,
      isSuper: isSuperAdminRole(role),
    });
  }
  if (!members.length) return { ok: true, assignees: [] };

  const { data: profiles, error: profErr } = await sb
    .from("profiles")
    .select("id, status, display_name, nickname")
    .in(
      "id",
      members.map((m) => m.uid)
    );
  if (profErr) return { ok: false, error: "profiles_load_failed" };
  const profileById = new Map(((profiles ?? []) as ProfileRow[]).map((p) => [String(p.id), p]));

  // 최고관리자는 프로필 상태를 보지 않는다 (단건 판정과 같음)
  const eligible = members.filter((m) => {
    if (m.isSuper) return true;
    const p = profileById.get(m.uid) ?? null;
    return !(isSuspendedMemberAccount(p) || isLoginDeniedMemberAccount(p));
  });
  const staffIds = eligible.filter((m) => !m.isSuper).map((m) => m.uid);
  let stored: Map<string, AdminPermissionKey[]>;
  try {
    stored = staffIds.length ? await loadStaffPermissionsMap(sb, staffIds) : new Map();
  } catch {
    return { ok: false, error: "permissions_load_failed" };
  }

  const assignees = eligible
    .filter((m) => {
      if (m.isSuper) return true;
      const perms = resolveEffectiveStaffPermissionsFromStored(stored.get(m.uid) ?? null, adminTierToUiRole(m.tier, m.role));
      return permissionKeyAllowed(perms, "support");
    })
    .map((m) => {
      const p = profileById.get(m.uid);
      return { id: m.uid, name: String(p?.display_name ?? "").trim() || String(p?.nickname ?? "").trim() };
    })
    .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  return { ok: true, assignees };
}

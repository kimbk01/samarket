import "server-only";

/**
 * 고객센터 담당자 후보 (어드민 감사 5단계 NS7) — 담당 지정 서버 판정(`adminAssignSupportCase`)과 같은 규칙:
 * 활성 관리자 멤버십 → 받는 사람 권한 판정(`resolveAdminRecipientAuthority` · 정지·차단·탈퇴 제외) → support 권한.
 * 이름 = 프로필 표시 이름(없으면 닉네임). 서버가 다시 판정하므로 목록은 고르기용일 뿐이다.
 * 조회: 멤버십 1회 + 후보당 권한 판정(10명씩 동시) + 프로필 1회.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { authorityAllows, resolveAdminRecipientAuthority } from "@/lib/admin/notifications/admin-notification-service";
import type { SupportAssigneeCandidate } from "@/lib/support/support-assignee-display";

const CHUNK = 10;

export async function listSupportAssigneeCandidates(
  sb: SupabaseClient
): Promise<{ ok: true; assignees: SupportAssigneeCandidate[] } | { ok: false; error: string }> {
  const { data, error } = await sb.from("admin_memberships").select("user_id").eq("status", "active");
  if (error) return { ok: false, error: "memberships_load_failed" };
  const ids = [...new Set(((data ?? []) as { user_id?: unknown }[]).map((r) => String(r.user_id ?? "")).filter(Boolean))];
  const allowed: string[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const results = await Promise.all(
      chunk.map((uid) =>
        resolveAdminRecipientAuthority(sb, uid).then(
          (authority) => ({ uid, ok: authorityAllows(authority, "support") }),
          () => ({ uid, ok: false })
        )
      )
    );
    for (const r of results) if (r.ok) allowed.push(r.uid);
  }
  if (!allowed.length) return { ok: true, assignees: [] };
  const { data: profiles, error: profErr } = await sb.from("profiles").select("id, display_name, nickname").in("id", allowed);
  if (profErr) return { ok: false, error: "profiles_load_failed" };
  const nameById = new Map(
    ((profiles ?? []) as { id: string; display_name?: string | null; nickname?: string | null }[]).map((p) => [
      String(p.id),
      String(p.display_name ?? "").trim() || String(p.nickname ?? "").trim(),
    ])
  );
  const assignees = allowed
    .map((id) => ({ id, name: nameById.get(id) || "" }))
    .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  return { ok: true, assignees };
}

/**
 * 정보 공유 회원 대상 확인 (정보 공유 5단계 D7 재감사 3) — 서버 전용.
 *
 * `community`(정보 공유 운영) 키로만 통과한 관리자가 회원 계정을 다루는 경로(계정 조치·탈퇴·포인트 지급·회수·잔액·기기·메모·모임)는
 * 대상이 정보 공유 회원일 때만 허용한다. 정보 공유 회원 = 아래 중 하나라도 있는 회원:
 * - 정보 공유 글(`community_posts.user_id`) 또는 댓글(`community_comments.user_id`) 1개 이상 (상태 무관)
 * - 정보 공유 제재(`sanctions.scope = 'community'`)
 * - 정보 공유 신고의 신고자(`community_reports.reporter_id`) 또는 회원 신고 대상(`target_type = 'user'` · `target_id`)
 * 관리자 대상(활성 admin_memberships)은 언제나 거부. 확인 실패 = 503 (거부 · 일반 회원으로 간주하지 않는다).
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActiveAdminMembership } from "@/lib/admin/admin-membership";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 정보 공유 흔적이 있는지 — 판정 실패 = null */
export async function isCommunityScopeMember(sb: SupabaseClient, userId: string): Promise<boolean | null> {
  const uid = String(userId ?? "").trim();
  if (!UUID_RE.test(uid)) return false;
  const head = { count: "exact" as const, head: true as const };
  const results = await Promise.all([
    sb.from("community_posts").select("id", head).eq("user_id", uid).limit(1),
    sb.from("community_comments").select("id", head).eq("user_id", uid).limit(1),
    sb.from("sanctions").select("id", head).eq("scope", "community").eq("user_id", uid).limit(1),
    sb
      .from("community_reports")
      .select("id", head)
      .or(`reporter_id.eq.${uid},and(target_type.eq.user,target_id.eq.${uid})`)
      .limit(1),
  ]).catch(() => null);
  if (!results) return null;
  let found = false;
  for (const r of results as { error?: unknown; count?: number | null }[]) {
    if (r.error) return null;
    if ((r.count ?? 0) > 0) found = true;
  }
  return found;
}

/**
 * `community` 키로만 통과한 요청의 회원 대상 검사 — 통과면 null, 아니면 거부 응답.
 * 관리자 대상 403 forbidden_admin_target · 정보 공유 회원 아님 403 out_of_scope · 확인 실패 503.
 */
export async function guardCommunityScopeMemberTarget(
  sb: SupabaseClient,
  userId: string
): Promise<NextResponse | null> {
  const uid = String(userId ?? "").trim();
  if (!UUID_RE.test(uid)) return NextResponse.json({ ok: false, error: "out_of_scope" }, { status: 403 });
  let membership: Awaited<ReturnType<typeof loadActiveAdminMembership>>;
  try {
    membership = await loadActiveAdminMembership(sb, uid);
  } catch {
    return NextResponse.json({ ok: false, error: "admin_target_check_failed" }, { status: 503 });
  }
  if (membership) return NextResponse.json({ ok: false, error: "forbidden_admin_target" }, { status: 403 });
  const member = await isCommunityScopeMember(sb, uid);
  if (member === null) return NextResponse.json({ ok: false, error: "community_member_check_failed" }, { status: 503 });
  return member ? null : NextResponse.json({ ok: false, error: "out_of_scope" }, { status: 403 });
}

/** 영역 판정(`requireCommunityAdmin`)을 원래 키가 아니라 `community` 키로만 통과했는지 */
export function passedOnlyViaCommunityKey(
  actor: { isSuperAdmin: boolean; permissions: readonly string[] | null | undefined },
  originalKeys: readonly AdminPermissionKey[]
): boolean {
  if (actor.isSuperAdmin) return false;
  const perms = actor.permissions ?? [];
  return perms.includes("community") && !originalKeys.some((k) => perms.includes(k));
}

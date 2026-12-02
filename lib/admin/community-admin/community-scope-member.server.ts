/**
 * 정보 공유 회원 대상 확인 (정보 공유 5단계 D7 재감사 3) — 서버 전용.
 *
 * `community`(정보 공유 운영) 키로만 통과한 관리자가 회원 계정을 다루는 경로(계정 조치·탈퇴·포인트 지급·회수·잔액·기기·메모·모임)는
 * 대상이 정보 공유 회원일 때만 허용한다. 정보 공유 회원 = 회원 본인이 만든 흔적이 있는 회원 (관리자가 만들 수 없는 것만):
 * - 정보 공유 글(`community_posts.user_id`) 또는 댓글(`community_comments.user_id`) 1개 이상 (상태 무관)
 * - 정보 공유 신고를 1건 이상 낸 회원 (`community_reports.reporter_id`)
 * 제재·경고(`sanctions`)와 「신고당한 회원」은 넣지 않는다 — 관리자가 경고를 걸어 회원 자격을 만들 수 있기 때문이다
 * (재감사 2 · 신고당한 글·댓글은 이미 그 회원의 글·댓글). 정보 공유 제재를 거는 경로도 같은 검사를 먼저 한다.
 * 관리자 대상(활성 admin_memberships)은 언제나 거부. 확인 실패 = 503 (거부 · 일반 회원으로 간주하지 않는다).
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActiveAdminMembership } from "@/lib/admin/admin-membership";
import {
  COMMUNITY_ADMIN_AREA_PERMISSIONS,
  type CommunityAdminArea,
} from "@/lib/admin/community-admin/community-admin-permissions";
import { COMMUNITY_SCOPE_PERMISSION_KEY } from "@/lib/admin/access/admin-permission-scope";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 정보 공유 흔적이 있는지 — 판정 실패 = null */
export async function isCommunityScopeMember(sb: SupabaseClient, userId: string): Promise<boolean | null> {
  const uid = String(userId ?? "").trim();
  if (!UUID_RE.test(uid)) return false;
  const head = { count: "exact" as const, head: true as const };
  const results = await Promise.all([
    sb.from("community_posts").select("id", head).eq("user_id", uid).limit(1),
    sb.from("community_comments").select("id", head).eq("user_id", uid).limit(1),
    sb.from("community_reports").select("id", head).eq("reporter_id", uid).limit(1),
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
  // 외부 글 가져오기 시스템 계정(community_import_principal) — 가져온 글 작성자라 글 흔적이 있지만 회원이 아니다 (재감사 3).
  const principal = await Promise.resolve(
    sb.from("community_import_principal").select("user_id", { count: "exact", head: true }).eq("user_id", uid)
  ).catch(() => null);
  if (!principal || principal.error) {
    return NextResponse.json({ ok: false, error: "community_member_check_failed" }, { status: 503 });
  }
  if ((principal.count ?? 0) > 0) return NextResponse.json({ ok: false, error: "forbidden_system_target" }, { status: 403 });
  const member = await isCommunityScopeMember(sb, uid);
  if (member === null) return NextResponse.json({ ok: false, error: "community_member_check_failed" }, { status: 503 });
  return member ? null : NextResponse.json({ ok: false, error: "out_of_scope" }, { status: 403 });
}

/**
 * 회원 대상 검사가 필요한지 — 모든 회원 대상 경로가 이 함수 하나로 판정한다.
 * - 범위 권한 가드(`requireAdminPermissionInScope`) 결과: `via === "community_scope"`
 * - 영역 가드(`requireCommunityAdmin(area)`) 결과: 그 영역의 원래 키(`COMMUNITY_ADMIN_AREA_PERMISSIONS[area]` 중 `community` 밖)가 없고
 *   `community` 키로만 통과
 */
export function communityMemberCheckRequired(
  input:
    | { via: "key" | "community_scope" }
    | {
        actor: { isSuperAdmin: boolean; permissions: readonly string[] | null | undefined };
        area: CommunityAdminArea;
      }
): boolean {
  if ("via" in input) return input.via === "community_scope";
  const { actor, area } = input;
  if (actor.isSuperAdmin) return false;
  const perms = actor.permissions ?? [];
  const originals = COMMUNITY_ADMIN_AREA_PERMISSIONS[area].filter((k) => k !== COMMUNITY_SCOPE_PERMISSION_KEY);
  return perms.includes(COMMUNITY_SCOPE_PERMISSION_KEY) && !originals.some((k) => perms.includes(k));
}

/**
 * 여러 대상 검사 — 통과 못 한 id 목록 (관리자·비회원·확인 실패 모두 실패로 센다).
 */
export async function communityScopeMemberFailures(sb: SupabaseClient, userIds: readonly string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const id of userIds) {
    if (await guardCommunityScopeMemberTarget(sb, id)) failed.push(id);
  }
  return failed;
}

/**
 * 신고의 제재 대상 회원 — 글 신고 = 글 작성자 · 댓글 신고 = 댓글 작성자 · 회원 신고 = 그 회원 (target_type 없음 = 옛 글 신고로 본다).
 * 대상이 없어졌으면 userId null (제재 함수가 그대로 판정). 읽기 실패 = error.
 */
export async function resolveCommunityReportTargetUserId(
  sb: SupabaseClient,
  reportId: string
): Promise<{ userId: string | null; error?: true }> {
  const { data, error } = await sb
    .from("community_reports")
    .select("target_type, target_id")
    .eq("id", reportId)
    .maybeSingle();
  if (error) return { userId: null, error: true };
  const r = data as { target_type?: string | null; target_id?: string | null } | null;
  if (!r) return { userId: null };
  const type = String(r.target_type ?? "").trim() || "post";
  const targetId = String(r.target_id ?? "").trim();
  if (!targetId) return { userId: null };
  if (type === "user") return { userId: targetId };
  const table = type === "comment" ? "community_comments" : type === "post" ? "community_posts" : null;
  if (!table) return { userId: null };
  const { data: row, error: rowErr } = await sb.from(table).select("user_id").eq("id", targetId).maybeSingle();
  if (rowErr) return { userId: null, error: true };
  const uid = String((row as { user_id?: string | null } | null)?.user_id ?? "").trim();
  return { userId: uid || null };
}

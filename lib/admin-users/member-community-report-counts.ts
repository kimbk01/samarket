/**
 * 회원 「받은 신고」 집계 단일 정의 (어드민 감사 5단계 G8).
 * 공통 회원 상세 「정보 공유」 탭(`member-community-tab.ts`)과 정보 공유 회원 상세(`/api/admin/community/members/[userId]`)가
 * 같은 함수를 쓴다 — 예전에는 회원 탭이 「신고된 글 수」(community_posts.is_reported), 커뮤니티 화면이 「신고 건수」를 세서 정의가 달랐다.
 *
 * 정의: community_reports 중 대상이 (이 회원) 또는 (이 회원 글) 또는 (이 회원 댓글)인 신고 건수.
 *   글·댓글은 최근 각 `MEMBER_COMMUNITY_REPORT_TARGET_CAP` 건 기준 (PostgREST 주소 길이 보호).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/** 받은 신고 조회 시 대상 id 목록 상한 (글·댓글 각각) */
export const MEMBER_COMMUNITY_REPORT_TARGET_CAP = 200;

/** community_reports `or()` 조건 — 회원 대상 · 글 대상(target_type post 또는 옛 행 post_id) · 댓글 대상 */
export function memberCommunityReportsReceivedOr(
  userId: string,
  postIds: readonly string[],
  commentIds: readonly string[]
): string {
  return [
    `and(target_type.eq.user,target_id.eq.${userId})`,
    ...(postIds.length ? [`and(target_type.eq.post,target_id.in.(${postIds.join(",")}))`] : []),
    ...(postIds.length ? [`and(target_type.is.null,post_id.in.(${postIds.join(",")}))`] : []),
    ...(commentIds.length ? [`and(target_type.eq.comment,target_id.in.(${commentIds.join(",")}))`] : []),
  ].join(",");
}

type Res<T> = { data: T | null; error: { message?: string } | null };

/** 이 회원의 최근 글·댓글 id (각 상한까지) — 이미 읽은 호출부는 넘기고, 없으면 여기서 읽는다(조회 2회). */
export async function loadMemberCommunityReportTargetIds(
  sb: SupabaseClient,
  userId: string
): Promise<{ ok: true; postIds: string[]; commentIds: string[] } | { ok: false; error: string }> {
  const [posts, comments] = (await Promise.all([
    sb
      .from("community_posts")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(MEMBER_COMMUNITY_REPORT_TARGET_CAP),
    sb
      .from("community_comments")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(MEMBER_COMMUNITY_REPORT_TARGET_CAP),
  ])) as unknown as [Res<{ id: string }[]>, Res<{ id: string }[]>];
  if (posts.error) return { ok: false, error: dbErrorCode("post_ids_failed", "[member-community-report-counts]", posts.error) };
  if (comments.error) return { ok: false, error: dbErrorCode("comment_ids_failed", "[member-community-report-counts]", comments.error) };
  return {
    ok: true,
    postIds: (posts.data ?? []).map((r) => String(r.id)),
    commentIds: (comments.data ?? []).map((r) => String(r.id)),
  };
}

/** 받은 신고 건수 (head count 1회). */
export async function countMemberCommunityReportsReceived(
  sb: SupabaseClient,
  userId: string,
  targets: { postIds: readonly string[]; commentIds: readonly string[] }
): Promise<{ ok: true; value: number } | { ok: false; error: string }> {
  const { count, error } = await sb
    .from("community_reports")
    .select("id", { count: "exact", head: true })
    .or(memberCommunityReportsReceivedOr(userId, targets.postIds, targets.commentIds));
  if (error) return { ok: false, error: dbErrorCode("reports_received_failed", "[member-community-report-counts]", error) };
  return { ok: true, value: typeof count === "number" ? count : 0 };
}

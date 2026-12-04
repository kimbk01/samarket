/**
 * GET /api/admin/community/members/{userId} — 작성자 시트 (설계 §C-10). 읽기 전용.
 * query: limit(구역별 최근 행 수, 기본 20 · 최대 50) · fields=account → { ok, userId, account } 만 (프로필 상태 + 관리자 역할 2건)
 * → { ok, userId, profile, account, summary, posts, comments, reportsReceived, reportsMade, sanctions, points, promotions, sectionErrors }
 *   구역 값이 null = 「확인 불가」 (0/빈 목록으로 대체하지 않는다).
 *   account = 계정 상태(공통 회원 상세와 같은 판정 `memberDetailLifecycleFromModeration`) + 대상 관리자 역할 — 화면의 계정 조치(정지·해제·차단·탈퇴)는
 *   공통 회원 API(`/api/admin/users/[id]/moderation`·`/delete`, `users` 키)를 그대로 부른다 (설계 §4-3 C11 · 시안 §4-6 · 4단계).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  guardCommunityScopeMemberTarget,
  communityMemberCheckRequired,
} from "@/lib/admin/community-admin/community-scope-member.server";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { COMMUNITY_POINT_RELATED_TYPES } from "@/lib/admin/community-admin/community-admin-read-contract";
import { communityReadError } from "@/lib/admin/community-admin/community-admin-read-server";
import { mapProfileStatusToModeration } from "@/lib/admin-users/moderation-status";
import { memberDetailLifecycleFromModeration } from "@/lib/admin-users/member-detail-presentation";
import { adminMembershipRoleFromRow } from "@/lib/admin-users/member-role-badges";
import {
  MEMBER_COMMUNITY_REPORT_TARGET_CAP,
  memberCommunityReportsReceivedOr,
} from "@/lib/admin-users/member-community-report-counts";
import { internalErrorCode } from "@/lib/security/internal-error-code";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 구역 읽기 실패 표시 — `구역:load_failed` (DB 원문은 서버 로그로만 · 재감사 v2 §4-9) */
function sectionLoadError(name: string, err: unknown): string {
  return `${name}:${internalErrorCode("load_failed", `[admin community member] ${name}`, err)}`;
}

/** 받은 신고 조회 시 대상 id 목록 상한 — 회원 탭과 같은 단일 정의 (G8) */
const TARGET_ID_CAP = MEMBER_COMMUNITY_REPORT_TARGET_CAP;

type Res<T> = { data: T | null; error: { message?: string } | null };

export async function GET(req: NextRequest, ctx: { params: Promise<{ userId: string }> }) {
  const gate = await requireCommunityAdmin("read");
  if (!gate.ok) return gate.response;
  const { userId: raw } = await ctx.params;
  const userId = communityAdminUuidOrNull(raw);
  if (!userId) return communityReadError("invalid_user_id", 400);
  // `community` 키로만 통과했으면 대상이 정보 공유 회원이어야 한다 — 메모·모임 탭과 같은 범위 검사 (최종 점검 2026-12-03)
  if (communityMemberCheckRequired({ actor: gate.actor, area: "read" })) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, userId);
    if (denied) return denied;
  }
  const limRaw = Math.floor(Number(req.nextUrl.searchParams.get("limit")));
  const limit = Number.isFinite(limRaw) && limRaw > 0 ? Math.min(limRaw, 50) : 20;

  const sb = gate.sb;

  // `?fields=account` — 계정 상태만 (신고 인정 시트의 「계정 정지도 함께」 공통 판정용 · 재감사 낮음 3).
  // 프로필(상태·탈퇴 시각) + 관리자 역할 2건만 읽고 다른 구역은 조회하지 않는다.
  if (req.nextUrl.searchParams.get("fields") === "account") {
    const [p, m] = await Promise.all([
      sb.from("profiles").select("id, status, deleted_at").eq("id", userId).maybeSingle(),
      sb.from("admin_memberships").select("role").eq("user_id", userId).eq("status", "active").maybeSingle(),
    ]);
    if (p.error) return communityReadError("profile_unavailable", 500);
    if (!p.data) return communityReadError("not_found", 404);
    const row = p.data as { status?: string | null; deleted_at?: string | null };
    const mem = m as Res<{ role?: string | null }>;
    return NextResponse.json({
      ok: true,
      userId,
      account: communityMemberAccountState(row.status, row.deleted_at, mem.error ? undefined : (mem.data?.role ?? null)),
      ...(mem.error ? { sectionErrors: [sectionLoadError("admin_membership", mem.error)] } : {}),
    });
  }

  const sectionErrors: string[] = [];
  const take = <T,>(name: string, r: Res<T>): T | null => {
    if (r.error) {
      sectionErrors.push(sectionLoadError(name, r.error));
      return null;
    }
    return r.data;
  };
  const countOf = async (name: string, run: () => PromiseLike<{ count: number | null; error: { message?: string } | null }>) => {
    try {
      const { count, error } = await run();
      if (error) {
        sectionErrors.push(sectionLoadError(name, error));
        return null;
      }
      return typeof count === "number" ? count : 0;
    } catch (e) {
      sectionErrors.push(sectionLoadError(name, e));
      return null;
    }
  };
  const head = { count: "exact" as const, head: true };

  const [profileRes, principalRes, postIdsRes, commentIdsRes, membershipRes] = await Promise.all([
    sb
      .from("profiles")
      .select("id, nickname, username, dibay_id, avatar_url, created_at, status, member_status, points, deleted_at")
      .eq("id", userId)
      .maybeSingle(),
    sb.from("community_import_principal").select("user_id").eq("user_id", userId).maybeSingle(),
    sb.from("community_posts").select("id").eq("user_id", userId).order("created_at", { ascending: false }).limit(TARGET_ID_CAP),
    sb
      .from("community_comments")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(TARGET_ID_CAP),
    /** 대상 관리자 역할 — 공통 회원 상세와 같은 표(admin_memberships · 활성)로 최고 관리자 대상 조치를 막는다 */
    sb.from("admin_memberships").select("role").eq("user_id", userId).eq("status", "active").maybeSingle(),
  ]);
  const profile = take("profile", profileRes as Res<Record<string, unknown>>);
  if (!profileRes.error && !profile) return communityReadError("not_found", 404);
  const isImportPrincipal = Boolean((principalRes as Res<unknown>).data);

  const postIds = ((take("post_ids", postIdsRes as Res<{ id: string }[]>) ?? []) as { id: string }[]).map((r) => r.id);
  const commentIds = ((take("comment_ids", commentIdsRes as Res<{ id: string }[]>) ?? []) as { id: string }[]).map(
    (r) => r.id
  );
  // 받은 신고 = 회원 탭과 같은 단일 정의 (`member-community-report-counts`, 어드민 감사 5단계 G8)
  const receivedOr = memberCommunityReportsReceivedOr(userId, postIds, commentIds);

  const nowIso = new Date().toISOString();
  const [
    postsTotal,
    postsActive,
    postsHidden,
    postsDeleted,
    commentsTotal,
    commentsHidden,
    commentsDeleted,
    reportsReceivedCount,
    reportsMadeCount,
    postsRes,
    commentsRes,
    receivedRes,
    madeRes,
    sanctionsRes,
    pointsRes,
    promoRes,
  ] = await Promise.all([
    countOf("posts_total", () => sb.from("community_posts").select("id", head).eq("user_id", userId)),
    countOf("posts_active", () => sb.from("community_posts").select("id", head).eq("user_id", userId).eq("status", "active")),
    countOf("posts_hidden", () => sb.from("community_posts").select("id", head).eq("user_id", userId).eq("status", "hidden")),
    countOf("posts_deleted", () =>
      sb.from("community_posts").select("id", head).eq("user_id", userId).eq("status", "deleted")
    ),
    countOf("comments_total", () => sb.from("community_comments").select("id", head).eq("user_id", userId)),
    countOf("comments_hidden", () =>
      sb.from("community_comments").select("id", head).eq("user_id", userId).eq("status", "hidden")
    ),
    countOf("comments_deleted", () =>
      sb.from("community_comments").select("id", head).eq("user_id", userId).eq("status", "deleted")
    ),
    countOf("reports_received", () => sb.from("community_reports").select("id", head).or(receivedOr)),
    countOf("reports_made", () => sb.from("community_reports").select("id", head).eq("user_id", userId)),
    sb
      .from("community_posts")
      .select("id, title, status, origin_kind, topic_slug, report_count, comment_count, created_at, published_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    sb
      .from("community_comments")
      .select("id, post_id, parent_id, content, status, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    sb
      .from("community_reports")
      .select("id, target_type, target_id, post_id, user_id, reason, status, created_at, processed_at")
      .or(receivedOr)
      .order("created_at", { ascending: false })
      .limit(limit),
    sb
      .from("community_reports")
      .select("id, target_type, target_id, post_id, reason, status, created_at, processed_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    sb.from("sanctions").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
    sb
      .from("point_ledger")
      .select("*")
      .eq("user_id", userId)
      .in("related_type", [...COMMUNITY_POINT_RELATED_TYPES])
      .order("created_at", { ascending: false })
      .limit(limit),
    sb
      .from("point_promotion_orders")
      .select("id, target_type, target_id, target_title, placement, duration_days, point_cost, order_status, start_at, end_at, created_at")
      .eq("user_id", userId)
      .eq("domain", "community")
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);

  const sanctions = take("sanctions", sanctionsRes as Res<Record<string, unknown>[]>);
  const activeRestrictions =
    sanctions == null
      ? null
      : sanctions.filter(
          (s) =>
            s.scope === "community" &&
            s.sanction_type === "community_restriction" &&
            !s.revoked_at &&
            (!s.end_at || String(s.end_at) > nowIso)
        );
  const comments = take("comments", commentsRes as Res<Record<string, unknown>[]>);
  const membership = membershipRes as Res<{ role?: string | null }>;
  if (membership.error) sectionErrors.push(sectionLoadError("admin_membership", membership.error));
  const account = profile
    ? communityMemberAccountState(
        profile.status as string | null | undefined,
        profile.deleted_at as string | null | undefined,
        membership.error ? undefined : (membership.data?.role ?? null)
      )
    : null;

  return NextResponse.json({
    ok: true,
    userId,
    isImportPrincipal,
    profile,
    account,
    summary: {
      posts: { total: postsTotal, active: postsActive, hidden: postsHidden, deleted: postsDeleted },
      comments: { total: commentsTotal, hidden: commentsHidden, deleted: commentsDeleted },
      reportsReceived: reportsReceivedCount,
      /** 받은 신고는 최근 글·댓글 각 200건 기준 */
      reportsReceivedTargetCap: TARGET_ID_CAP,
      reportsMade: reportsMadeCount,
      activeRestrictions,
      warningCount:
        sanctions == null ? null : sanctions.filter((s) => s.scope === "community" && s.sanction_type === "warning").length,
    },
    posts: take("posts", postsRes as Res<Record<string, unknown>[]>),
    comments:
      comments == null
        ? null
        : comments.map((c) => ({ ...c, content: typeof c.content === "string" ? c.content.slice(0, 200) : c.content })),
    reportsReceived: take("reports_received_rows", receivedRes as Res<Record<string, unknown>[]>),
    reportsMade: take("reports_made_rows", madeRes as Res<Record<string, unknown>[]>),
    sanctions,
    points: take("points", pointsRes as Res<Record<string, unknown>[]>),
    promotions: take("promotions", promoRes as Res<Record<string, unknown>[]>),
    sectionErrors,
  });
}

/**
 * 계정 상태 — 공통 회원 상세(`/api/admin/users/[id]`)와 같은 판정 함수.
 * key = 화면 배지(`account_status`: active·suspended·blocked·withdrawn) · targetRole = 관리자 역할(admin·super_admin), 못 읽었으면 undefined.
 */
function communityMemberAccountState(
  status: string | null | undefined,
  deletedAt: string | null | undefined,
  membershipRole: string | null | undefined
) {
  const moderationStatus = mapProfileStatusToModeration(status, deletedAt, false);
  const lifecycle = memberDetailLifecycleFromModeration(moderationStatus, status);
  const key =
    lifecycle === "SUSPENDED" ? "suspended" : lifecycle === "BLOCKED" ? "blocked" : lifecycle === "WITHDRAWN" || lifecycle === "PURGED" ? "withdrawn" : "active";
  return {
    key,
    status: status ?? null,
    moderationStatus,
    targetRole: membershipRole === undefined ? undefined : adminMembershipRoleFromRow(membershipRole),
  };
}

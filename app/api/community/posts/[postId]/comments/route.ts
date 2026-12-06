import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { NextRequest } from "next/server";
import { assertCommunityWriteAllowed } from "@/lib/community/community-write-restriction";
import { getOptionalAuthenticatedUserId } from "@/lib/auth/get-optional-authenticated-user-id";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session-require";
import { requireSignupCompleteForUser } from "@/lib/auth/require-signup-complete-api";
import { requireProfileFieldsForAction } from "@/lib/profile/require-profile-completion.server";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import {
  COMMUNITY_FEED_OPS_KEY,
  getCommunityCommentMaxLengthCached,
  getLatestCommentTimeForUser,
  mergeCommunityFeedOps,
  type CommunityFeedOps,
} from "@/lib/community-feed/community-ops-settings";
import { readAdminSettingShared } from "@/lib/admin-settings/admin-setting-shared-cache.server";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { guardBannedWords } from "@/lib/community-feed/banned-word-guard.server";
import { listCommunityPostComments, resolveCommunityPostGateRow } from "@/lib/community-feed/queries";
import {
  addNeighborhoodDevSampleComment,
  getNeighborhoodDevSampleCommentRows,
  getNeighborhoodDevSamplePost,
} from "@/lib/neighborhood/dev-sample-data";
import { rememberBlockedAuthorIdsForViewer } from "@/lib/neighborhood/social-filter";
import { fetchBlockDirectionsForViewerSb, fetchBlockedAuthorIdsForViewerSb } from "@/lib/social/user-block-ssot";
import { tagSupabaseCallRequest } from "@/lib/perf/supabase-call-counter";
import {
  enforceRateLimit,
  getRateLimitKey,
  jsonError,
  jsonOk,
  parseJsonBody,
  safeErrorMessage,
} from "@/lib/http/api-route";
import { logServerPerf } from "@/lib/performance/samarket-perf";
import { bumpNotificationTarget } from "@/lib/notifications/notification-targets";
import { notifyCommunityPostCommentReceived } from "@/lib/notifications/community-social-inapp-notify";
import {
  communityAcceptanceErrorCode,
  evaluateCommunityContentAcceptance,
} from "@/lib/community-points/content-acceptance";
import { applyCommunityPointRewardOnCommentWrite } from "@/lib/points/community-point-bridge";
import { loadCommunityImportPrincipalUserId } from "@/lib/community/community-import-principal";
import {
  isCommunityCommentPubliclyVisible,
  isCommunityPostPubliclyVisible,
} from "@/lib/community-engine/visibility";
import { COMMUNITY_COMMENT_MAX_DEPTH } from "@/lib/community/community-comment-limits";
import { keepAliveAfterResponse } from "@/lib/push/keep-alive-after-response";
import { isCommunityImportedOrigin } from "@/lib/community/community-post-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 오류는 코드만(`error`=`code`) + 값은 `params` — 문구는 화면이 `COMMUNITY_COMMENT_ERROR_KEYS` 로 고른다
 * (재감사 2026-11-27 · `docs/i18n-ssot.md` §3-3). DB 원문은 로그로만.
 */
type CommentsGetPostRow = {
  origin_kind?: string | null;
  id?: string;
  user_id?: string;
  status?: string;
  is_deleted?: boolean;
  is_hidden?: boolean;
};

type CommentsPostPostRow = {
  id?: string;
  user_id?: string;
  is_deleted?: boolean;
  status?: string;
  is_hidden?: boolean;
  is_question?: boolean | null;
  topic_slug?: string | null;
};

/** `getCommunityFeedOps` 와 같은 값 — 읽기만 공유 캐시로. 실패·없음은 기본값(기존과 같음) */
async function readCommunityFeedOpsShared(sb: ReturnType<typeof getSupabaseServer>): Promise<CommunityFeedOps> {
  try {
    const { data, error } = await readAdminSettingShared(
      COMMUNITY_FEED_OPS_KEY,
      sb as unknown as import("@supabase/supabase-js").SupabaseClient
    );
    if (error || !data) return mergeCommunityFeedOps({});
    const v = data.value_json;
    return mergeCommunityFeedOps(v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  } catch {
    return mergeCommunityFeedOps({});
  }
}

type CommentGuard = {
  found: { id: string; row: CommentsPostPostRow } | null;
  blocked: Set<string>;
  latestCommentAt: string | null;
};

/**
 * DB 함수 `community_comment_guard` 1번 — 글 찾기(`resolveCommunityPostGateRow` 와 같은 조건) · 차단 목록
 * (`fetchBlockedAuthorIdsForViewerSb` 와 같은 조건, 기억 없이 새로) · 마지막 댓글 시각(`getLatestCommentTimeForUser` 와 같은 정렬).
 * 함수가 없거나(배포 순서) 오류·이상한 결과면 null → 호출부가 예전 조회를 그대로 한다(읽기만이라 다시 해도 안전).
 */
async function loadCommentGuard(
  sb: ReturnType<typeof getSupabaseServer>,
  userId: string,
  rawPostId: string,
  needLatestComment: boolean
): Promise<CommentGuard | null> {
  try {
    const { data, error } = await sb.rpc("community_comment_guard", {
      p_user: userId,
      p_post: rawPostId,
      p_need_latest_comment: needLatestComment,
    });
    if (error) {
      if (!isMissingRpcError(error)) {
        console.error("[community-comments POST] guard failed", safeErrorMessage(error, "unexpected"));
      }
      return null;
    }
    const g = data as {
      found?: unknown;
      post?: CommentsPostPostRow | null;
      blocked_user_ids?: unknown;
      latest_comment_at?: unknown;
    } | null;
    if (!g || typeof g.found !== "boolean") return null;
    if (!g.found) return { found: null, blocked: new Set(), latestCommentAt: null };
    const post = g.post;
    if (!post?.id || !Array.isArray(g.blocked_user_ids)) return null;
    const blocked = new Set<string>();
    for (const v of g.blocked_user_ids) {
      const id = String(v ?? "").trim();
      if (id) blocked.add(id);
    }
    return {
      found: { id: String(post.id), row: post },
      blocked,
      latestCommentAt: typeof g.latest_comment_at === "string" ? g.latest_comment_at : null,
    };
  } catch {
    return null;
  }
}

function commentError(code: string, status: number, params?: Record<string, number | string>) {
  return jsonError(code, { status, code }, params ? { params } : {});
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  /** 요청 예산 — 목록 읽기(GET)와 쓰기(POST)를 따로 센다. 셈만 · 동작 무관 (값은 7일 실측 뒤) */
  tagSupabaseCallRequest("get");
  const startedAt = Date.now();
  const { postId } = await ctx.params;
  const raw = postId?.trim();
  if (!raw) return jsonError("post_id_required", { status: 400, code: "post_id_required" });
  /** id 확인과 글 판정 칸을 요청 1번으로 (라운지 호출 줄이기 설계 2026-12-06 ①) */
  const found = await resolveCommunityPostGateRow<CommentsGetPostRow>(
    raw,
    "id, user_id, status, is_deleted, is_hidden, origin_kind"
  );
  if (!found) return jsonError("not_found", 404);
  const id = found.id;
  const viewerUserId = await getOptionalAuthenticatedUserId();
  if (process.env.NODE_ENV !== "production" && getNeighborhoodDevSamplePost(id)) {
    const post = getNeighborhoodDevSamplePost(id);
    if (!post) return jsonError("not_found", 404);
    const rows = getNeighborhoodDevSampleCommentRows(id);
    logServerPerf("community-comments.get", {
      postId: id,
      branch: "dev_samples",
      count: rows.length,
      elapsedMs: Date.now() - startedAt,
    });
    return jsonOk({ comments: rows, fallback: "dev_samples" });
  }
  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return jsonError("server_config", 500);
  }
  const row: CommentsGetPostRow | null = found.row;
  const ownerId = String(row?.user_id ?? "");
  const viewer = viewerUserId?.trim() ?? "";
  const isOwner = viewer.length > 0 && ownerId === viewer;
  // Align with like engagement: identity = community_posts.id; do not treat missing location_id as not_found.
  if (!row?.id || (!isOwner && !isCommunityPostPubliclyVisible(row))) {
    return jsonError("not_found", 404);
  }
  /**
   * 차단 방향을 이 요청에서 한 번 새로 읽어 글 작성자 차단 확인과 댓글 자리 표시가 같이 쓴다 (후속 C3).
   * 캐시하지 않는다 — 차단 직후 다시 읽을 때 바로 자리 표시가 바뀌어야 한다(재감사 2026-11-28).
   */
  let blockDirs: Awaited<ReturnType<typeof fetchBlockDirectionsForViewerSb>> | null = null;
  try {
    blockDirs = viewer.length > 0 ? await fetchBlockDirectionsForViewerSb(sb, viewer) : null;
  } catch (error) {
    /** 차단 방향을 못 읽음 → 차단한 사람 댓글이 섞이지 않게 오류(화면 재시도 버튼 · Owner 결정 1) */
    console.error("[community-comments GET] block lookup failed", safeErrorMessage(error, "unexpected"));
    return commentError("comments_load_failed", 503);
  }
  if (blockDirs && (blockDirs.blockedByMe.has(ownerId) || blockDirs.blockedMe.has(ownerId))) {
    return jsonError("not_found", 404);
  }
  let list: Awaited<ReturnType<typeof listCommunityPostComments>>;
  try {
    /** 가져온 글의 `user_id` 는 가져오기 계정 — 「작성자」 배지를 붙이지 않는다 */
    const postAuthorUserId = isCommunityImportedOrigin(row.origin_kind) ? null : ownerId;
    list = await listCommunityPostComments(id, viewerUserId, {
      postAuthorUserId,
      ...(blockDirs ? { blocks: blockDirs } : {}),
    });
  } catch (error) {
    /** 조회 실패를 빈 목록으로 감추지 않는다 — 화면이 재시도 버튼을 보인다 (감사 L12) */
    console.error("[community-comments GET] list failed", safeErrorMessage(error, "unexpected"));
    return commentError("comments_load_failed", 500);
  }
  const maxLength = await getCommunityCommentMaxLengthCached();
  logServerPerf("community-comments.get", {
    postId: id,
    branch: "db",
    count: list.comments.length,
    elapsedMs: Date.now() - startedAt,
  });
  return jsonOk({ comments: list.comments, count: list.count, max_length: maxLength });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  tagSupabaseCallRequest("post");
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const session = await validateActiveSession(auth.userId);
  if (!session.ok) return session.response;
  // 커뮤니티 활동 제한 (§E-6)
  const restricted = await assertCommunityWriteAllowed(auth.userId, "comment");
  if (restricted) return restricted;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return jsonError("server_config", 500);
  }

  const signupGate = await requireSignupCompleteForUser(
    sb as import("@supabase/supabase-js").SupabaseClient,
    auth.userId
  );
  if (!signupGate.ok) return signupGate.response;

  const profileGate = await requireProfileFieldsForAction(
    sb as import("@supabase/supabase-js").SupabaseClient,
    auth.userId,
    "community_comment"
  );
  if (!profileGate.ok) return profileGate.response;

  const rateLimit = await enforceRateLimit({
    key: `community-comment:create:${getRateLimitKey(req, auth.userId)}`,
    limit: 12,
    windowMs: 60_000,
    message: "community_comment_rate_limited",
    code: "community_comment_rate_limited",
  });
  if (!rateLimit.ok) return rateLimit.response;

  const { postId } = await ctx.params;
  const raw = postId?.trim();
  if (!raw) return commentError("post_id_required", 400);

  const parsed = await parseJsonBody<{ content?: string; parentId?: string | null }>(req, "invalid_json");
  if (!parsed.ok) return parsed.response;
  const body = parsed.value;
  const content = body.content?.trim();
  if (!content) return commentError("content_required", 400);
  const accepted = evaluateCommunityContentAcceptance(content, "comment");
  if (!accepted.ok) {
    return commentError(communityAcceptanceErrorCode(accepted.code), 400);
  }

  /** 운영 설정 — 공유 캐시(관리자 저장 때 즉시 만료 · `admin-setting-shared-cache.server`)로 읽는다. 매 댓글 DB 읽기 제거 */
  const ops = await readCommunityFeedOpsShared(sb);
  if (content.length > ops.max_comment_length) {
    return commentError("comment_too_long", 400, { max: ops.max_comment_length });
  }
  const filtered = await guardBannedWords({
    userId: auth.userId,
    surface: "community_comment",
    texts: [content],
    operatorWords: ops.banned_words,
    acceptLanguage: req.headers.get("accept-language"),
  });
  if (!filtered.ok) return commentError(filtered.code, filtered.status);

  try {
    /**
     * id 확인과 글 판정 칸(+포인트 지급에 쓰는 질문 여부·주제)을 요청 1번으로 (라운지 호출 줄이기 설계 2026-12-06 ①).
     * 예전: id 확인 1번 + 같은 글 다시 읽기 1번 + 포인트 지급 때 같은 글 1번 = 3번.
     */
    /**
     * 글 찾기 + 차단 목록 + (간격 설정이 있으면) 내 마지막 댓글 시각을 DB 함수 1번으로 (라운지 댓글 호출 줄이기 2026-12-06).
     * 함수가 없거나 오류면 예전 조회 그대로(아래 판정 순서·응답은 같다).
     */
    const guard = await loadCommentGuard(sb, auth.userId, raw, ops.min_comment_interval_sec > 0);
    const found = guard
      ? guard.found
      : await resolveCommunityPostGateRow<CommentsPostPostRow>(
          raw,
          "id, user_id, is_deleted, status, is_hidden, is_question, topic_slug"
        );
    if (!found) return commentError("post_not_found", 404);
    const id = found.id;
    if (process.env.NODE_ENV !== "production") {
      const post = getNeighborhoodDevSamplePost(id);
      if (post) {
        const inserted = addNeighborhoodDevSampleComment({
          postId: id,
          userId: auth.userId,
          authorName: auth.userId.slice(0, 8),
          content,
          parentId: body.parentId ?? null,
        });
        if (!inserted) return commentError("community_comment_insert_failed", 500);
        return jsonOk({ id: inserted.id, fallback: "dev_samples" });
      }
    }
    const sbAny = sb;

    if (ops.min_comment_interval_sec > 0) {
      const lastAt = guard ? guard.latestCommentAt : await getLatestCommentTimeForUser(auth.userId);
      if (lastAt) {
        const diffSec = (Date.now() - new Date(lastAt).getTime()) / 1000;
        if (diffSec < ops.min_comment_interval_sec) {
          return commentError("comment_interval", 429, { sec: ops.min_comment_interval_sec });
        }
      }
    }
    const prow: CommentsPostPostRow | null = found.row;
    // Same existence contract as like (`assertPostEngagementAllowed`): public visibility only.
    // Missing location_id must not fake not_found for a real community_posts.id (incl. imported).
    if (!prow?.id || !isCommunityPostPubliclyVisible(prow)) {
      return commentError("post_not_found", 404);
    }
    /**
     * 차단 목록은 기억(5초) 없이 새로 읽는다 — 이 결과로 알림 단계의 같은 두 사람 차단 조회를 건너뛰므로
     * 건너뛰는 조회(기억 없음)와 같은 최신 값이어야 한다 (설계 ④ · 재검토 B2). 읽은 값은 같은 기억에 넣어 둔다.
     */
    const blocked = guard ? guard.blocked : await fetchBlockedAuthorIdsForViewerSb(sb, auth.userId);
    rememberBlockedAuthorIdsForViewer(auth.userId, blocked);
    if (blocked.has(String(prow.user_id ?? ""))) {
      return commentError("community_comment_blocked_relation", 403);
    }

    const parentId = body.parentId?.trim() || null;
    let depth = 0;
    let parentCommentAuthorId: string | null = null;
    if (parentId) {
      const { data: parentRow } = await sb
        .from("community_comments")
        .select("user_id, post_id, depth, status, is_hidden, is_deleted")
        .eq("id", parentId)
        .maybeSingle();
      parentCommentAuthorId = String((parentRow as { user_id?: string } | null)?.user_id ?? "").trim() || null;
      const parentPostId = String((parentRow as { post_id?: string } | null)?.post_id ?? "").trim();
      /** 삭제·숨김 댓글에는 답글을 달 수 없다 (CM-R-01) */
      const parentVisible =
        parentRow != null &&
        isCommunityCommentPubliclyVisible(parentRow as never) &&
        (parentRow as { is_deleted?: boolean }).is_deleted !== true;
      if (!parentCommentAuthorId || parentPostId !== id || !parentVisible) {
        return commentError("community_comment_parent_not_found", 404);
      }
      if (blocked.has(parentCommentAuthorId)) {
        return commentError("community_comment_blocked_relation", 403);
      }
      const d = Number((parentRow as { depth?: number } | null)?.depth ?? 0);
      /** 답글 깊이 상한 = DB depth 3 — 화면과 데이터가 어긋나지 않게 초과는 거부 (CM-R-10) */
      if (d >= COMMUNITY_COMMENT_MAX_DEPTH) {
        return commentError("community_comment_depth_limit", 400);
      }
      depth = d + 1;
    }
    const { data: ins, error } = await sb
      .from("community_comments")
      .insert({
        post_id: id,
        user_id: auth.userId,
        content,
        parent_id: parentId,
        depth,
        status: "active",
      })
      .select("id")
      .single();
    if (error || !ins) {
      console.error("[community-comments POST] insert failed", error?.message ?? "no_row");
      return commentError("community_comment_insert_failed", 500);
    }
    /** 댓글 수가 바뀌었다 — 라운지 상세·동네 피드 공유 캐시 지움 (공개 콘텐츠 공유 캐시 2단계) */
    invalidateCommunityPostDetailSharedCache([id]);
    const postAuthorId = String(prow.user_id ?? "").trim();
    const principalId = await loadCommunityImportPrincipalUserId(sb);
    const recipientIsRealMember = Boolean(
      postAuthorId && (!principalId || postAuthorId !== principalId)
    );
    const commentId = (ins as { id: string }).id;
    if (postAuthorId && postAuthorId !== auth.userId && recipientIsRealMember) {
      void bumpNotificationTarget(sb, {
        userId: postAuthorId,
        targetType: "community_post",
        targetId: id,
        scope: "consumer",
        actorUserId: auth.userId,
        /** 글쓴이가 위 `blocked`(기억 없이 새로 읽은 두 방향 차단)에 있으면 이미 403 — 다시 조회하지 않는다 (4번) */
        blockCheckedActorId: blocked.has(postAuthorId) ? null : auth.userId,
      });
    }
    keepAliveAfterResponse(notifyCommunityPostCommentReceived(sb, {
      postId: id,
      postAuthorUserId: recipientIsRealMember ? postAuthorId : "",
      commenterUserId: auth.userId,
      commentPreview: content,
      commentId,
      parentCommentAuthorUserId: parentCommentAuthorId,
      /** 위 `blocked`(기억 없이 새로 읽은 두 방향 차단 목록)에 없음을 확인한 받는 사람 — 알림 단계 재조회 생략 (설계 ④) */
      blockCheckedRecipientIds: [postAuthorId, parentCommentAuthorId ?? ""].filter(
        (v) => v.length > 0 && !blocked.has(v)
      ),
    }).catch(() => {}));
    await applyCommunityPointRewardOnCommentWrite({
      userId: auth.userId,
      postId: id,
      commentId,
      content,
      /** 위에서 읽은 글 행 — 포인트 지급이 같은 글을 다시 읽지 않는다 (설계 ①) */
      post: { user_id: prow.user_id ?? null, is_question: prow.is_question ?? null, topic_slug: prow.topic_slug ?? null },
      /** 요청 첫머리 `validateActiveSession` 이 읽은 같은 profiles 행 — 포인트 단계 profiles 다시 읽기 제거 */
      author: { nickname: session.profile.nickname ?? null, member_type: session.profile.member_type ?? null },
    });
    return jsonOk({ id: commentId });
  } catch (error) {
    console.error("[community-comments POST] unexpected", safeErrorMessage(error, "unexpected"));
    return commentError("community_comment_unexpected_error", 500);
  }
}

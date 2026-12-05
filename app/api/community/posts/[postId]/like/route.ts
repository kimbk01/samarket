import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { resolveCanonicalCommunityPostId, resolveCommunityPostGateRow } from "@/lib/community-feed/queries";
import { isBlockedEitherWay } from "@/lib/community-messenger/social-relations";
import { isCommunityPostPubliclyVisible } from "@/lib/community-engine/visibility";
import {
  getNeighborhoodDevSamplePost,
  toggleNeighborhoodDevSamplePostLike,
} from "@/lib/neighborhood/dev-sample-data";
import { notifyCommunityPostLikeReceived } from "@/lib/notifications/community-social-inapp-notify";
import { loadCommunityImportPrincipalUserId } from "@/lib/community/community-import-principal";
import { keepAliveAfterResponse } from "@/lib/push/keep-alive-after-response";
import {
  registrationGapResponse,
  requireRegistrationForAction,
  resolveRegistrationGapForAction,
} from "@/lib/auth/require-registration-for-action.server";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DB 함수 `community_post_like_set` 결과 (supabase/migrations/20271206200000_community_engagement_single_call.sql) */
type LikeSetResult = {
  ok?: boolean;
  error_code?: string | null;
  post_id?: string | null;
  author_id?: string | null;
  liked?: boolean | null;
  like_id?: string | null;
  like_count?: number | null;
};

type EngagementPostRow = {
  id?: string | null;
  user_id?: string | null;
  status?: string | null;
  is_deleted?: boolean | null;
  is_hidden?: boolean | null;
};

/** 공감 판정에 쓰는 글 칸 — id 확인과 한 번에 읽는다 (라운지 호출 줄이기 설계 2026-12-06 ①) */
const ENGAGEMENT_POST_COLUMNS = "id, user_id, status, is_deleted, is_hidden";

/**
 * 글 공개·작성자·차단 판정. 글 행은 `resolveCommunityPostGateRow` 가 id 확인과 함께 읽은 것을 받는다
 * (예전: id 확인 1번 + 같은 글 다시 읽기 1번).
 * 차단 확인 결과(`blockedEitherWay=false`)를 돌려줘 알림 단계가 같은 두 사람 확인을 다시 하지 않게 한다 (설계 ④).
 */
async function assertPostEngagementAllowed(post: EngagementPostRow, userId: string) {
  if (!post?.user_id) return { ok: false as const, status: 404, error: "not_found" };
  const authorId = String(post.user_id);
  const visible = isCommunityPostPubliclyVisible(post as never) || authorId === userId;
  if (!visible) return { ok: false as const, status: 404, error: "not_found" };
  if (await isBlockedEitherWay(userId, authorId)) {
    return { ok: false as const, status: 403, error: "community_like_blocked_relation" };
  }
  return {
    ok: true as const,
    authorId,
  };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const { postId } = await ctx.params;
  const raw = postId?.trim();
  if (!raw) return NextResponse.json({ ok: false }, { status: 400 });

  /**
   * `{ liked: boolean }` 를 보내면 그 상태로 맞춘다(멱등) — 재시도·동시 요청에도 결과가 같다 (CM-R-08).
   * 본문 없이 오면 기존 토글(구 클라이언트 호환).
   */
  let desired: boolean | null = null;
  try {
    const body = (await req.json()) as { liked?: unknown };
    if (typeof body?.liked === "boolean") desired = body.liked;
  } catch {
    desired = null;
  }

  try {
    /** 개발 샘플 글은 예전 경로 그대로 (운영 무관) */
    if (process.env.NODE_ENV !== "production" && getNeighborhoodDevSamplePost(raw)) {
      return await postLikeLegacy(raw, auth.userId, desired);
    }
    const sb = getSupabaseServer();
    /**
     * 가입 확인은 새로 넣을 때만 판정에 쓴다(설계 2026-11-21 §4 C — 해제·이미 공감은 가입 없이).
     * 넣을지 여부는 DB 함수 안에서 정해지므로 넣을 수 있는 요청(liked≠false)만 먼저 읽어 결과를 넘기고,
     * 함수가 「넣어야 하는데 가입 미완」이면 쓰기 없이 돌려준다 → 기존과 같은 가입 응답.
     */
    const registrationGap = desired === false ? null : await resolveRegistrationGapForAction(auth.userId);
    /** 글 찾기·공개·차단·공감 넣기/지우기·공감 수를 DB 함수 1번으로 (라운지 공감 호출 줄이기 2026-12-06 · 예전 5~7번) */
    const { data, error } = await sb.rpc("community_post_like_set", {
      p_user: auth.userId,
      p_post: raw,
      p_liked: desired,
      p_allow_insert: registrationGap === null,
    });
    if (error) {
      /** 함수가 아직 없는 DB — 예전 경로(배포 순서 무관). 다른 오류는 트랜잭션이 되돌려졌으므로 실패 응답만 */
      if (isMissingRpcError(error)) return await postLikeLegacy(raw, auth.userId, desired);
      return internalErrorResponse("like_failed", "[community/posts/like rpc]", error);
    }
    const r = (data ?? {}) as LikeSetResult;
    if (r.ok !== true) {
      const code = String(r.error_code ?? "");
      if (code === "post_not_found") return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      if (code === "not_found") return NextResponse.json({ ok: false, error: "not_found", code: "not_found" }, { status: 404 });
      if (code === "community_like_blocked_relation") {
        return NextResponse.json({ ok: false, error: code, code }, { status: 403 });
      }
      if (code === "registration_required" && registrationGap) return registrationGapResponse(registrationGap);
      return internalErrorResponse("like_failed", "[community/posts/like rpc result]", new Error(code || "malformed"));
    }
    const id = String(r.post_id ?? "");
    const liked = r.liked === true;
    const authorId = String(r.author_id ?? "");
    const likeId = String(r.like_id ?? "").trim();
    if (liked && authorId && likeId) {
      const principalId = await loadCommunityImportPrincipalUserId(sb);
      const recipientIsRealMember = Boolean(authorId && (!principalId || authorId !== principalId));
      if (recipientIsRealMember) {
        keepAliveAfterResponse(notifyCommunityPostLikeReceived(sb, {
          postId: id,
          postAuthorUserId: authorId,
          likerUserId: auth.userId,
          likeId,
          /** DB 함수가 같은 트랜잭션에서(기억 없이) 두 사람 차단 없음을 확인했다 — 알림 단계 재확인 생략 (설계 ④) */
          blockCheckedRecipientIds: [authorId],
        }).catch(() => {}));
      }
    }
    invalidateCommunityPostDetailSharedCache([id]);
    return NextResponse.json({ ok: true, liked, like_count: Number(r.like_count ?? 0) });
  } catch (e) {
    return internalErrorResponse("like_failed", "[community/posts/like]", e);
  }
}

/**
 * 예전 경로 — DB 함수 `community_post_like_set` 이 없을 때(배포 순서)·개발 샘플 글. 응답·판정은 함수와 같다.
 */
async function postLikeLegacy(raw: string, userId: string, desired: boolean | null): Promise<NextResponse> {
  const auth = { userId };
  try {
    const found = await resolveCommunityPostGateRow<EngagementPostRow>(raw, ENGAGEMENT_POST_COLUMNS);
    if (!found) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const id = found.id;
    if (process.env.NODE_ENV !== "production" && getNeighborhoodDevSamplePost(id)) {
      const next = toggleNeighborhoodDevSamplePostLike(id, auth.userId);
      if (!next) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      return NextResponse.json({ ok: true, liked: next.liked, like_count: next.like_count, fallback: "dev_samples" });
    }
    const sb = getSupabaseServer();
    const gate = await assertPostEngagementAllowed(found.row, auth.userId);
    if (!gate.ok) {
      // 언어 사후 검토 — 문장 대신 코드. 화면(CommunityDetail)은 code → 키(`community_like_blocked_relation`)로 그린다.
      return NextResponse.json({ ok: false, error: gate.error, code: gate.error }, { status: gate.status });
    }

    /** `desired` = 본문 `{ liked: boolean }`(멱등) · 없으면 토글 (CM-R-08) — POST 가 읽어 넘긴다 */
    const { data: ex } = await sb
      .from("community_post_likes")
      .select("id")
      .eq("post_id", id)
      .eq("user_id", auth.userId)
      .maybeSingle();
    const liked = desired ?? !ex;
    if (liked === Boolean(ex)) {
      // 이미 원하는 상태 — 변경 없음
    } else if (!liked) {
      const { error: delErr } = await sb
        .from("community_post_likes")
        .delete()
        .eq("post_id", id)
        .eq("user_id", auth.userId);
      if (delErr) {
        return internalErrorResponse("like_failed", "[community/posts/like delete]", delErr);
      }
    } else {
      /** 섞인 경로(설계 2026-11-21 §4 C, 재감사3 #2) — 추가만 가입 확인, 해제는 가입 없이 */
      const registrationGate = await requireRegistrationForAction(auth.userId);
      if (registrationGate) return registrationGate;
      const { data: likeRow, error: insErr } = await sb
        .from("community_post_likes")
        .insert({ post_id: id, user_id: auth.userId })
        .select("id")
        .single();
      if (insErr) {
        /** 동시 요청으로 이미 들어간 공감(UNIQUE 위반)은 성공으로 본다 */
        if ((insErr as { code?: string }).code !== "23505") {
          return internalErrorResponse("like_failed", "[community/posts/like insert]", insErr);
        }
      }
      const likeId = String((likeRow as { id?: string } | null)?.id ?? "").trim();
      if (liked && gate.authorId && likeId) {
        const principalId = await loadCommunityImportPrincipalUserId(sb);
        const recipientIsRealMember = Boolean(
          gate.authorId && (!principalId || gate.authorId !== principalId)
        );
        if (recipientIsRealMember) {
          keepAliveAfterResponse(notifyCommunityPostLikeReceived(sb, {
            postId: id,
            postAuthorUserId: gate.authorId,
            likerUserId: auth.userId,
            likeId,
            /** 위 `assertPostEngagementAllowed` 가 방금(기억 없이) 두 사람 차단 없음을 확인했다 — 알림 단계 재확인 생략 (설계 ④) */
            blockCheckedRecipientIds: [gate.authorId],
          }).catch(() => {}));
        }
      }
    }
    const { data: postAfter } = await sb.from("community_posts").select("like_count:display_like_count").eq("id", id).maybeSingle();
    const likeCount = Number((postAfter as { like_count?: number } | null)?.like_count ?? 0);

    invalidateCommunityPostDetailSharedCache([id]);
    return NextResponse.json({ ok: true, liked, like_count: likeCount });
  } catch (e) {
    return internalErrorResponse("like_failed", "[community/posts/like]", e);
  }
}


/**
 * DELETE — 본인 공감 해제 전용(최종 설계 C.0.3 A6 · S27). POST 토글 규칙·알림은 불변.
 * - 본인 행 삭제는 글 공개 여부(숨김·삭제)·차단 관계와 무관하게 허용(v2 D12) — 내 활동에서 정리 가능해야 함.
 * - 행이 없어도 200(멱등). 다른 회원의 행에는 영향 없음(`user_id = 세션`).
 * - `like_count` 는 기존 트리거/집계 그대로(이 라우트가 직접 쓰지 않음).
 */
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const { postId } = await ctx.params;
  const raw = postId?.trim();
  if (!raw) return NextResponse.json({ ok: false }, { status: 400 });

  try {
    const id = (await resolveCanonicalCommunityPostId(raw)) ?? raw;
    const sb = getSupabaseServer();
    const { error: delErr } = await sb
      .from("community_post_likes")
      .delete()
      .eq("post_id", id)
      .eq("user_id", auth.userId);
    if (delErr) {
      return NextResponse.json({ ok: false, error: "unlike_failed" }, { status: 500 });
    }
    invalidateCommunityPostDetailSharedCache([id]);
    return NextResponse.json({ ok: true, liked: false });
  } catch {
    return NextResponse.json({ ok: false, error: "unlike_failed" }, { status: 500 });
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { buildCommunityPostNotificationPath } from "@/lib/notifications/community-post-notification-destination";
import { buildCommunityCommentPath } from "@/lib/community/share/community-share-url";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { loadNotificationRecipientPushFacts } from "@/lib/notifications/notification-recipient-push-facts.server";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { notificationCopyMeta } from "@/lib/notifications/notification-stored-copy";
import { fetchNicknamesForUserIds } from "@/lib/chats/resolve-author-nickname";
import { getBlockedRelation } from "@/lib/community-messenger/social-relations";
import { isNotificationSuppressedForActor } from "@/lib/social/user-block-ssot";

function trimText(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 호출 라우트가 이 요청 안에서 방금(기억 없이) 「행위자 ↔ 받는 사람」 두 방향 차단 없음을 확인한 받는 사람 목록.
 * 목록에 있는 받는 사람은 같은 두 사람 차단 조회를 다시 하지 않는다 (라운지 호출 줄이기 설계 2026-12-06 ④).
 * 없거나 목록 밖 = 지금처럼 조회. 푸시 직전 안전 확인(`notification-delivery-safety-gate`)은 그대로다.
 */
function isRecipientBlockChecked(checked: readonly string[] | undefined, recipientId: string): boolean {
  if (!checked || checked.length === 0) return false;
  const id = trimText(recipientId);
  return Boolean(id) && checked.some((v) => trimText(v) === id);
}

/**
 * 받는 사람의 언어·알림 설정·푸시 대상을 DB 함수 1번으로 (2026-12-06 4번 — 예전 언어 2 + 설정 4 + 대상 2 = 8번).
 * 함수 없음·오류 = 지금 경로(언어만 여기서 읽고 설정·대상은 발송 함수가 읽음).
 */
async function loadRecipientContext(sb: SupabaseClient<any>, uid: string) {
  const facts = await loadNotificationRecipientPushFacts(sb, uid);
  if (facts) {
    return {
      language: facts.language,
      preloaded: { preferences: facts.preferences, targets: facts.targets },
    };
  }
  return { language: await loadNotificationUserLanguage(sb, uid), preloaded: null };
}

const POST_HREF = (postId: string) => buildCommunityPostNotificationPath(postId);

/**
 * Per-activity dedupe identity for community social notifications.
 * Must NOT collapse to postId alone — that permanently suppresses later comment/like/reply
 * under UNIQUE(user_id, dedupe_key) (see community_activity F9 forensic).
 *
 * Same activity retry → same key. Distinct activities → distinct keys.
 */
export function buildCommunityCommentNotificationDedupeKey(
  recipientUserId: string,
  commentId: string
): string {
  const recipient = trimText(recipientUserId);
  const id = trimText(commentId);
  return `community:${recipient}:community_comment:${id}`;
}

export function buildCommunityLikeNotificationDedupeKey(
  recipientUserId: string,
  likeRowId: string
): string {
  const recipient = trimText(recipientUserId);
  const id = trimText(likeRowId);
  return `community:${recipient}:community_like:${id}`;
}

export async function notifyCommunityPostCommentReceived(
  sb: SupabaseClient<any>,
  args: {
    postId: string;
    postAuthorUserId: string;
    commenterUserId: string;
    commentPreview: string;
    /** Canonical comment/reply row id — required for per-activity dedupe. */
    commentId: string;
    parentCommentAuthorUserId?: string | null;
    /** 라우트가 방금 기억 없이 차단 없음을 확인한 받는 사람 (위 `isRecipientBlockChecked`) */
    blockCheckedRecipientIds?: readonly string[];
  }
): Promise<void> {
  const postId = trimText(args.postId);
  const postAuthorId = trimText(args.postAuthorUserId);
  const commenterId = trimText(args.commenterUserId);
  const commentId = trimText(args.commentId);
  if (!postId || !commenterId || !commentId) return;
  // postAuthorUserId may be empty when caller skips author notify (e.g. imported origin).

  const nickMap = await fetchNicknamesForUserIds(sb, [commenterId]);
  // B-10: 대체 이름은 받는 사람 언어로(아래 수신자별) — 닉네임만 여기서 읽는다.
  const commenterNick = nickMap.get(commenterId)?.trim() || "";
  const preview = args.commentPreview.slice(0, 200);
  /** 알림 탭 → 그 댓글로 (감사 L8 · 설계 §6.5 「댓글로 이동」) */
  const linkUrl = buildCommunityCommentPath(postId, commentId);

  const recipients = new Set<string>();
  if (postAuthorId && postAuthorId !== commenterId) recipients.add(postAuthorId);
  const parentAuthor = trimText(args.parentCommentAuthorUserId);
  if (parentAuthor && parentAuthor !== commenterId) recipients.add(parentAuthor);
  if (recipients.size === 0) return;

  for (const uid of recipients) {
    const blockChecked = isRecipientBlockChecked(args.blockCheckedRecipientIds, uid);
    if (!blockChecked) {
      const relation = await getBlockedRelation(uid, commenterId);
      if (isNotificationSuppressedForActor(relation)) continue;
    }

    const { language, preloaded } = await loadRecipientContext(sb, uid);
    const commenterLabel = commenterNick || notifySafeT(language, "notify_peer_fallback");
    const isReply = parentAuthor === uid && parentAuthor !== postAuthorId;
    // 4절 문구 (docs/audit/notification-defect-fix-design-2026-10-28.md): 제목 = 누가 무엇을, 아이디(@…) 대신 「회원」.
    const name = commenterLabel.startsWith("@")
      ? notifySafeT(language, "notify_member_fallback_name")
      : commenterLabel;
    const title = isReply
      ? notifySafeT(language, "notify_community_reply_title", { vars: { name } })
      : notifySafeT(language, "notify_community_comment_title", { vars: { name } });
    const body =
      preview ||
      notifySafeT(language, "notify_community_comment_body", {
        vars: { name },
      });

    await appendUserNotification(sb, {
      user_id: uid,
      notification_type: "report",
      title,
      body,
      link_url: linkUrl,
      domain: "community_chat",
      ref_id: postId,
      dedupe_key: buildCommunityCommentNotificationDedupeKey(uid, commentId),
      push_kind: "community",
      block_checked_actor_id: blockChecked ? commenterId : null,
      preloaded_push_facts: preloaded,
      meta: {
        kind: "community_comment",
        post_id: postId,
        comment_id: commentId,
        commenter_id: commenterId,
        commenter_label: commenterLabel,
        ...notificationCopyMeta({
          titleKey: isReply ? "notify_community_reply_title" : "notify_community_comment_title",
          /** 본문이 댓글 미리보기(사람이 쓴 글)면 키를 두지 않는다 */
          messageKey: preview ? null : "notify_community_comment_body",
          vars: commenterNick && !commenterNick.startsWith("@") ? { name: commenterNick } : undefined,
          varKeys:
            commenterNick && !commenterNick.startsWith("@")
              ? undefined
              : { name: commenterNick ? "notify_member_fallback_name" : "notify_peer_fallback" },
        }),
      },
    });
  }
}

export async function notifyCommunityPostLikeReceived(
  sb: SupabaseClient<any>,
  args: {
    postId: string;
    postAuthorUserId: string;
    likerUserId: string;
    /** Canonical community_post_likes row id — required for per-activity dedupe. */
    likeId: string;
    /** 라우트가 방금 기억 없이 차단 없음을 확인한 받는 사람 (위 `isRecipientBlockChecked`) */
    blockCheckedRecipientIds?: readonly string[];
  }
): Promise<void> {
  const postId = trimText(args.postId);
  const postAuthorId = trimText(args.postAuthorUserId);
  const likerId = trimText(args.likerUserId);
  const likeId = trimText(args.likeId);
  if (!postId || !postAuthorId || !likerId || !likeId || postAuthorId === likerId) return;

  const blockChecked = isRecipientBlockChecked(args.blockCheckedRecipientIds, postAuthorId);
  if (!blockChecked) {
    const relation = await getBlockedRelation(postAuthorId, likerId);
    if (isNotificationSuppressedForActor(relation)) return;
  }

  const nickMap = await fetchNicknamesForUserIds(sb, [likerId]);
  const { language, preloaded } = await loadRecipientContext(sb, postAuthorId);
  // B-10: 대체 이름도 받는 사람 언어.
  const likerLabel = nickMap.get(likerId)?.trim() || notifySafeT(language, "notify_peer_fallback");

  await appendUserNotification(sb, {
    user_id: postAuthorId,
    notification_type: "report",
    title: notifySafeT(language, "notify_community_like_title"),
    body: notifySafeT(language, "notify_community_like_body", { vars: { name: likerLabel } }),
    link_url: POST_HREF(postId),
    domain: "community_chat",
    ref_id: postId,
    dedupe_key: buildCommunityLikeNotificationDedupeKey(postAuthorId, likeId),
    push_kind: "community",
    block_checked_actor_id: blockChecked ? likerId : null,
    preloaded_push_facts: preloaded,
    meta: {
      kind: "community_like",
      post_id: postId,
      like_id: likeId,
      liker_id: likerId,
      liker_label: likerLabel,
      ...notificationCopyMeta({
        titleKey: "notify_community_like_title",
        messageKey: "notify_community_like_body",
        vars: nickMap.get(likerId)?.trim() ? { name: likerLabel } : undefined,
        varKeys: nickMap.get(likerId)?.trim() ? undefined : { name: "notify_peer_fallback" },
      }),
    },
  });
}

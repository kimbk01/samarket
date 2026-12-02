/**
 * 커뮤니티 운영 조치 알림 (설계 §C-0-2 · C-17 · O-8 · O-11). 서버 전용 — 클라이언트에서 import 금지.
 * - 작성자: 숨김·삭제·복구·관리자 수정·고정
 * - 회원: 경고·커뮤니티 활동 제한·해제 (이의신청 안내 포함)
 * - 신고자: 「처리 완료」만 (조치 내용·피신고자 정보 비공개)
 * - 홍보 구매자: 종료·환급
 */
import "server-only";
import { buildMyReportDetailPath } from "@/lib/reports/my-report-paths";
import { buildSupportEnterHref } from "@/lib/support/support-enter-href";
import { buildSupportCaseRoute } from "@/lib/support/support-case-types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { buildCommunityPostNotificationPath } from "@/lib/notifications/community-post-notification-destination";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { notificationCopyMeta } from "@/lib/notifications/notification-stored-copy";
import {
  COMMUNITY_APPEAL_DECISION_NOTIFY_KEYS,
  COMMUNITY_CONTENT_MODERATION_TITLE_KEY,
  COMMUNITY_SANCTION_NOTIFY_KEYS,
} from "@/lib/notifications/community-auto-notification-keys";

/** 이의신청·문의 진입 (고객센터) — 참조 없는 기본 주소. 알림은 아래 참조 주소를 쓴다. */
export const COMMUNITY_APPEAL_HREF = "/support/enter";

/**
 * 정보 공유 어드민 4단계 B5 — 이의신청 알림 링크에 참조를 싣는다 (`/support/enter?category=…&referenceType=…&referenceId=…`).
 * 참조가 없으면 문의가 이의신청 분류(`supportAppealOrFilter`: 제재 참조 · 글/댓글 참조+신고 아님)에 들지 않는다.
 * 제재 = 계정(ACCOUNT, 허용 참조 COMMUNITY_SANCTION) · 지운 글/댓글 = 기타(OTHER, 허용 참조 COMMUNITY_POST/COMMENT).
 * 거래(`notify-trade-moderation.ts`)와 같은 함수 `buildSupportEnterHref`.
 */
export function communitySanctionAppealHref(sanctionId: string): string {
  return buildSupportEnterHref({ category: "ACCOUNT", referenceType: "COMMUNITY_SANCTION", referenceId: sanctionId });
}

export function communityContentAppealHref(target: { postId: string; commentId?: string | null }): string {
  return target.commentId
    ? buildSupportEnterHref({ category: "OTHER", referenceType: "COMMUNITY_COMMENT", referenceId: target.commentId })
    : buildSupportEnterHref({ category: "OTHER", referenceType: "COMMUNITY_POST", referenceId: target.postId });
}

function clip(v: unknown, max = 200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export type CommunityContentModerationKind = "hidden" | "deleted" | "restored" | "edited";

const CONTENT_TITLE_KEY = COMMUNITY_CONTENT_MODERATION_TITLE_KEY;
const SANCTION_KEYS = COMMUNITY_SANCTION_NOTIFY_KEYS;

const RESTRICTION_SCOPE_KEY = {
  post: "notify_community_restriction_scope_post",
  comment: "notify_community_restriction_scope_comment",
  all: "notify_community_restriction_scope_all",
} as const;

export async function notifyCommunityContentModerated(
  sb: SupabaseClient,
  args: {
    userId: string | null | undefined;
    postId: string;
    commentId?: string | null;
    kind: CommunityContentModerationKind;
    reason?: string | null;
    /** 같은 조치 재시도 시 중복 알림 방지 (감사 기록 ID 등) */
    dedupeId: string;
  }
): Promise<void> {
  const uid = clip(args.userId, 64);
  if (!uid || !args.postId) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  const target: "post" | "comment" = args.commentId ? "comment" : "post";
  const reason = clip(args.reason);
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "system",
    push_kind: "community",
    domain: "community_chat",
    ref_id: args.commentId ?? args.postId,
    dedupe_key: `community_moderation:${uid}:${target}:${args.kind}:${args.dedupeId}`,
    title: notifySafeT(lang, CONTENT_TITLE_KEY[target][args.kind]),
    body: reason
      ? notifySafeT(lang, "notify_community_mod_reason_body", { vars: { reason } })
      : notifySafeT(lang, "notify_community_mod_default_body"),
    link_url:
      args.kind === "deleted"
        ? communityContentAppealHref({ postId: args.postId, commentId: args.commentId })
        : buildCommunityPostNotificationPath(args.postId),
    meta: {
      kind: "community_moderation",
      action: args.kind,
      target_type: target,
      post_id: args.postId,
      ...(args.commentId ? { comment_id: args.commentId } : {}),
      ...(reason ? { reason } : {}),
      ...notificationCopyMeta({
        titleKey: CONTENT_TITLE_KEY[target][args.kind],
        messageKey: reason ? "notify_community_mod_reason_body" : "notify_community_mod_default_body",
        vars: reason ? { reason } : undefined,
      }),
    },
  });
}

/**
 * 회원 제재 알림. `period_changed` = 활동 제한 기간 변경(C9 · 본문은 제한 알림 본문 그대로) ·
 * `warning_withdrawn` = 경고 철회(C9). 같은 제재에 여러 번 생길 수 있는 알림(기간 변경)은 `dedupeId` 로 구분한다.
 */
export type CommunitySanctionNotifyKind = keyof typeof SANCTION_KEYS;

export async function notifyCommunitySanction(
  sb: SupabaseClient,
  args: {
    userId: string;
    sanctionId: string;
    kind: CommunitySanctionNotifyKind;
    restriction?: "post" | "comment" | "all" | null;
    endAt?: string | null;
    reason?: string | null;
    dedupeId?: string | null;
  }
): Promise<void> {
  const uid = clip(args.userId, 64);
  if (!uid) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  const reason = clip(args.reason);
  const scope = notifySafeT(lang, RESTRICTION_SCOPE_KEY[args.restriction ?? "all"]);
  const until = args.endAt
    ? new Date(args.endAt).toLocaleString(lang === "en" ? "en-PH" : "ko-KR", { timeZone: "Asia/Manila" })
    : notifySafeT(lang, "notify_community_restriction_permanent");
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "system",
    push_kind: "community",
    domain: "community_chat",
    ref_id: args.sanctionId,
    dedupe_key: `community_sanction:${uid}:${args.kind}:${args.sanctionId}${args.dedupeId ? `:${clip(args.dedupeId, 80)}` : ""}`,
    title: notifySafeT(lang, SANCTION_KEYS[args.kind].title),
    body: notifySafeT(lang, SANCTION_KEYS[args.kind].body, {
      vars: { scope, until, reason: reason || "-" },
    }),
    link_url:
      args.kind === "revoked" || args.kind === "warning_withdrawn" ? "/philife" : communitySanctionAppealHref(args.sanctionId),
    meta: {
      kind: "community_sanction",
      action: args.kind,
      sanction_id: args.sanctionId,
      ...(args.restriction ? { restriction: args.restriction } : {}),
      ...(args.endAt ? { end_at: args.endAt } : {}),
      ...notificationCopyMeta({
        titleKey: SANCTION_KEYS[args.kind].title,
        messageKey: SANCTION_KEYS[args.kind].body,
        vars: { until, reason: reason || "-" },
        varKeys: {
          scope: RESTRICTION_SCOPE_KEY[args.restriction ?? "all"],
          ...(args.endAt ? {} : { until: "notify_community_restriction_permanent" as const }),
        },
      }),
    },
  });
}

/**
 * 이의신청 판정 결과 알림 (정보 공유 어드민 4단계 C10 · 재감사 중간 2) — 인정·기각 모두 보낸다.
 * 관리자 답변(고객지원 답변)을 쓰지 않아도, 인정인데 해제·다시 공개할 것이 없어도 회원은 결과를 받는다.
 * 링크 = 그 이의신청 문의 화면. 같은 문의에 판정은 1번(DB unique)이라 dedupe = 문의 id.
 */
export async function notifyCommunityAppealDecided(
  sb: SupabaseClient,
  args: { userId: string; caseId: string; decision: "accepted" | "rejected"; reason?: string | null }
): Promise<void> {
  const uid = clip(args.userId, 64);
  const caseId = clip(args.caseId, 64);
  if (!uid || !caseId) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  const reason = clip(args.reason) || "-";
  const keys = COMMUNITY_APPEAL_DECISION_NOTIFY_KEYS[args.decision];
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "system",
    push_kind: "community",
    domain: "community_chat",
    ref_id: caseId,
    dedupe_key: `community_appeal_decided:${uid}:${caseId}`,
    title: notifySafeT(lang, keys.title),
    body: notifySafeT(lang, keys.body, { vars: { reason } }),
    link_url: buildSupportCaseRoute(caseId),
    meta: {
      kind: "community_sanction",
      action: `appeal_${args.decision}`,
      support_case_id: caseId,
      ...notificationCopyMeta({ titleKey: keys.title, messageKey: keys.body, vars: { reason } }),
    },
  });
}

/** 신고자에게는 처리 완료만 알린다 (O-11). */
export async function notifyCommunityReportProcessed(
  sb: SupabaseClient,
  args: { reporterId: string | null | undefined; reportId: string }
): Promise<void> {
  const uid = clip(args.reporterId, 64);
  if (!uid) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "system",
    push_kind: "community",
    domain: "community_chat",
    ref_id: args.reportId,
    dedupe_key: `community_report_processed:${uid}:${args.reportId}`,
    title: notifySafeT(lang, "notify_community_report_processed_title"),
    body: notifySafeT(lang, "notify_community_report_processed_body"),
    // 알림 최종 설계 §5-5 — 목적지 = 내 신고 건 상세 (이전: 커뮤니티 홈)
    link_url: buildMyReportDetailPath("community", args.reportId),
    meta: {
      kind: "community_report_processed",
      report_id: args.reportId,
      ...notificationCopyMeta({
        titleKey: "notify_community_report_processed_title",
        messageKey: "notify_community_report_processed_body",
      }),
    },
  });
}

export async function notifyCommunityPostPinned(
  sb: SupabaseClient,
  args: { userId: string | null | undefined; postId: string; pinnedAt: string }
): Promise<void> {
  const uid = clip(args.userId, 64);
  if (!uid) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "system",
    push_kind: "community",
    domain: "community_chat",
    ref_id: args.postId,
    dedupe_key: `community_pin:${uid}:${args.postId}:${args.pinnedAt}`,
    title: notifySafeT(lang, "notify_community_pinned_title"),
    body: notifySafeT(lang, "notify_community_pinned_body"),
    link_url: buildCommunityPostNotificationPath(args.postId),
    meta: {
      kind: "community_pinned",
      post_id: args.postId,
      ...notificationCopyMeta({ titleKey: "notify_community_pinned_title", messageKey: "notify_community_pinned_body" }),
    },
  });
}

export async function notifyCommunityPromotionEnded(
  sb: SupabaseClient,
  args: {
    userId: string | null | undefined;
    orderId: string;
    refundPoints: number;
    reason?: string | null;
  }
): Promise<void> {
  const uid = clip(args.userId, 64);
  if (!uid) return;
  const lang = await loadNotificationUserLanguage(sb, uid);
  const reason = clip(args.reason) || "-";
  const refund = Math.max(0, Math.floor(args.refundPoints || 0));
  await appendUserNotification(sb, {
    user_id: uid,
    notification_type: "commerce",
    push_kind: "community",
    ref_id: args.orderId,
    dedupe_key: `community_promotion_end:${uid}:${args.orderId}`,
    title: notifySafeT(lang, "notify_community_promotion_ended_title"),
    body: refund > 0
      ? notifySafeT(lang, "notify_community_promotion_ended_refund_body", { vars: { points: refund.toLocaleString(), reason } })
      : notifySafeT(lang, "notify_community_promotion_ended_body", { vars: { reason } }),
    link_url: "/mypage/points",
    meta: {
      kind: "community_promotion_ended",
      order_id: args.orderId,
      refund_points: refund,
      ...notificationCopyMeta({
        titleKey: "notify_community_promotion_ended_title",
        messageKey: refund > 0 ? "notify_community_promotion_ended_refund_body" : "notify_community_promotion_ended_body",
        vars: { points: refund.toLocaleString(), reason },
      }),
    },
  });
}

/**
 * 정보 공유 자동 알림 문구 키 — 단일 정의 (보내는 쪽 `notify-community-moderation.ts`·`community-social-inapp-notify.ts` 와
 * 어드민 「정보 공유 › 알림 (공통) › 자동 알림 문구」 보기 화면이 같은 키를 쓴다 · 설계 v2 §5-2 · D5).
 * 순수 상수 — 클라이언트·서버 모두 import 가능.
 */
import type { MessageKey } from "@/lib/i18n/messages";

export const COMMUNITY_CONTENT_MODERATION_TITLE_KEY = {
  post: {
    hidden: "notify_community_mod_post_hidden_title",
    deleted: "notify_community_mod_post_deleted_title",
    restored: "notify_community_mod_post_restored_title",
    edited: "notify_community_mod_post_edited_title",
  },
  comment: {
    hidden: "notify_community_mod_comment_hidden_title",
    deleted: "notify_community_mod_comment_deleted_title",
    restored: "notify_community_mod_comment_restored_title",
    edited: "notify_community_mod_comment_edited_title",
  },
} as const;

export const COMMUNITY_SANCTION_NOTIFY_KEYS = {
  warning: { title: "notify_community_sanction_warning_title", body: "notify_community_sanction_warning_body" },
  restriction: { title: "notify_community_sanction_restriction_title", body: "notify_community_sanction_restriction_body" },
  revoked: { title: "notify_community_sanction_revoked_title", body: "notify_community_sanction_revoked_body" },
  /** 정보 공유 어드민 4단계 C9 — 기간 변경(본문 = 제한 알림 본문) · 경고 철회 */
  period_changed: { title: "notify_community_sanction_period_changed_title", body: "notify_community_sanction_restriction_body" },
  warning_withdrawn: { title: "notify_community_sanction_warning_withdrawn_title", body: "notify_community_sanction_warning_withdrawn_body" },
} as const;

/** 정보 공유 어드민 4단계 C10 — 이의신청 판정 결과 (인정·기각 모두 회원에게 · 답변 유무와 무관) */
export const COMMUNITY_APPEAL_DECISION_NOTIFY_KEYS = {
  accepted: { title: "notify_community_appeal_accepted_title", body: "notify_community_appeal_accepted_body" },
  rejected: { title: "notify_community_appeal_rejected_title", body: "notify_community_appeal_rejected_body" },
} as const;

export type CommunityAutoNotificationRow = Readonly<{
  id: string;
  /** 누가 받는지 */
  audienceKey: MessageKey;
  titleKey: MessageKey;
  bodyKey: MessageKey | null;
}>;

const AUTHOR = "admin_info_share_auto_notify_to_author" as MessageKey;
const MEMBER = "admin_info_share_auto_notify_to_member" as MessageKey;
const REPORTER = "admin_info_share_auto_notify_to_reporter" as MessageKey;

/** 보기 화면 행 (보내는 코드가 쓰는 키 그대로 · 순서 = 작성자 조치 → 회원 제재 → 이의신청 판정 → 신고자 → 활동 알림) */
export const COMMUNITY_AUTO_NOTIFICATION_ROWS: readonly CommunityAutoNotificationRow[] = [
  ...(["post", "comment"] as const).flatMap((target) =>
    (["hidden", "deleted", "restored", "edited"] as const).map((kind) => ({
      id: `mod_${target}_${kind}`,
      audienceKey: AUTHOR,
      titleKey: COMMUNITY_CONTENT_MODERATION_TITLE_KEY[target][kind] as MessageKey,
      bodyKey: "notify_community_mod_reason_body" as MessageKey,
    }))
  ),
  ...(["warning", "restriction", "revoked", "period_changed", "warning_withdrawn"] as const).map((kind) => ({
    id: `sanction_${kind}`,
    audienceKey: MEMBER,
    titleKey: COMMUNITY_SANCTION_NOTIFY_KEYS[kind].title as MessageKey,
    bodyKey: COMMUNITY_SANCTION_NOTIFY_KEYS[kind].body as MessageKey,
  })),
  ...(["accepted", "rejected"] as const).map((decision) => ({
    id: `appeal_${decision}`,
    audienceKey: MEMBER,
    titleKey: COMMUNITY_APPEAL_DECISION_NOTIFY_KEYS[decision].title as MessageKey,
    bodyKey: COMMUNITY_APPEAL_DECISION_NOTIFY_KEYS[decision].body as MessageKey,
  })),
  { id: "report_processed", audienceKey: REPORTER, titleKey: "notify_community_report_processed_title", bodyKey: "notify_community_report_processed_body" },
  { id: "pinned", audienceKey: AUTHOR, titleKey: "notify_community_pinned_title", bodyKey: "notify_community_pinned_body" },
  { id: "comment", audienceKey: AUTHOR, titleKey: "notify_community_comment_title", bodyKey: "notify_community_comment_body" },
  { id: "reply", audienceKey: AUTHOR, titleKey: "notify_community_reply_title", bodyKey: "notify_community_comment_body" },
  { id: "like", audienceKey: AUTHOR, titleKey: "notify_community_like_title", bodyKey: "notify_community_like_body" },
];

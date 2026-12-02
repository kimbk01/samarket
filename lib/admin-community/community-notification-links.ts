/**
 * 정보 공유 › 알림 주소 (정보 공유 5단계 · 설계 §5-3 S3·S12 · §5-4) — 회원 상세·게시글 상세 「알림 보내기」가 같은 주소를 쓴다.
 * 받는 사람 「회원 지정」에 회원 id 를 채워 연다 (`AdminNotificationCampaignCreatePage` 의 `?userIds=`).
 */
export const COMMUNITY_NOTIFICATIONS_LIST_HREF = "/admin/community/notifications";
export const COMMUNITY_NOTIFICATIONS_COMPOSE_HREF = "/admin/community/notifications/new";

export function communityNotifyMemberHref(userId: string): string {
  return `${COMMUNITY_NOTIFICATIONS_COMPOSE_HREF}?userIds=${encodeURIComponent(userId)}`;
}

/** 게시글 상세 「작성자에게 알림」 — 받는 사람 「이 글 작성자」 + 그 글을 미리 골라 연다 */
export function communityNotifyPostAuthorHref(postId: string): string {
  return `${COMMUNITY_NOTIFICATIONS_COMPOSE_HREF}?postId=${encodeURIComponent(postId)}`;
}

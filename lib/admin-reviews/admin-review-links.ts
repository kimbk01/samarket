/**
 * 거래 후기 → 관리자 화면 주소 (클라이언트 안전). 재감사 v2 V-4: 「채팅방」은 관리자 채팅방 상세로
 * (사용자 앱 메신저 `tradeChatNotificationHref` 를 열지 않는다). 후기 `room_id` = product_chats.id →
 * `/admin/chats/<id>` 가 메신저 방을 찾아 관리자 방 상세로 보낸다.
 */
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";

export function adminReviewChatHref(review: { transactionId: string }, returnTo?: string | null): string {
  return withAdminReturnTo(`/admin/chats/${encodeURIComponent(review.transactionId)}`, returnTo);
}

export function adminReviewProductHref(review: { productId: string }, returnTo?: string | null): string {
  return withAdminReturnTo(`/admin/products/${encodeURIComponent(review.productId)}`, returnTo);
}

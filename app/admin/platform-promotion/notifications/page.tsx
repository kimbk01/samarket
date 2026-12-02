import { redirect } from "next/navigation";

/**
 * 옛 「알림」 안내 화면 — 버튼이 모두 알림 보내기로만 이어지고 초안 저장 기능이 없던 화면(감사 2026-12-02 페이지 4).
 * 1단계(Owner 「1단계 진행」 2026-12-02): 화면 삭제, 주소는 알림 보내기로 보낸다.
 */
export default function AdminPromotionNotificationsRedirectPage() {
  redirect("/admin/notifications");
}

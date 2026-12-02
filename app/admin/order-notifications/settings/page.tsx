import { redirect } from "next/navigation";

/** 옛 주소 — 알림음은 알림 메뉴 아래 `/admin/notifications/sounds` 로 통일 (알림 1단계 · 감사 2-1). */
export default function AdminOrderNotificationsSettingsRedirectPage() {
  redirect("/admin/notifications/sounds");
}

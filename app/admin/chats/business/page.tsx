import { redirect } from "next/navigation";
import { adminMenuLegacyRedirectTarget } from "@/lib/admin/admin-menu-legacy-redirects";

/** ALIAS — no CM domain `business`. 어드민 감사 4단계 G9: 주문 채팅 목록 하나 = 배달·매장 › 주문 › 주문 채팅. */
export default function AdminChatsBusinessPage() {
  redirect(adminMenuLegacyRedirectTarget("/admin/chats/business"));
}

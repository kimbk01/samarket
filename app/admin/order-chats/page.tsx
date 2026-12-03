import { redirect } from "next/navigation";
import { adminMenuLegacyRedirectTarget } from "@/lib/admin/admin-menu-legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/**
 * 옛 주문 채팅 목록 — 어드민 감사 4단계 G9 (2026-12-03): 주문 채팅 목록 하나 = 채팅방 목록의 배달 주문 거름
 * (옛 direct 주문 방·주문 번호·매장명 검색 포함 — `listAdminChatRoomsPaged`). 검색어·쪽·크기는 그대로 넘긴다.
 * 주문 한 건의 채팅 보기(`/admin/stores/orders/{orderId}/chat`)는 그대로다.
 */
export default async function AdminOrderChatsLegacyPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  const sp = await searchParams;
  const target = new URL(adminMenuLegacyRedirectTarget("/admin/order-chats"), "http://admin.local");
  for (const key of ["q", "page", "size"] as const) {
    const raw = sp[key];
    const v = Array.isArray(raw) ? raw[0] : raw;
    if (typeof v === "string" && v.trim()) target.searchParams.set(key, v.trim());
  }
  redirect(`${target.pathname}${target.search}`);
}

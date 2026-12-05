import { redirect } from "next/navigation";
import { BUYER_STORE_ORDERS_LIST_PATH } from "@/lib/delivery/customer/buyer-store-order-routes";

/** 레거시 마이페이지 주문 채팅 — canonical `/orders/store/:id/chat` 으로 수렴 */
export default async function MypageStoreOrderChatPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId: raw } = await params;
  const orderId = typeof raw === "string" ? raw.trim() : "";
  if (!orderId) redirect(BUYER_STORE_ORDERS_LIST_PATH);
  redirect(`/orders/store/${encodeURIComponent(orderId)}/chat`);
}

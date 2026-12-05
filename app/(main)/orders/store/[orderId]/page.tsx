import { redirect } from "next/navigation";
import {
  BUYER_STORE_ORDERS_LIST_PATH,
  buyerStoreOrderDetailPath,
} from "@/lib/delivery/customer/buyer-store-order-routes";

/** 레거시·딥링크 — 정본 주문 상세 `/mypage/store-orders/{id}` (디픽 S6) */
export default async function OrdersHubStoreOrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const id = typeof orderId === "string" ? orderId.trim() : "";
  if (!id) redirect(BUYER_STORE_ORDERS_LIST_PATH);
  redirect(buyerStoreOrderDetailPath(id));
}

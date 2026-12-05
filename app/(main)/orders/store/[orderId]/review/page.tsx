import { redirect } from "next/navigation";
import {
  BUYER_STORE_ORDERS_LIST_PATH,
  buyerStoreOrderReviewPath,
} from "@/lib/delivery/customer/buyer-store-order-routes";

/** 레거시 — 정본 후기 `/mypage/store-orders/{id}/review` (같은 폼 `StoreOrderReviewForm` · 디픽 S6) */
export default async function OrdersHubStoreOrderReviewPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const id = typeof orderId === "string" ? orderId.trim() : "";
  if (!id) redirect(BUYER_STORE_ORDERS_LIST_PATH);
  redirect(buyerStoreOrderReviewPath(id));
}

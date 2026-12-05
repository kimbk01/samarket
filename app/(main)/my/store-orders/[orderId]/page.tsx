import { redirect } from "next/navigation";
import {
  BUYER_STORE_ORDERS_LIST_PATH,
  buyerStoreOrderDetailPath,
} from "@/lib/delivery/customer/buyer-store-order-routes";

type PageProps = {
  params: Promise<{ orderId: string }>;
};

/** Legacy order detail — 정본 주문 상세 `/mypage/store-orders/{id}` (디픽 S6) */
export default async function LegacyMyRedirectPage({ params }: PageProps) {
  const { orderId: raw } = await params;
  const orderId = typeof raw === "string" ? raw.trim() : "";
  if (!orderId) redirect(BUYER_STORE_ORDERS_LIST_PATH);
  redirect(buyerStoreOrderDetailPath(orderId));
}

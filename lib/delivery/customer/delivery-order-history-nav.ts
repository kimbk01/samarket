import { OwnerRoutes } from "@/lib/business/owner-routes";
import { BUYER_STORE_ORDERS_LIST_PATH } from "@/lib/delivery/customer/buyer-store-order-routes";

/** 배달 헤더 document 아이콘 — 내정보 주문 내역(정본, 디픽 S6). 매장주만 매장 주문 목록. */
export function resolveDeliveryOrderHistoryHref(ownerStoreId?: string | null): string {
  const sid = (ownerStoreId ?? "").trim();
  if (sid) return OwnerRoutes.orders(sid);
  return BUYER_STORE_ORDERS_LIST_PATH;
}

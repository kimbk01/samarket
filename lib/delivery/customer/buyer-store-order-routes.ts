/**
 * 구매자 배달·매장 주문 주소 — 단일 정의 (디픽 S6 · 충돌 C-4 · 2026-12-05).
 * 정본: 목록 `/mypage/store-orders`(S30) · 상세 `/mypage/store-orders/{id}`(S31) · 후기 `…/review`(S33)
 * — 내정보 v3 통합 설계 `docs/mypage-v2/dibay-mypage-v3-final-integrated-spec.md`. UI-10(「정본 = `/orders?expand=`」)은 대체.
 * 옛 주소(`/orders`·`/orders?expand=`·`/orders/activity`·`/orders/store/{id}`·`/my/store-orders/{id}`)는 서버 redirect 로 이 주소에 도착한다.
 * 쿠폰·상품권 함(`/orders/activity?tab=coupons|gifts`)은 주문 내역이 아니라 그대로.
 */
import type { MemberOrderTab } from "@/lib/member-orders/types";
import type { StoreOrdersHubFilter } from "@/lib/delivery/customer/store-orders-hub-filter";

export const BUYER_STORE_ORDERS_LIST_PATH = "/mypage/store-orders";

/** 배달 허브 `orderFilter` → 내정보 탭 (receiving·preparing·delivering = 진행중) */
export function mypageStoreOrdersTabForHubFilter(filter: StoreOrdersHubFilter): MemberOrderTab {
  if (filter === "receiving" || filter === "preparing" || filter === "delivering") return "active";
  if (filter === "done") return "done";
  if (filter === "issue") return "issue";
  return "all";
}

export function buyerStoreOrdersListPath(tab?: MemberOrderTab | null): string {
  if (!tab || tab === "all") return BUYER_STORE_ORDERS_LIST_PATH;
  return `${BUYER_STORE_ORDERS_LIST_PATH}?tab=${encodeURIComponent(tab)}`;
}

export function buyerStoreOrderDetailPath(orderId: string): string {
  return `${BUYER_STORE_ORDERS_LIST_PATH}/${encodeURIComponent(orderId.trim())}`;
}

export function buyerStoreOrderReviewPath(orderId: string): string {
  return `${buyerStoreOrderDetailPath(orderId)}/review`;
}

/**
 * 옛 `/orders`·`/orders/activity` 쿼리 → 정본 주소. `expand=` 가 있으면 상세, 아니면 목록(+ `orderFilter` 탭).
 * `tab=chat`·`purchases`·`coupons`·`gifts` 는 호출하는 쪽이 먼저 처리한다.
 */
export function buyerStoreOrdersRedirectForLegacyQuery(input: {
  expand?: string | null;
  orderFilter?: StoreOrdersHubFilter | null;
}): string {
  const expand = input.expand?.trim();
  if (expand) return buyerStoreOrderDetailPath(expand);
  return buyerStoreOrdersListPath(input.orderFilter ? mypageStoreOrdersTabForHubFilter(input.orderFilter) : null);
}

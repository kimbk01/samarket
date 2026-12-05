/**
 * 디픽 S6 (2026-12-05) — 구매자 주문 주소 정본 `/mypage/store-orders` · 옛 `/orders` 계열은 서버 redirect.
 */
import { describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public url: string) {
    super(`redirect:${url}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  notFound: () => {
    throw new Error("not_found");
  },
}));
vi.mock("@/components/orders/customer-commerce/CustomerCommerceHubPage", () => ({
  CustomerCommerceHubPage: () => null,
}));
vi.mock("@/components/auth/GuestIntroPanelGate", () => ({
  GuestIntroPanelGate: ({ children }: { children: unknown }) => children,
}));

import {
  buyerStoreOrderDetailPath,
  buyerStoreOrderReviewPath,
  buyerStoreOrdersListPath,
  mypageStoreOrdersTabForHubFilter,
} from "@/lib/delivery/customer/buyer-store-order-routes";
import { buyerStoreOrderDetailPath as navDetailPath } from "@/lib/delivery/customer/navigate-to-buyer-store-order-detail";
import { ordersHubHref } from "@/lib/delivery/customer/store-orders-hub-filter";
import { resolveDeliveryOrderHistoryHref } from "@/lib/delivery/customer/delivery-order-history-nav";
import OrdersPage from "@/app/(main)/orders/page";
import DeliveryActivityPage from "@/app/(main)/orders/activity/page";
import OrdersStoreDetailPage from "@/app/(main)/orders/store/[orderId]/page";
import LegacyMyDetailPage from "@/app/(main)/my/store-orders/[orderId]/page";
import OrdersStoreReviewPage from "@/app/(main)/orders/store/[orderId]/review/page";

async function redirectOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    if (e instanceof RedirectSignal) return e.url;
    throw e;
  }
}

describe("S6 buyer-store-order-routes", () => {
  it("상세·후기·목록·필터 매핑", () => {
    expect(buyerStoreOrderDetailPath(" o 1 ")).toBe("/mypage/store-orders/o%201");
    expect(navDetailPath("abc")).toBe("/mypage/store-orders/abc");
    expect(buyerStoreOrderReviewPath("abc")).toBe("/mypage/store-orders/abc/review");
    expect(buyerStoreOrdersListPath()).toBe("/mypage/store-orders");
    expect(buyerStoreOrdersListPath("all")).toBe("/mypage/store-orders");
    expect(buyerStoreOrdersListPath("done")).toBe("/mypage/store-orders?tab=done");
    expect(mypageStoreOrdersTabForHubFilter("receiving")).toBe("active");
    expect(mypageStoreOrdersTabForHubFilter("preparing")).toBe("active");
    expect(mypageStoreOrdersTabForHubFilter("delivering")).toBe("active");
    expect(mypageStoreOrdersTabForHubFilter("done")).toBe("done");
    expect(mypageStoreOrdersTabForHubFilter("issue")).toBe("issue");
    expect(mypageStoreOrdersTabForHubFilter("all")).toBe("all");
    expect(ordersHubHref("receiving")).toBe("/mypage/store-orders?tab=active");
    expect(resolveDeliveryOrderHistoryHref(null)).toBe("/mypage/store-orders");
  });
});

describe("S6 옛 주소 redirect", () => {
  const sp = (o: Record<string, string>) => Promise.resolve(o);
  it("/orders?expand=A → /mypage/store-orders/A", async () => {
    expect(await redirectOf(() => OrdersPage({ searchParams: sp({ expand: "A" }) }))).toBe("/mypage/store-orders/A");
  });
  it("/orders?orderFilter=done → ?tab=done, /orders → 목록", async () => {
    expect(await redirectOf(() => OrdersPage({ searchParams: sp({ orderFilter: "done" }) }))).toBe(
      "/mypage/store-orders?tab=done"
    );
    expect(await redirectOf(() => OrdersPage({ searchParams: sp({}) }))).toBe("/mypage/store-orders");
  });
  it("/orders?tab=chat&room=R → 채팅 (그대로)", async () => {
    const url = await redirectOf(() =>
      OrdersPage({ searchParams: sp({ tab: "chat", room: "11111111-1111-4111-8111-111111111111" }) })
    );
    expect(url).toMatch(/^\/chats\/11111111-1111-4111-8111-111111111111\?source=chat_room/);
  });
  it("/orders/activity?tab=gifts → 허브 유지, tab 없음 → 목록", async () => {
    expect(await redirectOf(() => DeliveryActivityPage({ searchParams: sp({ tab: "gifts" }) }))).toBeNull();
    expect(await redirectOf(() => DeliveryActivityPage({ searchParams: sp({ tab: "coupons" }) }))).toBeNull();
    expect(await redirectOf(() => DeliveryActivityPage({ searchParams: sp({}) }))).toBe("/mypage/store-orders");
  });
  it("/orders/store/X·/my/store-orders/X → 상세, /orders/store/X/review → 후기", async () => {
    const params = Promise.resolve({ orderId: "X" });
    expect(await redirectOf(() => OrdersStoreDetailPage({ params }))).toBe("/mypage/store-orders/X");
    expect(await redirectOf(() => LegacyMyDetailPage({ params: Promise.resolve({ orderId: "X" }) }))).toBe(
      "/mypage/store-orders/X"
    );
    expect(await redirectOf(() => OrdersStoreReviewPage({ params: Promise.resolve({ orderId: "X" }) }))).toBe(
      "/mypage/store-orders/X/review"
    );
  });
});

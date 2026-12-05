/**
 * 디픽 감사 D17 (2026-12-06) — 옛 주문 주소 `/orders` 상수 → 정본 `BUYER_STORE_ORDERS_LIST_PATH`.
 * 누를 때마다 redirect 1번 더 가던 이동을 0회로.
 */
import { describe, expect, it, vi } from "vitest";

const redirects: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));

import { BUYER_STORE_ORDERS_LIST_PATH } from "@/lib/delivery/customer/buyer-store-order-routes";
import {
  DEFAULT_DELIVERY_FAB_ITEMS,
  isMainBottomNavFabHrefActive,
} from "@/lib/main-menu/resolve-main-bottom-nav-fab";
import { DIBAY_ORDERS_HUB_FALLBACK } from "@/lib/navigation/resolve-dibay-back-target";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";
import MypageStoreOrderChatPage from "@/app/(main)/mypage/store-orders/[orderId]/chat/page";

describe("D17 정본 주문 목록 주소", () => {
  it("배달 FAB 「주문」 기본 주소 = 정본, 옛 저장 주소도 활성 판정 유지", () => {
    const orders = DEFAULT_DELIVERY_FAB_ITEMS.find((i) => i.id === "fab_delivery_orders");
    expect(orders?.href).toBe(BUYER_STORE_ORDERS_LIST_PATH);
    expect(isMainBottomNavFabHrefActive("/mypage/store-orders/o1", BUYER_STORE_ORDERS_LIST_PATH)).toBe(true);
    expect(isMainBottomNavFabHrefActive("/orders/store/o1", BUYER_STORE_ORDERS_LIST_PATH)).toBe(true);
    expect(isMainBottomNavFabHrefActive("/mypage/store-orders", "/orders")).toBe(true);
  });

  it("뒤로 가기 대체 주소 = 정본", () => {
    expect(DIBAY_ORDERS_HUB_FALLBACK).toBe(BUYER_STORE_ORDERS_LIST_PATH);
  });

  it("옛 주문 상세·주문 채팅 1단 뒤로 = 정본, 죽은 `/orders` 분기 없음", () => {
    expect(resolveMainTier1Subpage("/orders/store/o1")?.backHref).toBe(BUYER_STORE_ORDERS_LIST_PATH);
    expect(resolveMainTier1Subpage("/orders/store/o1/chat")?.backHref).toBe(BUYER_STORE_ORDERS_LIST_PATH);
    const legacy = resolveMainTier1Subpage("/orders", "?expand=o1");
    expect(legacy?.backHref).not.toBe("/orders");
  });

  it("주문 채팅 옛 주소 — 주문 id 없음 → 정본 목록으로 바로", async () => {
    redirects.length = 0;
    await expect(MypageStoreOrderChatPage({ params: Promise.resolve({ orderId: " " }) })).rejects.toThrow("NEXT_REDIRECT");
    expect(redirects).toEqual([BUYER_STORE_ORDERS_LIST_PATH]);
  });
});

import { describe, expect, it } from "vitest";
import {
  canonicalHubHref,
  hubOverviewHref,
  normalizeCommerceHubTab,
  normalizeGiftSubTab,
  parseCommerceHubState,
  parseCommerceHubTabParam,
  translateLegacyGiftWalletSearchParams,
  translateLegacyOrdersSearchParams,
} from "@/lib/delivery/customer/commerce-hub-nav";

describe("commerce-hub-nav", () => {
  it("normalizes hub tab", () => {
    expect(normalizeCommerceHubTab("gifts")).toBe("gifts");
    expect(normalizeCommerceHubTab("invalid")).toBe("orders");
  });

  it("bare activity URL defaults to orders (no overview)", () => {
    expect(parseCommerceHubTabParam(new URLSearchParams(""))).toBeNull();
    const state = parseCommerceHubState(new URLSearchParams(""));
    expect(state.isOverview).toBe(false);
    expect(state.tab).toBe("orders");
  });

  it("explicit tab param selects domain body", () => {
    const state = parseCommerceHubState(new URLSearchParams("tab=gifts&giftTab=received"));
    expect(state.isOverview).toBe(false);
    expect(state.tab).toBe("gifts");
    expect(state.giftTab).toBe("received");
  });

  it("maps legacy gift wallet tabs", () => {
    expect(normalizeGiftSubTab("pending")).toBe("received");
    expect(normalizeGiftSubTab("sent")).toBe("sent");
  });

  it("translates legacy orders expand", () => {
    const sp = new URLSearchParams("expand=abc&orderFilter=receiving");
    const out = translateLegacyOrdersSearchParams(sp);
    expect(out.get("tab")).toBe("orders");
    expect(out.get("expand")).toBe("abc");
    expect(out.get("orderFilter")).toBe("receiving");
  });

  it("translates legacy gift wallet pending tab", () => {
    const out = translateLegacyGiftWalletSearchParams(new URLSearchParams("tab=pending"));
    expect(out.get("tab")).toBe("gifts");
    expect(out.get("giftTab")).toBe("received");
  });

  it("builds canonical hub href", () => {
    expect(canonicalHubHref("gifts", { giftTab: "received" })).toBe(
      "/orders/activity?tab=gifts&giftTab=received"
    );
  });

  it("디픽 S6 — 주문 탭 주소는 정본 /mypage/store-orders (허브 redirect 를 거치지 않음)", () => {
    expect(hubOverviewHref()).toBe("/mypage/store-orders");
    expect(hubOverviewHref({ from: "delivery-activity" })).toBe("/mypage/store-orders?from=delivery-activity");
    expect(canonicalHubHref("orders")).toBe("/mypage/store-orders");
    expect(canonicalHubHref("orders", { expand: "abc" })).toBe("/mypage/store-orders/abc");
    expect(canonicalHubHref("orders", { orderFilter: "receiving" })).toBe("/mypage/store-orders?tab=active");
    expect(canonicalHubHref("coupons")).toBe("/orders/activity?tab=coupons");
  });

  it("D17 — 주문 탭도 from·refresh 쿼리 보존", () => {
    expect(canonicalHubHref("orders", { from: "stores", refresh: true })).toBe("/mypage/store-orders?from=stores&refresh=1");
    expect(canonicalHubHref("orders", { orderFilter: "done", from: "cart" })).toBe("/mypage/store-orders?tab=done&from=cart");
    expect(canonicalHubHref("orders", { expand: "o1", refresh: true })).toBe("/mypage/store-orders/o1?refresh=1");
  });
});

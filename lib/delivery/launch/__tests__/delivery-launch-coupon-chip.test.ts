/**
 * S21 (2026-12-05) — 모집 주 버튼 「쿠폰」 칩 글자는 매장 상태별.
 * 매장 없음 「쿠폰 받기」 · 심사 중 「승인되면 무료」 · 승인 「무료 적용 중」. 칩은 무료 기간이면 모든 상태에 유지.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, prefetch: _p, ...rest }: { children: unknown; href: string; prefetch?: boolean }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/components/i18n/AppLanguageProvider", async () => {
  const { safeTranslate } = await import("@/lib/i18n/safe-translate");
  const value = { language: "ko", t: (k: string) => safeTranslate("ko", k as never) };
  return { useI18n: () => value };
});
vi.mock("@/lib/delivery/launch/use-delivery-store-owner-entry", () => ({ useDeliveryStoreOwnerEntry: () => null }));
vi.mock("@/components/support/SupportContextProvider", () => ({ SupportContextProvider: () => null }));

import { storeCommerceUiMessages } from "@/lib/i18n/catalog/store-commerce-ui";
import {
  DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE,
  deliveryLaunchCouponChipKey,
  deliveryLaunchCouponChipLabel,
} from "@/lib/delivery/launch/delivery-launch-contract";
import { DeliveryRecruitingPrimary } from "@/components/delivery/launch/DeliveryRecruitingSurface";

const KINDS = ["empty", "pending", "approved"] as const;

describe("S21 deliveryLaunchCouponChipKey", () => {
  it("세 상태 → 세 키, ko·en 문구가 있고 서로 다름", () => {
    const keys = KINDS.map((k) => deliveryLaunchCouponChipKey(k));
    expect(keys).toEqual([
      "delivery_recruiting_coupon_chip",
      "delivery_recruiting_coupon_chip_pending",
      "delivery_recruiting_coupon_chip_approved",
    ]);
    for (const lang of ["ko", "en"] as const) {
      const texts = keys.map((k) => storeCommerceUiMessages[lang][k]);
      for (const v of texts) expect(v.length).toBeGreaterThan(0);
      expect(new Set(texts).size).toBe(3);
    }
    expect(deliveryLaunchCouponChipLabel("empty", "ko")).toBe("쿠폰 받기");
    expect(deliveryLaunchCouponChipLabel("approved", "en")).toBe("Free now");
  });
});

describe("S21 DeliveryRecruitingPrimary 칩 렌더", () => {
  const state = { ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, freePromoActive: true };
  const owner = (kind: "empty" | "approved") =>
    ({
      entry: { titleKey: "mypage_hub_store_apply", href: "/my/business", approvalStatusForBadge: null },
      gate: { kind },
      storeId: kind === "empty" ? null : "s1",
    }) as never;

  it("approved 칩 글자 ≠ 「쿠폰 받기」, empty 는 「쿠폰 받기」 유지", () => {
    const approved = renderToStaticMarkup(createElement(DeliveryRecruitingPrimary, { state, owner: owner("approved") }));
    expect(approved).toContain("무료 적용 중");
    expect(approved).not.toContain("쿠폰 받기");
    const empty = renderToStaticMarkup(createElement(DeliveryRecruitingPrimary, { state, owner: owner("empty") }));
    expect(empty).toContain("쿠폰 받기");
  });
});

/**
 * S23 (2026-12-05) — 매장 상세 영업 상태 문구 = 목록과 같은 4가지.
 * 영업시간 밖 매장 → 「영업종료」 (예전: 열림이 아니면 무조건 「준비중」).
 */
import "@/lib/i18n/admin-catalog";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => createElement("a", { href }, children),
}));
vi.mock("@/components/i18n/AppLanguageProvider", async () => {
  const { safeTranslate } = await import("@/lib/i18n/safe-translate");
  const value = {
    language: "ko",
    t: (k: string, p?: Record<string, string | number>) => safeTranslate("ko", k as never, { vars: p }),
  };
  return { useI18n: () => value };
});
vi.mock("@/components/dibay/DeliveryMediaImage", () => ({ DeliveryMediaImage: () => null }));
vi.mock("@/components/common/SamarketThumbnail", () => ({ SamarketThumbnail: () => null }));
vi.mock("@/lib/ui/use-rubber-band-at-document-top", () => ({ useRubberBandAtDocumentTop: () => ({ stretch: 0 }) }));

import { StoreOrderHeroSummary } from "@/components/stores/store-order-detail/StoreOrderHeroSummary";
import { resolveStoreDisplayStatus } from "@/lib/stores/store-discovery-eligibility";
import { storeDisplayStatusToneClass } from "@/lib/stores/store-display-status-label";

function renderHero(displayStatus: "open" | "preparing" | "resting" | "closed") {
  const props = {
    storeName: "Store",
    heroImageUrl: null,
    ratingAvg: null,
    reviewCount: 0,
    recentOrderCount: 0,
    deliveryMeta: {
      weekdaysLine: "",
      deliveryHoursLine: "",
      paymentMethodsLine: "",
      publicNotices: [],
      freeDeliveryOverPhp: null,
      deliveryNotice: "",
      avgDeliveryTimeLabel: "",
      breakTimeLabel: "",
      avgChatResponseLabel: "",
    },
    commerceExtras: {
      minOrderPhp: null,
      deliveryFeePhp: null,
      freeDeliveryOverPhp: null,
      deliveryCourierLabel: null,
      deliveryFeeMode: null,
      deliveryFeeStrikeReferencePhp: null,
    },
    deliveryAvailable: true,
    pickupAvailable: false,
    displayStatus,
    commerce: null,
    fulfillmentMode: "local_delivery",
    onFulfillmentChange: () => {},
    storeInfoHref: "/stores/s/info",
    directions: null,
    viewerFavorited: false,
    favoriteBusy: false,
    onFavoriteClick: () => {},
  };
  return renderToStaticMarkup(createElement(StoreOrderHeroSummary, props as never));
}

describe("S23 매장 상세 상태 문구", () => {
  it("영업시간 밖(수동 닫힘) 매장 → 「영업종료」, 「준비중」 아님", () => {
    const status = resolveStoreDisplayStatus({ business_hours_json: null, is_open: false, delivery_available: true });
    expect(status).toBe("closed");
    const html = renderHero(status);
    expect(html).toContain("영업종료");
    expect(html).not.toContain("준비중");
  });

  it("쉬는 시간 → 「휴식중」, 열림 → 「영업중」", () => {
    expect(renderHero("resting")).toContain("휴식중");
    expect(renderHero("open")).toContain("영업중");
  });

  it("상단 줄 알약 색은 목록 카드와 같은 토큰 (구조 확인)", () => {
    expect(storeDisplayStatusToneClass("open")).toBe("bg-sam-success-soft text-sam-success");
    expect(storeDisplayStatusToneClass("resting")).toBe("bg-sam-warning-soft text-sam-warning");
    expect(storeDisplayStatusToneClass("preparing")).toBe("bg-sam-warning-soft text-sam-warning");
    expect(storeDisplayStatusToneClass("closed")).toBe("bg-sam-surface-muted text-sam-muted");
  });
});

// @vitest-environment jsdom
/**
 * S22 (2026-12-05) — 매장 상세 「받을 수 있는 쿠폰」 줄.
 * 카드 0 → 렌더 없음 · 카드 2 → 「쿠폰 2장」 · 받기 → claim 호출·「받음」 · 샘플(enabled=false) → 조회 0회.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", async () => {
  const { safeTranslate } = await import("@/lib/i18n/safe-translate");
  const value = {
    language: "ko",
    t: (k: string, p?: Record<string, string | number>) => safeTranslate("ko", k as never, { vars: p }),
    safeT: (k: string, o?: Parameters<typeof safeTranslate>[2]) => safeTranslate("ko", k as never, o),
  };
  return { useI18n: () => value };
});
vi.mock("@/components/ui/dibay-overlay/DibayBottomSheet", () => ({
  DibayBottomSheet: ({ open, title, children }: { open: boolean; title?: ReactNode; children: ReactNode }) =>
    open ? (
      <div data-sheet>
        <h2>{title}</h2>
        {children}
      </div>
    ) : null,
}));
vi.mock("@/lib/ui/network-policy", () => ({
  scheduleWhenBrowserIdle: (cb: () => void) => {
    cb();
    return 1;
  },
  cancelScheduledWhenBrowserIdle: () => {},
}));
const toasts: string[] = [];
vi.mock("@/lib/stores/store-detail-toast-ui-store", () => ({
  showStoreDetailToast: (_id: string, m: string) => toasts.push(m),
}));
const loginPrompts: string[] = [];
vi.mock("@/lib/auth/require-auth-action", () => ({
  promptLoginAfterUnauthorized: (a: string) => loginPrompts.push(a),
}));

let viewerId = "guest";
vi.mock("@/hooks/useRegionViewerUserId", () => ({ useRegionViewerUserId: () => viewerId }));

import { StoreDetailCouponRow } from "@/components/stores/store-detail/StoreDetailCouponRow";
import {
  fetchStoreClaimableCoupons,
  resetStoreClaimableCouponsMemoryForTest,
  storeClaimableCouponsMemorySizeForTest,
  STORE_DETAIL_CLAIMABLE_COUPONS_MAX_ENTRIES,
} from "@/lib/stores/store-detail-claimable-coupons-client";
import { safeTranslate } from "@/lib/i18n/safe-translate";

function card(campaignId: string, detailState: "claim" | "held" | "unusable", benefitLabel = "₱50") {
  return {
    entitlementId: "",
    campaignId,
    couponNumber: null,
    couponNumberLegacy: false,
    storeId: "st1",
    storeName: "Store",
    storeSlug: "store",
    logoUrl: null,
    menuPreviewTitles: [],
    menuPreviewIsPromotional: true,
    title: `쿠폰 ${campaignId}`,
    titleIsCustomerOpaque: false,
    purposeKey: "general",
    customerDescription: null,
    benefitLabel,
    maxDiscountLabel: null,
    minOrderPhp: 300,
    targetKey: null,
    validUntilLabel: "12월 31일",
    providerKey: "store",
    issuerRoleKey: "owner",
    walletStatusKey: "store_coupon_wallet_status_available",
    bucket: "available",
    orderNo: null,
    redeemedOrderId: null,
    usedOnLabel: null,
    cta: "none",
    selectableInCart: false,
    detailState,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let host: HTMLDivElement;
let root: Root;

function respond(cards: unknown[]) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/me/store-coupons/claimable")) {
      return new Response(JSON.stringify({ ok: true, authed: true, cards }), { status: 200 });
    }
    if (url === "/api/me/store-coupons/claim" && init?.method === "POST") {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetStoreClaimableCouponsMemoryForTest();
  viewerId = "guest";
  toasts.length = 0;
  loginPrompts.length = 0;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("S22 StoreDetailCouponRow", () => {
  it("카드 0장 → 아무것도 그리지 않음", async () => {
    respond([]);
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(host.innerHTML).toBe("");
  });

  it("받기 가능 2장 → 「쿠폰 2장」, 시트에서 받기 → claim 호출·「받음」", async () => {
    respond([card("c1", "claim"), card("c2", "claim", "10%"), card("c3", "unusable")]);
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    const row = host.querySelector("[data-store-detail-coupon-row] button") as HTMLButtonElement;
    expect(row.textContent).toContain("쿠폰 2장");
    act(() => row.click());
    expect(host.querySelector("[data-sheet]")?.textContent).toContain("받을 수 있는 쿠폰");
    const claimBtn = host.querySelector('[data-store-detail-coupon-claim="c1"]') as HTMLButtonElement;
    act(() => claimBtn.click());
    await flush();
    const claimCall = fetchMock.mock.calls.find((c) => c[0] === "/api/me/store-coupons/claim");
    expect(claimCall?.[1]).toMatchObject({ method: "POST", body: JSON.stringify({ campaign_id: "c1" }) });
    expect(host.querySelector('[data-store-detail-coupon-card="held"]')?.textContent).toContain("받음");
    expect(toasts).toContain("쿠폰을 받았어요. 주문할 때 자동으로 적용돼요");
  });

  it("비로그인 받기(401) → 기존 로그인 창", async () => {
    respond([card("c1", "claim")]);
    fetchMock.mockImplementation(async (url: string) =>
      String(url).startsWith("/api/me/store-coupons/claimable")
        ? new Response(JSON.stringify({ ok: true, authed: false, cards: [card("c1", "claim")] }), { status: 200 })
        : new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401 })
    );
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    act(() => (host.querySelector("[data-store-detail-coupon-row] button") as HTMLButtonElement).click());
    act(() => (host.querySelector('[data-store-detail-coupon-claim="c1"]') as HTMLButtonElement).click());
    await flush();
    expect(loginPrompts).toEqual(["delivery_order"]);
  });

  it("샘플·판매 차단(enabled=false) → 조회 0회", async () => {
    respond([card("c1", "claim")]);
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled={false} />));
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.innerHTML).toBe("");
  });

  it("D14 — 마지막 쿠폰을 받아도 열린 시트는 그대로, 닫으면 줄이 사라짐", async () => {
    respond([card("c1", "claim")]);
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    act(() => (host.querySelector("[data-store-detail-coupon-row] button") as HTMLButtonElement).click());
    act(() => (host.querySelector('[data-store-detail-coupon-claim="c1"]') as HTMLButtonElement).click());
    await flush();
    expect(host.querySelector("[data-sheet]")).not.toBeNull();
    expect(host.querySelector('[data-store-detail-coupon-card="held"]')?.textContent).toContain("받음");
    expect(host.querySelector("[data-store-detail-coupon-row]")).toBeNull();
  });

  it("D13 — 비로그인 기억은 로그인 사용자에게 재사용하지 않음 (로그인 직후 다시 조회)", async () => {
    respond([card("c1", "claim")]);
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    respond([card("c1", "held")]);
    viewerId = "u-1";
    act(() => root.render(<StoreDetailCouponRow storeId="st1" enabled />));
    await flush();
    const claimableCalls = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith("/api/me/store-coupons/claimable"));
    expect(claimableCalls).toHaveLength(2);
    expect(host.querySelector("[data-store-detail-coupon-row]")).toBeNull();
  });
});

describe("D13 기억 키·정리", () => {
  function okFetch() {
    return vi.fn(async () => new Response(JSON.stringify({ ok: true, authed: true, cards: [] }), { status: 200 }));
  }

  it("사용자마다 다른 기억 — 같은 사용자 60초 안은 재사용", async () => {
    const f = okFetch();
    await fetchStoreClaimableCoupons("st1", { userId: "", nowMs: 1_000, fetchImpl: f as unknown as typeof fetch });
    await fetchStoreClaimableCoupons("st1", { userId: "u-1", nowMs: 2_000, fetchImpl: f as unknown as typeof fetch });
    await fetchStoreClaimableCoupons("st1", { userId: "u-1", nowMs: 3_000, fetchImpl: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("쓸 때 만료 항목 정리·최대 50개", async () => {
    const f = okFetch();
    for (let i = 0; i < 70; i++) {
      await fetchStoreClaimableCoupons(`s${i}`, { userId: "u", nowMs: 1_000 + i, fetchImpl: f as unknown as typeof fetch });
    }
    expect(storeClaimableCouponsMemorySizeForTest()).toBe(STORE_DETAIL_CLAIMABLE_COUPONS_MAX_ENTRIES);
    await fetchStoreClaimableCoupons("late", { userId: "u", nowMs: 200_000, fetchImpl: f as unknown as typeof fetch });
    expect(storeClaimableCouponsMemorySizeForTest()).toBe(1);
  });
});

describe("D15 영어 쿠폰 개수", () => {
  it("1장도 자연스러운 영어", () => {
    expect(safeTranslate("en", "store_detail_coupon_row_count" as never, { vars: { count: 1 } })).toBe("Coupons: 1");
  });
});

// @vitest-environment jsdom
/**
 * 디픽 재감사 2026-12-06 D12 — 팝업 신청 화면은 Cash 잔액 조회가 실패해도 신청 버튼이 켜져 있었다
 * (배너 신청 화면은 「잔액을 불러오지 못했어요 · 다시 시도」 + 버튼 끔).
 * 시험: 실제 화면을 그려 잔액 조회 실패 → 안내·버튼 끔, 성공 → 안내 없음·버튼 켜짐. 판정 함수 표.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform-popup/owner-popup-new-sales-gate", () => ({ OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED: true }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams("storeId=s-1&requestId=r-1"),
  usePathname: () => "/my/business/ads/popup",
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: unknown }) => <a href={href}>{children as never}</a>,
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("@/components/platform-popup/DibayPopupAd", () => ({ DibayPopupAd: () => <div data-popup-preview /> }));

import { OwnerPlatformPopupApplyView } from "@/components/business/owner/ads/OwnerPlatformPopupApplyView";
import { isOwnerStoreCashBalanceFailed } from "@/lib/stores/advertising/owner-store-cash-balance";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REQUEST = {
  id: "r-1",
  ownerUserId: "o-1",
  storeId: "s-1",
  requestStatus: "DRAFT",
  paymentStatus: "UNPAID",
  packageId: "p-1",
  priceMinor: 1000,
  currency: "BUSINESS_CASH",
  requestedSurfaces: ["GLOBAL"],
  requestedStartAt: null,
  requestedEndAt: null,
  timezone: "Asia/Manila",
  ctaType: "store",
  ctaTarget: "s-1",
  externalUrl: null,
  suppressionMode: "none",
  suppressionDurationSeconds: null,
  creativeAssetPath: "p.png",
  creativeAssetUrl: "https://cdn.example/p.png",
  creativeAltText: null,
  revisionReason: null,
  rejectionReason: null,
  adminCampaignId: null,
  submitIdempotencyKey: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  submittedAt: null,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubFetch(delivery: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/me/delivery-ads")) return delivery();
      if (url.startsWith("/api/me/platform-popup-packages")) {
        return json({
          ok: true,
          packages: [
            { id: "p-1", code: "p1", name: "7d", currency: "BUSINESS_CASH", priceMinor: 1000, durationDays: 7, isActive: true, sortOrder: 0 },
          ],
        });
      }
      if (url.startsWith("/api/me/platform-popup-requests/")) return json({ ok: true, item: REQUEST });
      return json({ ok: false }, 404);
    })
  );
}

const STORES = [{ id: "s-1", storeName: "A", eligible: true }];
let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<OwnerPlatformPopupApplyView />);
  });
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const submitBtn = () => document.querySelector<HTMLButtonElement>('[data-owner-platform-popup-submit="1"]');
const failedBox = () => document.querySelector('[data-owner-ads-balance-failed="1"]');

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("D12 팝업 신청 — 잔액 조회 실패면 신청 막음", () => {
  it("목록 조회 실패(500) → 안내 + 신청 버튼 끔", async () => {
    stubFetch(() => json({ ok: false }, 500));
    await mount();
    expect(failedBox()).not.toBeNull();
    expect(failedBox()!.textContent).toContain("owner_ads_balance_load_failed");
    expect(submitBtn()?.disabled).toBe(true);
  });

  it("고른 매장 잔액만 null → 안내 + 신청 버튼 끔", async () => {
    stubFetch(() => json({ ok: true, stores: STORES, businessCash: { byStoreId: { "s-1": null } } }));
    await mount();
    expect(failedBox()).not.toBeNull();
    expect(submitBtn()?.disabled).toBe(true);
  });

  it("잔액 정상 → 안내 없음 · 신청 버튼 켜짐", async () => {
    stubFetch(() => json({ ok: true, stores: STORES, businessCash: { byStoreId: { "s-1": 5000 } } }));
    await mount();
    expect(failedBox()).toBeNull();
    expect(submitBtn()?.disabled).toBe(false);
  });

  it("판정 함수 — 배너·팝업 공용", () => {
    expect(isOwnerStoreCashBalanceFailed({ loadFailed: true, byStoreId: { a: 1 }, storeId: "a" })).toBe(true);
    expect(isOwnerStoreCashBalanceFailed({ loadFailed: false, byStoreId: { a: null }, storeId: "a" })).toBe(true);
    expect(isOwnerStoreCashBalanceFailed({ loadFailed: false, byStoreId: { a: 0 }, storeId: "a" })).toBe(false);
    expect(isOwnerStoreCashBalanceFailed({ loadFailed: false, byStoreId: { a: null }, storeId: "" })).toBe(false);
    expect(isOwnerStoreCashBalanceFailed({ loadFailed: false, byStoreId: null, storeId: "a" })).toBe(false);
  });
});

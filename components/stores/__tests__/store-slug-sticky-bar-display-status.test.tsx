// @vitest-environment jsdom
/**
 * 디픽 감사 D4 (2026-12-06) — 매장 상세 상단 줄 영업 상태 알약은 상세 요약과 같은 입력
 * (판매 승인 `meta.canSell`·샘플 `meta.isSampleStore`) 으로 `resolveStoreDisplayStatus` 를 부른다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStoreDisplayStatus } from "@/lib/stores/store-discovery-eligibility";
import { readStorePublicSalesFlags } from "@/lib/stores/store-public-page-hydrate";

vi.mock("next/navigation", () => ({ usePathname: () => "/stores/s1" }));
vi.mock("@/components/ui/DibaySpinner", () => ({ DibaySpinner: () => null }));
vi.mock("@/components/stores/StoreDetailBackRow", () => ({ StoreDetailBackLink: () => null }));
vi.mock("@/lib/stores/use-store-favorite-toggle", () => ({
  useStoreFavoriteToggle: () => ({ viewerFavorited: false, favoriteBusy: false, toggleFavorite: () => {}, favoriteCount: 0 }),
}));
vi.mock("@/components/stores/StoreDetailStickyTopRow", () => ({
  StoreDetailStickyTopRow: ({ orderChrome }: { orderChrome: { displayStatus: string } | null }) => (
    <div data-status={orderChrome?.displayStatus ?? "none"} />
  ),
}));
let payload: unknown = null;
vi.mock("@/lib/stores/store-delivery-api-client", () => ({
  fetchStorePublicBySlugDeduped: async () => ({ status: 200, json: payload }),
}));

import { StoreSlugStickyBar } from "@/components/stores/StoreSlugStickyBar";

const store = {
  id: "st1",
  store_name: "S",
  slug: "s1",
  phone: null,
  district: null,
  city: null,
  region: null,
  profile_image_url: null,
  business_hours_json: null,
  is_open: true,
  delivery_available: true,
  pickup_available: true,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function renderWith(meta: Record<string, unknown>): Promise<string | null> {
  payload = { ok: true, store, meta };
  act(() => root.render(<StoreSlugStickyBar slug="s1" />));
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
  return host.querySelector("[data-status]")?.getAttribute("data-status") ?? null;
}

function detailSummaryStatus(meta: Record<string, unknown>): string {
  const f = readStorePublicSalesFlags(meta);
  return resolveStoreDisplayStatus({
    business_hours_json: store.business_hours_json,
    is_open: store.is_open,
    sales_allowed: f.salesAllowed,
    is_sample_store: f.isSampleStore,
    delivery_available: store.delivery_available,
  });
}

describe("D4 상단 줄 영업 상태 = 상세 요약", () => {
  it("판매 중지 매장(영업시간 안) → 상단 줄도 「closed」", async () => {
    const meta = { canSell: false, isSampleStore: false };
    expect(await renderWith(meta)).toBe("closed");
    expect(detailSummaryStatus(meta)).toBe("closed");
  });

  it("샘플 매장(판매 미승인) → 영업시간대로 「open」", async () => {
    const meta = { canSell: false, isSampleStore: true };
    expect(await renderWith(meta)).toBe("open");
    expect(detailSummaryStatus(meta)).toBe("open");
  });

  it("판매 승인 매장 → 「open」", async () => {
    expect(await renderWith({ canSell: true })).toBe("open");
  });
});

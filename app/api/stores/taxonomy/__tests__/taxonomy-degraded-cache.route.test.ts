/**
 * 디픽 감사 D16 (2026-12-06) — 메뉴 가용성 조회 실패 본문도 10초 캐시 (성공 60초).
 * 실패가 이어질 때 요청마다 업종·메뉴·가용성을 다시 읽지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/stores/store-public-shared-cache-generation", () => ({
  syncStorePublicReadCachesWithSharedGeneration: async () => {},
}));
const taxonomyLoads = vi.fn(async () => ({ categories: [], topics: [], subtopics: [], subtopicsTableMissing: false }));
vi.mock("@/lib/stores/load-store-taxonomy-rows", () => ({ loadStoreTaxonomyRows: () => taxonomyLoads() }));
vi.mock("@/lib/stores/product/stores-browse-scope-customer-meta", () => ({
  loadBrowseScopeCustomerTaxonomyPolicy: async () => ({ hiddenScopeKeys: [], displayTitles: {} }),
}));
let availabilityFailed = true;
const availabilityLoads = vi.fn(async () =>
  availabilityFailed ? { availability: {}, failed: true } : { availability: { events: true }, failed: false }
);
vi.mock("@/lib/stores/delivery-menus/load-delivery-menus.server", () => ({
  loadDeliveryMenuLinkAvailability: () => availabilityLoads(),
  loadDeliveryMenusPublic: async () => [],
}));

import { GET } from "@/app/api/stores/taxonomy/route";
import { clearStoreTaxonomyPublicServerCache } from "@/lib/stores/store-taxonomy-public-server-cache";

const T0 = Date.parse("2026-12-06T00:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  clearStoreTaxonomyPublicServerCache();
  taxonomyLoads.mockClear();
  availabilityLoads.mockClear();
  availabilityFailed = true;
});
afterEach(() => {
  vi.useRealTimers();
});

const call = () => GET(new Request("http://localhost/api/stores/taxonomy"));

describe("D16 taxonomy 부분 실패 본문 10초 캐시", () => {
  it("가용성 실패가 이어져도 10초 안 재조회 0, 10초 뒤 1회", async () => {
    const r1 = await call();
    expect(r1.status).toBe(200);
    await call();
    vi.setSystemTime(T0 + 9_000);
    await call();
    expect(availabilityLoads).toHaveBeenCalledTimes(1);
    expect(taxonomyLoads).toHaveBeenCalledTimes(1);
    vi.setSystemTime(T0 + 10_001);
    availabilityFailed = false;
    await call();
    expect(availabilityLoads).toHaveBeenCalledTimes(2);
  });

  it("성공 본문은 60초 캐시", async () => {
    availabilityFailed = false;
    await call();
    vi.setSystemTime(T0 + 59_000);
    const body = (await (await call()).json()) as { deliveryMenuLinkAvailability?: unknown };
    expect(body.deliveryMenuLinkAvailability).toEqual({ events: true });
    expect(availabilityLoads).toHaveBeenCalledTimes(1);
    vi.setSystemTime(T0 + 60_001);
    await call();
    expect(availabilityLoads).toHaveBeenCalledTimes(2);
  });
});

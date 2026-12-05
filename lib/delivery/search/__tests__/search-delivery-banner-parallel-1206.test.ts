/**
 * 디픽 재감사 2026-12-06 D2 — 검색 상단 배너 조회는 매장·메뉴 검색과 병렬.
 * 예전: 결과 계산이 끝난 뒤 배너 조회를 직렬로 기다려 검색 시간 = 검색 + 배너.
 * 시험: 매장 검색과 배너 캠페인 조회에 각각 가짜 지연 → 전체 시간이 합이 아니라 최대값에 가깝다.
 */
import { describe, expect, it, vi } from "vitest";

const DELAY_MS = 120;
const calls: string[] = [];

const STORE_ROW = {
  id: "s-1",
  slug: "s-1",
  store_name: "Chicken House",
  description: null,
  profile_image_url: null,
  rating_avg: 5,
  review_count: 0,
  district: null,
  city: null,
  region: null,
  lat: 14.6,
  lng: 121.0,
  delivery_radius_km: 10,
  store_kind: "real",
};

function delay<T>(v: T): Promise<T> {
  return new Promise((r) => setTimeout(() => r(v), DELAY_MS));
}

function fakeSb() {
  return {
    from(table: string) {
      calls.push(table);
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "eq", "or", "order", "not", "limit", "in"]) chain[m] = self;
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === "stores") return delay({ data: [STORE_ROW], error: null }).then(res);
        /** 배너 캠페인 표 — 진행 중 캠페인 0건 */
        if (table.includes("banner")) return delay({ data: [], error: null }).then(res);
        return Promise.resolve({ data: [], error: null }).then(res);
      };
      return chain;
    },
  };
}

vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => fakeSb() }));
vi.mock("@/lib/delivery/service-area/load-store-service-area-runtime-map", () => ({
  loadStoreServiceAreaRuntimeMap: async () => new Map(),
}));
vi.mock("@/lib/delivery/load-delivery-serviceability-runtime", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    loadDeliveryServiceabilityRuntimeContext: async () => ({
      policy: { enabled: false, source: "straight", defaultMaxKm: 10, overDistanceBehavior: "exclude" },
      overrides: { stores: {} },
    }),
  };
});

import { searchDeliveryDomain } from "@/lib/delivery/search/search-delivery";

describe("D2 검색 상단 배너 조회 병렬", () => {
  it("배너 조회 지연이 매장 검색 지연에 더해지지 않는다 · 캠페인 0건이면 배너 표 조회 1회", async () => {
    calls.length = 0;
    const t0 = Date.now();
    const r = await searchDeliveryDomain({
      q: "chicken",
      origin: { userId: "u-1", source: "saved_address", lat: 14.6, lng: 121.0, canonicalLguId: null },
    });
    const elapsed = Date.now() - t0;
    expect(r.ok).toBe(true);
    expect(r.stores.map((s) => s.id)).toEqual(["s-1"]);
    expect(r.searchTopBanner ?? null).toBeNull();
    /** 직렬이면 ≥ 2 × DELAY_MS */
    expect(elapsed).toBeLessThan(DELAY_MS * 2 - 20);
    expect(calls.filter((t) => t.includes("banner"))).toHaveLength(1);
  });
});

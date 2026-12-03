/**
 * 홈 선반 직렬 사슬 설계 2026-12-04 §5-1·§5-5 — `GET /api/home/stores-shelf` 동작 시험.
 *
 * - 같은 입력이면 배달 탭 홈 피드(`/api/stores/home-feed`)와 같은 매장이 후보가 되고 같은 상태가 나온다
 *   (두 라우트가 공용 판정 함수 `loadDeliveryHomeCandidates` 를 쓴다) — 새 순위 방식·옛 방식(롤백) 둘 다.
 * - 쓰지 않는 단계(상품 선반·인기 메뉴·캠페인·인기 기간 집계·구성 정책·커머스 설정·끼워 넣기)를 부르지 않는다.
 * - 고르기(세션 유지 / 안 나온 매장 먼저)·메뉴 후보·광고 표시·게이트·실패 처리.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const S = {
  near: "a1111111-0000-4000-8000-000000000001",
  far: "a2222222-0000-4000-8000-000000000002",
  noDelivery: "a3333333-0000-4000-8000-000000000003",
  closed: "a4444444-0000-4000-8000-000000000004",
  sample: "a5555555-0000-4000-8000-000000000005",
};

const h = vi.hoisted(() => ({
  origin: null as Record<string, unknown> | null,
  authorityNew: true,
  rankFail: false,
  rankCalls: 0,
  live30dCalls: 0,
  live30d: null as Record<string, number> | null,
  candidateCalls: 0,
  skipped: { commerce: 0, campaigns: 0, policy: 0, insertion: 0, popularStats: 0, rideTime: 0 },
  storesConfig: null as unknown,
  products: [] as Record<string, unknown>[],
  rows: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/i18n/request-app-language", () => ({ resolveRequestAppLanguageOr: async () => "ko" }));
vi.mock("@/lib/stores/try-supabase-stores", () => {
  const chain = (table: string): unknown => {
    const self: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq", "order", "limit", "is", "not", "gte", "lte", "filter", "or", "neq"]) {
      self[m] = () => self;
    }
    self.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: table === "store_products" ? h.products : [], error: null }).then(ok);
    return self;
  };
  return {
    tryGetSupabaseForStores: () => ({ from: (t: string) => chain(t), rpc: async () => ({ data: [], error: null }) }),
  };
});
vi.mock("@/lib/auth/get-route-user-id", () => ({
  getRouteUserId: async () => (h.origin?.userId as string | null | undefined) ?? null,
}));
vi.mock("@/lib/stores/store-list-delivery-origin", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/store-list-delivery-origin")>()),
  resolveStoreListDeliveryOrigin: async () => h.origin,
}));
vi.mock("@/lib/delivery/load-delivery-serviceability-runtime", async (orig) => ({
  ...(await orig<typeof import("@/lib/delivery/load-delivery-serviceability-runtime")>()),
  loadDeliveryServiceabilityRuntimeContext: async () => ({
    policy: { enabled: true, defaultMaxKm: 5 },
    overrides: { stores: {} },
  }),
}));
vi.mock("@/lib/delivery/delivery-ops-settings", () => ({
  loadDeliveryRideTimeSource: async () => {
    h.skipped.rideTime += 1;
    return "store";
  },
}));
vi.mock("@/lib/stores/store-public-shared-cache-generation", () => ({
  syncStorePublicReadCachesWithSharedGeneration: async () => {},
}));
vi.mock("@/lib/home/load-home-layout-server", () => ({
  loadHomeLayoutServerCached: async () => ({ source: "db", config: { stores: h.storesConfig }, revision: null }),
}));
vi.mock("@/lib/stores/load-commerce-settings", async (orig) => {
  const real = await orig<typeof import("@/lib/stores/load-commerce-settings")>();
  return {
    ...real,
    loadCommerceSettings: async (...a: Parameters<typeof real.loadCommerceSettings>) => {
      h.skipped.commerce += 1;
      return real.loadCommerceSettings(...a);
    },
  };
});
vi.mock("@/lib/stores/load-store-popular-product-stats-batch", () => ({
  loadStorePopularProductStatsBatch: async () => {
    h.skipped.popularStats += 1;
    return { status: "ok", byStoreId: new Map() };
  },
}));
vi.mock("@/lib/stores/composition/stores-composition-home-feed-meta", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/composition/stores-composition-home-feed-meta")>()),
  loadHomeFeedCompositionPolicyMeta: async () => {
    h.skipped.policy += 1;
    return null;
  },
}));
vi.mock("@/lib/stores/composition/stores-composition-home-insertion-meta", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/composition/stores-composition-home-insertion-meta")>()),
  loadStoresHomeInsertionMeta: async () => {
    h.skipped.insertion += 1;
    return null;
  },
}));
vi.mock("@/lib/stores/load-store-discovery-campaigns-for-home", () => ({
  loadActiveStoreDiscoveryCampaignsForHome: async () => {
    h.skipped.campaigns += 1;
    return { status: "ok", byStoreId: new Map() };
  },
  attachDiscoveryCampaignsToHomeFeedStores: async (_sb: unknown, stores: unknown[]) => ({ status: "ok", stores }),
  mapDiscoveryCampaignHomePayload: (r: unknown) => r,
}));
vi.mock("@/lib/stores/discovery/store-discovery-ranking-authority", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/discovery/store-discovery-ranking-authority")>()),
  isStoreDiscoveryRankingAuthorityNew: () => h.authorityNew,
  resolveStoreDiscoveryRankingAuthority: () => (h.authorityNew ? "new" : "old"),
}));
vi.mock("@/lib/stores/discovery/load-store-discovery-ranked-live", () => ({
  loadHomeDiscoveryRankedForLive: async () => {
    h.rankCalls += 1;
    if (h.rankFail) return { ok: false, status: "unavailable" };
    return {
      ok: true,
      rows: h.rows,
      ranked: [],
      eligibilityRankById: new Map(h.rows.map((r, i) => [String(r.id), i])),
      // 순위 단계 범위 밖 지도는 일부러 비워 둔다 — 최종 판정은 공용 판정 함수(거리 정책)가 정한다
      outOfRangeById: new Map(),
      distById: new Map(h.rows.map((r) => [String(r.id), null])),
      completedOrders30dById: new Map(h.rows.map((r) => [String(r.id), 2])),
      serviceAreaById: new Map(),
    };
  },
}));
vi.mock("@/lib/stores/store-discovery-candidate", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/store-discovery-candidate")>()),
  loadHomeDiscoveryCandidateRows: async () => {
    h.candidateCalls += 1;
    return { status: "ok", rows: h.rows };
  },
}));
vi.mock("@/lib/stores/store-discovery-popular-store", async (orig) => ({
  ...(await orig<typeof import("@/lib/stores/store-discovery-popular-store")>()),
  loadStoreCompletedOrderCount30dMapWithStatus: async (_sb: unknown, ids: string[]) => {
    h.live30dCalls += 1;
    const live = h.live30d;
    return {
      status: "ok",
      counts: new Map(ids.map((id) => [id, live ? (live[id] ?? 0) : 2])),
    };
  },
}));

import { GET as shelfGET } from "@/app/api/home/stores-shelf/route";
import { GET as feedGET } from "@/app/api/stores/home-feed/route";
import { clearStoreHomeFeedServerCache } from "@/lib/stores/store-home-feed-server-cache";
import { filterHomeStorePool } from "@/lib/home/home-store-pool";
import { DEFAULT_HOME_LAYOUT, cloneHomeLayout, type HomeStoresConfig } from "@/lib/home/home-layout-contract";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";
import type { HomeStoresShelfResponse } from "@/lib/home/home-stores-shelf-contract";

function member(userId = "user-a") {
  return {
    source: "saved_address",
    userId,
    addressId: "addr-1",
    placeId: null,
    lat: 14.5,
    lng: 121,
    addressIdentity: "ident",
    canonicalLguId: null,
    cacheKeyPart: ["addr", userId, "addr-1", "", "14.500000", "121.000000", "ident", ""].join(":"),
  };
}

function row(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    slug: `slug-${id.slice(0, 4)}`,
    store_name: `Store ${id.slice(0, 4)}`,
    owner_user_id: null,
    region: null,
    city: null,
    district: null,
    lat: 14.5005,
    lng: 121.0005,
    profile_image_url: null,
    description: null,
    is_open: true,
    business_hours_json: null,
    created_at: "2026-01-01",
    first_listed_at: "2026-01-01T00:00:00Z",
    rating_avg: 4,
    review_count: 1,
    delivery_available: true,
    pickup_available: true,
    visit_available: false,
    is_featured: false,
    store_categories: { slug: "food", name: "음식" },
    ...over,
  };
}

function product(id: string, storeId: string, sort: number) {
  return {
    id,
    store_id: storeId,
    title: `메뉴 ${id}`,
    price: 100,
    discount_price: null,
    thumbnail_url: "https://cdn.example.com/m.jpg",
    is_featured: false,
    is_owner_recommended: false,
    sort_order: sort,
    admin_review_status: null,
    store_menu_sections: null,
  };
}

function autoConfig(over: Partial<HomeStoresConfig> = {}): HomeStoresConfig {
  return { ...cloneHomeLayout(DEFAULT_HOME_LAYOUT).stores, mode: "auto", autoCategorySlugs: [], autoFilter: "all", showCount: 2, ...over };
}

async function shelf(qs = "mode=rotate") {
  const res = await shelfGET(new Request(`http://localhost/api/home/stores-shelf?${qs}`));
  return { status: res.status, json: (await res.json()) as HomeStoresShelfResponse & Record<string, unknown> };
}
async function feed() {
  const res = await feedGET(new Request("http://localhost/api/stores/home-feed"));
  return { status: res.status, json: (await res.json()) as { stores: StoreHomeFeedItem[] } & Record<string, unknown> };
}

beforeEach(() => {
  clearStoreHomeFeedServerCache();
  h.origin = member();
  h.authorityNew = true;
  h.rankFail = false;
  h.rankCalls = 0;
  h.live30dCalls = 0;
  h.live30d = null;
  h.candidateCalls = 0;
  h.skipped = { commerce: 0, campaigns: 0, policy: 0, insertion: 0, popularStats: 0, rideTime: 0 };
  h.storesConfig = autoConfig();
  h.rows = [
    row(S.near),
    row(S.far, { lat: 15.5, lng: 121 }), // 약 111km — 거리 정책 5km 밖
    row(S.noDelivery, { delivery_available: false }),
    row(S.closed, { is_open: false }),
    row(S.sample, { is_sample_store: true }),
  ];
  h.products = [
    product("p1", S.near, 1),
    product("p2", S.near, 2),
    product("p3", S.closed, 1),
    product("p4", S.sample, 1),
    product("p5", S.far, 1),
  ];
});

describe("같은 입력 → 배달 탭 홈 피드와 같은 후보·상태 (공용 판정 함수)", () => {
  for (const authority of ["new", "old"] as const) {
    it(`순위 방식 ${authority}`, async () => {
      h.authorityNew = authority === "new";
      h.storesConfig = autoConfig({ showCount: 5 });
      const f = await feed();
      const s = await shelf();
      expect(f.status).toBe(200);
      expect(s.status).toBe(200);
      const feedPool = filterHomeStorePool(f.json.stores, h.storesConfig as HomeStoresConfig, { requireOpen: false });
      // 범위 밖(far)·배달 끔(noDelivery)은 둘 다 빠지고, 영업 끝(closed)·샘플은 둘 다 후보
      expect(feedPool.map((x) => x.id).sort()).toEqual([S.closed, S.near, S.sample].sort());
      expect(s.json.stores.map((x) => x.id)).toEqual(feedPool.map((x) => x.id));
      const feedStatus = new Map(f.json.stores.map((x) => [x.id, x.status] as const));
      for (const st of s.json.stores) expect(st.status).toBe(feedStatus.get(st.id));
      expect(s.json.meta?.ranking_authority).toBe(authority);
      if (authority === "old") expect(h.candidateCalls).toBe(2);
      else expect(h.rankCalls).toBe(2);
    });
  }
});

describe("「최근 주문 있는 매장」 = home-feed 와 같은 30일 주문 원장 집계", () => {
  it("recent_orders 이면 원장 집계로 거르고, 결과가 배달 탭 피드 거르기와 같다", async () => {
    h.storesConfig = autoConfig({ showCount: 5, autoFilter: "recent_orders" });
    h.live30d = { [S.sample]: 3 };
    const f = await feed();
    h.live30dCalls = 0;
    const s = await shelf();
    expect(s.status).toBe(200);
    expect(h.live30dCalls).toBe(1);
    const feedPool = filterHomeStorePool(f.json.stores, h.storesConfig as HomeStoresConfig, { requireOpen: false });
    expect(feedPool.map((x) => x.id)).toEqual([S.sample]);
    expect(s.json.stores.map((x) => x.id)).toEqual([S.sample]);
  });

  it("다른 거르기(all)에서는 원장 집계를 부르지 않는다", async () => {
    h.storesConfig = autoConfig({ autoFilter: "all" });
    const s = await shelf();
    expect(s.status).toBe(200);
    expect(h.live30dCalls).toBe(0);
  });
});

describe("쓰지 않는 단계를 부르지 않는다", () => {
  it("상품 선반 통계·캠페인·구성 정책·끼워 넣기·커머스 설정·배달 시간 기준 0회", async () => {
    const s = await shelf();
    expect(s.status).toBe(200);
    expect(h.skipped).toEqual({ commerce: 0, campaigns: 0, policy: 0, insertion: 0, popularStats: 0, rideTime: 0 });
  });
});

describe("고르기·메뉴 후보", () => {
  it("안 나온 매장 먼저 (seen = id 앞 8글자) · 보일 수 + 3 이하 · 메뉴 후보 동봉", async () => {
    h.storesConfig = autoConfig({ showCount: 2 });
    const s = await shelf(`mode=rotate&seen=${S.near.slice(0, 8)}`);
    const ids = s.json.stores.map((x) => x.id);
    expect(ids[ids.length - 1]).toBe(S.near);
    expect(ids.length).toBeLessThanOrEqual(5);
    const near = s.json.stores.find((x) => x.id === S.near)!;
    expect(near.menus.map((m) => m.id)).toEqual(["p1", "p2"]);
    expect(Object.keys(near).sort()).toEqual(
      ["adLabel", "id", "isSampleStore", "menus", "nameKo", "primaryNameKo", "profileImageUrl", "regionLabel", "slug", "status"].sort()
    );
  });

  it("세션 모드 = 이번 세션에 고른 매장 유지", async () => {
    const s = await shelf(`mode=session&keep=${S.sample.slice(0, 8)}`);
    expect(s.json.stores[0]?.id).toBe(S.sample);
  });

  it("직접 고르기 = 어드민 순서 · 광고 표시 · 범위 밖 매장은 고른 목록에 있어도 제외", async () => {
    h.storesConfig = autoConfig({
      mode: "manual",
      picks: [
        { storeId: S.sample, adLabel: true, menuMode: "auto", productIds: [] },
        { storeId: S.far, adLabel: false, menuMode: "auto", productIds: [] },
        { storeId: S.near, adLabel: false, menuMode: "manual", productIds: ["p2"] },
      ] as HomeStoresConfig["picks"],
    });
    const s = await shelf();
    expect(s.json.stores.map((x) => [x.id, x.adLabel])).toEqual([
      [S.sample, true],
      [S.near, false],
    ]);
    expect(s.json.stores[1]!.menus.map((m) => m.id)).toEqual(["p2"]);
  });
});

describe("게이트·실패", () => {
  it("비회원 = login_required (DB 판정 없음)", async () => {
    h.origin = { ...member(), userId: null, source: "none" };
    const s = await shelf();
    expect(s.status).toBe(200);
    expect(s.json.viewer_gate).toBe("login_required");
    expect(s.json.stores).toEqual([]);
    expect(h.rankCalls).toBe(0);
  });

  it("저장 주소 없는 회원 = address_required", async () => {
    h.origin = { ...member(), source: "none", addressId: null, lat: null, lng: null };
    const s = await shelf();
    expect(s.json.viewer_gate).toBe("address_required");
    expect(h.rankCalls).toBe(0);
  });

  it("새 순위 실패 = 500 (옛 순위로 넘어가지 않음)", async () => {
    h.rankFail = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await shelf();
    expect(s.status).toBe(500);
    expect(s.json.error).toBe("discovery_ranking_unavailable");
    expect(h.candidateCalls).toBe(0);
    spy.mockRestore();
  });
});

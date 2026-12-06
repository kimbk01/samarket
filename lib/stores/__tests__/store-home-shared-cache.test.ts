/**
 * 매장 홈 공유 캐시 — 공개 콘텐츠 공유 캐시 3단계 (설계 store-home-shared-cache-design-2026-12-01.md).
 * - 공유 스냅샷 키·내용에 회원·주소·좌표 없음
 * - 후보 id 로 고른 결과 = 지금 직접 조회 결과(순서·상한·0 채우기·캠페인 기간 판정)
 * - 상품·이벤트 캠페인·구성 정책을 바꾸는 모든 파일이 캐시를 지운다
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const cacheCalls: { keyParts: string[]; tags: string[] }[] = [];
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: () => unknown, keyParts: string[], opts: { tags: string[] }) =>
    () => {
      cacheCalls.push({ keyParts, tags: opts.tags });
      return fn();
    },
  revalidateTag: vi.fn(),
}));
vi.mock("server-only", () => ({}));

let failStats = false;
const rpcCalls: { name: string; ids: string[] }[] = [];
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => {
    const q = (table: string) => {
      const rows: Record<string, unknown[]> = {
        stores: [{ id: "s1" }, { id: "s2" }],
        store_products: [],
      };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "gt", "lte", "in"]) chain[m] = () => chain;
      chain.range = async () => ({ data: rows[table] ?? [], error: null });
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(res);
      return chain;
    };
    return {
      from: q,
      rpc: async (name: string, args: { p_store_ids?: string[] }) => {
        rpcCalls.push({ name, ids: args?.p_store_ids ?? [] });
        return name.includes("popular") && failStats ? { data: null, error: { message: "boom" } } : { data: [], error: null };
      },
    };
  },
}));

import {
  pickStoreHomeExtrasForIds,
  readStoreHomeExtrasShared,
  STORE_HOME_EXTRAS_SHARED_TAG,
} from "@/lib/stores/store-home-extras-shared-cache.server";
import { STORE_PUBLIC_SHARED_CACHE_TAG } from "@/lib/stores/store-public-shared-cache-generation";

const product = (id: string, store: string, featured: boolean, sort: number) => ({
  id,
  store_id: store,
  title: id,
  price: 1,
  thumbnail_url: null,
  is_featured: featured,
  sort_order: sort,
});

describe("매장 홈 부가 정보 공유 스냅샷", () => {
  it("키·태그에 회원·주소·좌표 없음 — 설정값과 인기 기간뿐", async () => {
    cacheCalls.length = 0;
    const snap = await readStoreHomeExtrasShared({
      popularMenuWindowDays: 30,
      popularMenuTopN: 5,
      popularityWindows: [30, 7, 30],
      sinceForStats: () => "2026-11-01T00:00:00.000Z",
    });
    expect(snap).toBeDefined();
    expect(cacheCalls).toEqual([
      {
        keyParts: ["store-home-extras:v1", "30", "5", "7,30"],
        tags: [STORE_PUBLIC_SHARED_CACHE_TAG, STORE_HOME_EXTRAS_SHARED_TAG],
      },
    ]);
  });

  it("한 응답 상한(1000행)을 넘지 않게 매장 묶음으로 나눠 통계를 읽는다", async () => {
    rpcCalls.length = 0;
    await readStoreHomeExtrasShared({
      popularMenuWindowDays: 30,
      popularMenuTopN: 900,
      popularityWindows: [30],
      sinceForStats: () => "2026-11-01T00:00:00.000Z",
    });
    const stats = rpcCalls.filter((c) => c.name.includes("popular"));
    expect(stats.map((c) => c.ids)).toEqual([["s1"], ["s2"]]);
  });

  it("읽기 오류는 캐시하지 않고 undefined(호출부가 직접 읽음)", async () => {
    failStats = true;
    const snap = await readStoreHomeExtrasShared({
      popularMenuWindowDays: 30,
      popularMenuTopN: 5,
      popularityWindows: [30],
      sinceForStats: () => "2026-11-01T00:00:00.000Z",
    });
    failStats = false;
    expect(snap).toBeUndefined();
  });

  it("후보 id 로 고르기 = 직접 조회(순서 유지·전체 상한·없는 매장 0·캠페인 기간은 지금 시각으로)", () => {
    const now = Date.parse("2026-12-01T04:00:00Z");
    const snap = {
      products: [product("p1", "a", true, 1), product("p2", "x", true, 1), product("p3", "b", false, 0), product("p4", "a", false, 2)],
      popularStats: [
        { storeId: "a", productId: "p1", totalQty: 3, lastOrderedAt: "2026-11-30T00:00:00Z", popularRank: 1 },
        { storeId: "x", productId: "p2", totalQty: 9, lastOrderedAt: "2026-11-30T00:00:00Z", popularRank: 1 },
      ],
      orderCountsByDays: { "30": [{ store_id: "a", completed_order_count: 4 }, { store_id: "x", completed_order_count: 7 }] },
      campaigns: [
        { id: "c1", storeId: "a", campaignType: "event" as const, title: "지금", bodyCopy: null, startAt: "2026-11-30T00:00:00Z", endAt: "2026-12-02T00:00:00Z", isActive: true },
        { id: "c2", storeId: "b", campaignType: "promo" as const, title: "시작 전", bodyCopy: null, startAt: "2026-12-01T05:00:00Z", endAt: "2026-12-03T00:00:00Z", isActive: true },
      ],
    };
    const out = pickStoreHomeExtrasForIds(snap, ["a", "b"], [30], now);
    expect(out.products.map((p) => p.id)).toEqual(["p1", "p3", "p4"]);
    expect([...out.orderCountsByDays.get(30)!.counts]).toEqual([
      ["a", 4],
      ["b", 0],
    ]);
    expect(out.popularStats.byStoreId.get("a")?.map((r) => r.productId)).toEqual(["p1"]);
    expect(out.popularStats.byStoreId.has("x")).toBe(false);
    expect([...out.campaignsByStoreId.keys()]).toEqual(["a"]);
  });
});

/* ---------- 쓰기 지점 ---------- */
function listSourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === "__tests__" || name === "node_modules") continue;
        walk(p);
      } else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
  };
  for (const r of ["app", "lib", "services"]) walk(join(process.cwd(), r));
  return out;
}
const WRITE = [
  /from\(\s*"store_products"\s*\)\s*\.(insert|update|delete|upsert)\(/,
  /from\(\s*STORE_DISCOVERY_CAMPAIGN_TABLE\s*\)\s*\.(insert|update|delete|upsert)\(/,
];
/** 구성 정책 저장 함수(표 쓰기·CAS 함수)를 부르는 곳 — 정책 파일 자체는 클라이언트 화면도 가져가므로 서버 캐시를 가져오지 않는다(재검사 2026-12-06) */
const COMPOSITION_SAVE_CALL = /upsertCompositionPolicyOverrides(WithCas)?\(/;
const COMPOSITION_DB_FILE = "lib/stores/composition/stores-composition-policy-db.ts";
const CLEAR =
  /bumpStorePublicSharedCacheGeneration\(|invalidateStoreHomeExtrasSharedCache\(|invalidateStoreHomeCompositionSharedCache\(/;

describe("매장 홈 공유 캐시 — 쓰기 지점마다 지우기", () => {
  it("상품·이벤트 캠페인·구성 정책을 바꾸는 모든 파일이 캐시를 지운다", () => {
    const writers = listSourceFiles().filter((f) => WRITE.some((rx) => rx.test(readFileSync(f, "utf8"))));
    expect(writers.length).toBeGreaterThanOrEqual(5);
    const missing = writers
      .filter((f) => !CLEAR.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(process.cwd().length + 1));
    expect(missing).toEqual([]);
  });

  it("구성 정책 저장을 부르는 모든 서버 파일이 저장 뒤 구성 캐시를 지운다 · 정책 파일은 서버 캐시를 가져오지 않는다", () => {
    const callers = listSourceFiles()
      .map((f) => f.slice(process.cwd().length + 1))
      .filter((f) => f !== COMPOSITION_DB_FILE && COMPOSITION_SAVE_CALL.test(readFileSync(join(process.cwd(), f), "utf8")));
    expect(callers.length).toBeGreaterThanOrEqual(3);
    const missing = callers.filter(
      (f) => !/invalidateStoreHomeCompositionSharedCache\(/.test(readFileSync(join(process.cwd(), f), "utf8")),
    );
    expect(missing).toEqual([]);
    const db = readFileSync(join(process.cwd(), COMPOSITION_DB_FILE), "utf8");
    expect(db).not.toMatch(/\.server"|next\/cache/);
  });

  it("홈 피드 라우트는 배달 판정 값을 공유 캐시에 넣지 않는다(후보·거리·영역은 그대로 직접)", () => {
    const extras = readFileSync(join(process.cwd(), "lib/stores/store-home-extras-shared-cache.server.ts"), "utf8");
    for (const banned of ["store_delivery_service_areas", "get_store_discovery_shadow_wave", "user_addresses", "delivery_radius_km", "lat", "lng"]) {
      expect({ banned, found: new RegExp(`\\b${banned}\\b`).test(extras.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")) }).toEqual({ banned, found: false });
    }
  });
});

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidateTag, unstable_cache } from "next/cache";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { STORE_PUBLIC_SHARED_CACHE_TAG } from "@/lib/stores/store-public-shared-cache-generation";
import {
  loadStorePopularProductStatsBatch,
  normalizeStorePopularProductStatsByStore,
  type StorePopularProductStatRow,
  type StorePopularProductStatsLoadResult,
} from "@/lib/stores/load-store-popular-product-stats-batch";
import {
  loadStoreCompletedOrderCount30dMapWithStatus,
  normalizeStoreCompletedOrderCountMap,
  resolveStorePopularitySinceIso,
  type StoreCompletedOrderCountLoadResult,
} from "@/lib/stores/store-discovery-popular-store";
import { loadNotEndedStoreDiscoveryCampaignRows } from "@/lib/stores/load-store-discovery-campaigns-for-home";
import {
  selectActiveStoreDiscoveryCampaignsForHome,
  type StoreDiscoveryCampaignAuthorityRow,
} from "@/lib/stores/store-discovery-campaign-authority";
import { resolveHomeFeedProductFetchCap } from "@/lib/stores/store-home-feed-product-fetch-cap";

/**
 * 매장 홈 부가 정보 공유 캐시 — 공개 콘텐츠 공유 캐시 3단계 (2026-12-01 · Owner 「3단계 구현 승인」).
 * 설계: docs/audit/supabase-request-surge-2026-11-18/store-home-shared-cache-design-2026-12-01.md §3-1.
 *
 * **배달 가능 판정에 들어가는 값은 하나도 담지 않는다**(배달 계약 `dibay-delivery-address-service-area-final-ssot-hard-lock.md`
 * 「판정은 항상 실시간」 유지). 담는 것은 모든 매장의 상품 선반·인기 메뉴 통계·완료 주문 수·이벤트 캠페인(아직 끝나지 않은 것)뿐.
 * 키·내용에 회원·주소·좌표가 없다 → 요청마다 후보 매장 id 로 골라 쓴다(지금 직접 읽은 결과와 같게).
 *
 * - 지우기: 기존 매장 공용 태그(`store-public-read-caches` — 상품·쿠폰·매장 쓰기 26곳) + `store-home-extras:all`
 *   (이벤트 캠페인 저장·데이터 초기화). 빠지면 `lib/stores/__tests__/store-home-shared-cache.test.ts` 실패.
 * - 60초 자연 만료(인기 통계·주문 수는 7·30일 기간 집계라 1분 차이는 의미가 같다).
 * - 읽기 오류는 캐시하지 않는다 → `undefined` → 호출부가 지금처럼 후보 id 로 직접 읽는다.
 */
export const STORE_HOME_EXTRAS_SHARED_REVALIDATE_SEC = 60;
export const STORE_HOME_EXTRAS_SHARED_TAG = "store-home-extras:all";

/** 상품 선반 열 — 홈 피드 라우트의 직접 조회와 같은 열 */
export const STORE_HOME_PRODUCT_SELECT =
  "id, store_id, title, price, thumbnail_url, is_featured, sort_order, admin_review_status, store_menu_sections ( is_hidden )";

export type StoreHomeProductRow = {
  id: string;
  store_id: string;
  title: string;
  price: number;
  thumbnail_url: string | null;
  is_featured: boolean | null;
  sort_order: number | null;
  admin_review_status?: string | null;
  store_menu_sections?: unknown;
};

type ExtrasSnapshot = {
  /** 판매 중 상품 전부 — 추천 먼저·정렬순서·id 순(직접 조회와 같은 순서) */
  products: StoreHomeProductRow[];
  popularStats: StorePopularProductStatRow[];
  /** 인기 기간(일) → 매장별 완료 주문 수 */
  orderCountsByDays: Record<string, { store_id: string; completed_order_count: number }[]>;
  campaigns: StoreDiscoveryCampaignAuthorityRow[];
};

class StoreHomeExtrasReadError extends Error {}


/** 한 번에 받는 행 상한(PostgREST 기본 1000) — 넘을 수 있는 조회는 나눠 읽고, 다 못 읽으면 던진다(일부만 캐시 금지) */
const PAGE = 1000;
const MAX_PAGES = 100;

async function loadAllActiveProducts(sb: SupabaseClient): Promise<StoreHomeProductRow[]> {
  const out: StoreHomeProductRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE;
    const { data, error } = await sb
      .from("store_products")
      .select(STORE_HOME_PRODUCT_SELECT)
      .eq("product_status", "active")
      .order("is_featured", { ascending: false })
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new StoreHomeExtrasReadError(error.message || "store_home_products_failed");
    const rows = (data ?? []) as unknown as StoreHomeProductRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  throw new StoreHomeExtrasReadError("store_home_products_too_many");
}

async function loadAllStoreIds(sb: SupabaseClient): Promise<string[]> {
  const out: string[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE;
    const { data, error } = await sb.from("stores").select("id").order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new StoreHomeExtrasReadError(error.message || "store_home_store_ids_failed");
    const rows = (data ?? []) as { id?: unknown }[];
    out.push(...rows.map((r) => String(r.id ?? "").trim()).filter(Boolean));
    if (rows.length < PAGE) return out;
  }
  throw new StoreHomeExtrasReadError("store_home_store_ids_too_many");
}

function chunk<T>(list: readonly T[], size: number): T[][] {
  const n = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

/** 매장 묶음마다 통계 RPC — 묶음 크기 × 매장당 상위 N 이 한 응답 상한(1000)을 넘지 않게 */
async function loadPopularStatsChunked(
  sb: SupabaseClient,
  storeIds: readonly string[],
  opts: { since: string; limitPerStore: number }
): Promise<StorePopularProductStatRow[]> {
  const perStore = Math.max(1, Math.floor(opts.limitPerStore) || 1);
  const size = Math.max(1, Math.floor((PAGE - 100) / perStore));
  const rows: StorePopularProductStatRow[] = [];
  for (const ids of chunk(storeIds, size)) {
    const r = await loadStorePopularProductStatsBatch(sb, ids, opts);
    if (r.status !== "ok") throw new StoreHomeExtrasReadError("store_home_popular_stats_failed");
    const flat = [...r.byStoreId.values()].flat();
    if (flat.length >= PAGE) throw new StoreHomeExtrasReadError("store_home_popular_stats_capped");
    rows.push(...flat);
  }
  return rows;
}

/** 매장 묶음마다 완료 주문 수 RPC(매장당 1행) */
async function loadOrderCountsChunked(
  sb: SupabaseClient,
  storeIds: readonly string[],
  sinceIso: string
): Promise<{ store_id: string; completed_order_count: number }[]> {
  const out: { store_id: string; completed_order_count: number }[] = [];
  for (const ids of chunk(storeIds, PAGE - 100)) {
    const r = await loadStoreCompletedOrderCount30dMapWithStatus(sb, ids, { sinceIso });
    if (r.status !== "ok") throw new StoreHomeExtrasReadError("store_home_order_counts_failed");
    for (const [store_id, completed_order_count] of r.counts) out.push({ store_id, completed_order_count });
  }
  return out;
}

async function buildSnapshot(input: {
  popularMenuWindowDays: number;
  popularMenuTopN: number;
  popularityWindows: readonly number[];
  sinceForStats: (windowDays: number) => string;
}): Promise<ExtrasSnapshot> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) throw new StoreHomeExtrasReadError("no_service_client");
  const nowMs = Date.now();
  const [storeIds, products, campaigns] = await Promise.all([
    loadAllStoreIds(sb),
    loadAllActiveProducts(sb),
    loadNotEndedStoreDiscoveryCampaignRows(sb, nowMs),
  ]);
  const [popularStats, ...counts] = await Promise.all([
    loadPopularStatsChunked(sb, storeIds, {
      since: input.sinceForStats(input.popularMenuWindowDays),
      limitPerStore: input.popularMenuTopN,
    }),
    ...input.popularityWindows.map((days) =>
      loadOrderCountsChunked(sb, storeIds, resolveStorePopularitySinceIso(new Date(nowMs), days))
    ),
  ]);
  const orderCountsByDays: ExtrasSnapshot["orderCountsByDays"] = {};
  input.popularityWindows.forEach((days, i) => {
    orderCountsByDays[String(days)] = counts[i] ?? [];
  });
  return {
    products,
    popularStats,
    orderCountsByDays,
    campaigns,
  };
}

/** 후보 매장 id 로 고른 결과 — 홈 피드 라우트의 직접 조회 결과와 같은 모양 */
export type StoreHomeExtrasForIds = {
  products: StoreHomeProductRow[];
  popularStats: StorePopularProductStatsLoadResult;
  orderCountsByDays: Map<number, StoreCompletedOrderCountLoadResult>;
  campaignsByStoreId: Map<string, StoreDiscoveryCampaignAuthorityRow>;
};

export function pickStoreHomeExtrasForIds(
  snap: ExtrasSnapshot,
  ids: readonly string[],
  popularityWindows: readonly number[],
  nowMs: number = Date.now()
): StoreHomeExtrasForIds {
  const want = new Set(ids);
  const products = snap.products
    .filter((p) => want.has(String(p.store_id)))
    .slice(0, resolveHomeFeedProductFetchCap(ids.length));
  const statRows = snap.popularStats.filter((r) => want.has(r.storeId));
  const orderCountsByDays = new Map<number, StoreCompletedOrderCountLoadResult>();
  for (const days of popularityWindows) {
    const rows = (snap.orderCountsByDays[String(days)] ?? []).filter((r) => want.has(r.store_id));
    orderCountsByDays.set(days, { status: "ok", counts: normalizeStoreCompletedOrderCountMap(ids, rows) });
  }
  return {
    products,
    popularStats: { status: "ok", byStoreId: normalizeStorePopularProductStatsByStore(ids, statRows) },
    orderCountsByDays,
    campaignsByStoreId: selectActiveStoreDiscoveryCampaignsForHome(snap.campaigns, ids, nowMs),
  };
}

/**
 * 공유 스냅샷 읽기. 반환 `undefined` = 공유 캐시 실패(요청 밖·DB 오류) → 호출부가 지금처럼 직접.
 * 인기 통계 기간 시작(`since`)은 호출부의 기존 함수로 계산한다(결과 일치).
 */
export async function readStoreHomeExtrasShared(input: {
  popularMenuWindowDays: number;
  popularMenuTopN: number;
  popularityWindows: readonly number[];
  sinceForStats: (windowDays: number) => string;
}): Promise<ExtrasSnapshot | undefined> {
  const windows = [...new Set(input.popularityWindows)].sort((a, b) => a - b);
  try {
    return await unstable_cache(
      () => buildSnapshot({ ...input, popularityWindows: windows }),
      [
        "store-home-extras:v1",
        String(input.popularMenuWindowDays),
        String(input.popularMenuTopN),
        windows.join(","),
      ],
      {
        revalidate: STORE_HOME_EXTRAS_SHARED_REVALIDATE_SEC,
        tags: [STORE_PUBLIC_SHARED_CACHE_TAG, STORE_HOME_EXTRAS_SHARED_TAG],
      }
    )();
  } catch {
    return undefined;
  }
}

/** 이벤트 캠페인 저장·데이터 초기화 뒤 — 다음 요청부터 새 값 (상품·쿠폰은 기존 매장 공용 태그가 지운다) */
export function invalidateStoreHomeExtrasSharedCache(): void {
  try {
    revalidateTag(STORE_HOME_EXTRAS_SHARED_TAG, { expire: 0 });
  } catch {
    /* 요청 밖 — 60초 자연 만료 */
  }
}

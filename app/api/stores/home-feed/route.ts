import { NextResponse } from "next/server";
import { loadHomeFeedCompositionPolicyMetaShared } from "@/lib/stores/composition/stores-composition-home-feed-meta-shared.server";
import {
  pickStoreHomeExtrasForIds,
  readStoreHomeExtrasShared,
  type StoreHomeExtrasForIds,
} from "@/lib/stores/store-home-extras-shared-cache.server";
import { storeProductBuyerVisibilityBlocked } from "@/lib/stores/store-product-buyer-sellability";
import { resolveListDistanceOutOfRange } from "@/lib/delivery/delivery-list-oor-policy";
import { haversineKm } from "@/lib/geo/haversine-km";
import { devLogRoutesSkipped } from "@/lib/geo/google-routes-client";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";
import {
  loadHomeDiscoveryCandidateRows,
  STORE_HOME_FEED_RESPONSE_MAX,
} from "@/lib/stores/store-discovery-candidate";
import { loadHomeDiscoveryRankedForLive } from "@/lib/stores/discovery/load-store-discovery-ranked-live";
import {
  isStoreDiscoveryRankingAuthorityNew,
  logStoreDiscoveryAuthorityRuntime,
  resolveStoreDiscoveryRankingAuthority,
} from "@/lib/stores/discovery/store-discovery-ranking-authority";
import {
  applyStoreDiscoveryExposureRotation,
  buildStoreDiscoveryHomeExposureScope,
} from "@/lib/stores/store-discovery-exposure";
import { buildBrowseStoreCommerceSnapshot } from "@/lib/stores/browse-store-commerce-snapshot";
import { formatStoreBrowseDeliveryFeeLine, formatStoreBrowseDeliveryFeeStrikePhp, parseCommerceExtrasFromHoursJson } from "@/lib/stores/store-commerce-extras";
import { buildBrowseStoreListEtaLabel } from "@/lib/stores/store-delivery-eta-label";
import { formatStoreLocationLine } from "@/lib/stores/store-location-label";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { syncStorePublicReadCachesWithSharedGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import {
  attachHomeFeedCompositionPolicyMeta,
  type HomeFeedCompositionPolicyMeta,
} from "@/lib/stores/composition/stores-composition-home-feed-meta";
import {
  attachHomeFeedInsertionMeta,
  loadStoresHomeInsertionMeta,
} from "@/lib/stores/composition/stores-composition-home-insertion-meta";
import { composeLiveHomeFeed, collectHomePopularMenuWindowDays } from "@/lib/stores/composition/stores-composition-live";
import { loadDeliveryRideTimeSource } from "@/lib/delivery/delivery-ops-settings";
import {
  evaluateStoreDeliveryServiceability,
  loadDeliveryServiceabilityRuntimeContext,
} from "@/lib/delivery/load-delivery-serviceability-runtime";
import {
  loadStoreServiceAreaRuntimeMap,
  type StoreServiceAreaRuntimeSlice,
} from "@/lib/delivery/service-area/load-store-service-area-runtime-map";
import { DELIVERY_SERVICE_AREA_AUTHORITY } from "@/lib/delivery/service-area/authority";
import { resolvePublicPaymentMethodsLine } from "@/lib/stores/store-detail-meta";
import { formatMoneyPhp } from "@/lib/utils/format";
import {
  buildStoreHomeFeedCacheKey,
  buildStoreHomeFeedServiceabilityPolicyKey,
  getStoreHomeFeedCache,
  setStoreHomeFeedCache,
} from "@/lib/stores/store-home-feed-server-cache";
import { STORE_PUBLIC_API_ERROR_CODES } from "@/lib/stores/store-public-api-error-codes";
import { isStoreFeaturedActive } from "@/lib/stores/store-featured-period";
import {
  isSameDeliveryAddressForList,
  loadOwnerDefaultAddressByUserId,
  resolveStoreListDeliveryOrigin,
  resolveEffectiveStoreRouteAddress,
} from "@/lib/stores/store-list-delivery-origin";
import { resolveDeliveryViewerGate } from "@/lib/stores/delivery-viewer-gate";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import {
  capHomeFeedProductsPerStore,
  resolveHomeFeedProductFetchCap,
} from "@/lib/stores/store-home-feed-product-fetch-cap";
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import { translate } from "@/lib/i18n/messages";
import { localizedStorePrepLabel } from "@/lib/stores/store-delivery-eta-label";
import { resolveBrowseFeaturedMenuImageUrl } from "@/lib/stores/browse-featured-items-types";
import { loadStoreCompletedOrderCount30dMapWithStatus, resolveStorePopularitySinceIso } from "@/lib/stores/store-discovery-popular-store";
import { loadCommerceSettings } from "@/lib/stores/load-commerce-settings";
import { loadStorePopularProductStatsBatch } from "@/lib/stores/load-store-popular-product-stats-batch";
import { loadActiveStoreDiscoveryCampaignsForHome, attachDiscoveryCampaignsToHomeFeedStores, mapDiscoveryCampaignHomePayload } from "@/lib/stores/load-store-discovery-campaigns-for-home";
import {
  assemblePlatformPopularProductsForStore,
  buildActiveProductCatalogMap,
  resolvePopularMenuStatsSinceIso,
} from "@/lib/stores/assemble-store-home-platform-popular-products";
import { sortStoreDiscoveryHomeFeedRows } from "@/lib/stores/store-discovery-browse-sort";
import {
  resolveStoreDiscoveryEligibility,
  resolveStoreDiscoveryHomeDisplayStatus,
} from "@/lib/stores/store-discovery-eligibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 사용자 좌표·ETA가 들어가므로 공유 캐시·CDN에 맡기지 않는다 */
const STORE_HOME_FEED_HTTP_CACHE_CONTROL = "private, no-store";

function parseSearchQ(raw: string | null): string | null {
  if (raw == null) return null;
  const t = raw
    .trim()
    .slice(0, 60)
    .replace(/[%_,]/g, "")
    .replace(/"/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length >= 2 ? t : null;
}

type RelOne = { slug: string; name: string };

function embedOne(v: RelOne | RelOne[] | null | undefined): RelOne | null {
  if (v == null) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

type ProductMini = {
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

type FeedRow = {
  id: string;
  owner_user_id?: string | null;
  store_name: string;
  slug: string;
  region: string | null;
  city: string | null;
  district: string | null;
  place_id?: string | null;
  formatted_address?: string | null;
  detail_address?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  lat: number | null;
  lng: number | null;
  profile_image_url: string | null;
  description: string | null;
  is_open: boolean | null;
  point_commerce_blocked?: boolean | null;
  /** DEF-70 — `store_sales_permissions` LEFT embed 평탄화 (같은 select, 추가 왕복 0) */
  sales_allowed?: boolean | null;
  /** 묶음3-A S-02·S-03 — `store_kind='sample'` 평탄화 */
  is_sample_store?: boolean;
  business_hours_json: unknown;
  created_at: string;
  first_listed_at?: string | null;
  rating_avg: number | null;
  review_count: number | null;
  delivery_available: boolean | null;
  delivery_radius_km?: number | null;
  pickup_available: boolean | null;
  visit_available: boolean | null;
  is_featured: boolean | null;
  /** v4 PL-06 — 추천 기간 (null = 무기한) */
  featured_start_at?: string | null;
  featured_end_at?: string | null;
  store_categories?: RelOne | RelOne[] | null;
};

/**
 * 묶음4 F-02 — 요청 시작에 1회 읽은 구성 정책(`compositionPolicy`)을 그대로 쓴다 (재조회 없음).
 * 정책이 없으면(조회 실패) insertion 은 기존처럼 자체 조회로 폴백한다.
 */
async function finalizeHomeFeedJsonPayload(
  supabase: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>,
  payload: { ok: true; stores: StoreHomeFeedItem[]; meta?: Record<string, unknown> },
  compositionPolicy: HomeFeedCompositionPolicyMeta | null
) {
  const withPolicy = attachHomeFeedCompositionPolicyMeta(payload, compositionPolicy);
  const restOrganicStoreIds = composeLiveHomeFeed(payload.stores, compositionPolicy).slot6RestStores.map((s) => s.id);
  const eligibilityStoreIds = payload.stores.map((s) => s.id);
  const restShelf = compositionPolicy?.shelfProduct?.shelves?.find((s) => s.shelfId === "rest_stores");
  const insertions = await loadStoresHomeInsertionMeta(supabase, {
    restOrganicStoreIds,
    eligibilityStoreIds,
    restShelfAdIntegration: restShelf?.adIntegration ?? null,
    policyRows: compositionPolicy?.rows ?? null,
  }).catch(() => null);
  return attachHomeFeedInsertionMeta(withPolicy, insertions);
}

/**
 * 매장 탭 홈 피드 — 지역·거리 정렬 + 카드용 부가 필드
 */
export async function GET(req: Request) {
  /** M3 — 내정보 언어(화면 언어 쿠키) → 기기 언어 → en (`docs/i18n-ssot.md` §2) */
  const uiLang = await resolveRequestAppLanguageOr("en");
  const supabase = tryGetSupabaseForStores();
  if (!supabase) {
    return NextResponse.json(
      {
        ok: true,
        stores: [] as StoreHomeFeedItem[],
        meta: { source: "supabase_unconfigured" as const },
      },
      { headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
    );
  }

  const { searchParams } = new URL(req.url);
  const region = searchParams.get("region")?.trim() || null;
  const district = searchParams.get("district")?.trim() || null;
  const searchQ = parseSearchQ(searchParams.get("q"));
  /**
   * v4 PERF-07 — 비로그인은 정책·거리·구성 조회 전에 반환한다 (게이트 판정·응답은 기존과 동일).
   * 비로그인 origin 계산은 DB 없음(쿼리 좌표 파싱만). 인증 조회는 아래 origin 안에서 dedupe 된다.
   */
  if (!(await getRouteUserId())) {
    const guestOrigin = await resolveStoreListDeliveryOrigin(supabase, searchParams);
    return NextResponse.json(
      {
        ok: true,
        stores: [] as StoreHomeFeedItem[],
        meta: {
          source: "supabase" as const,
          viewer_gate: resolveDeliveryViewerGate(guestOrigin),
          origin_source: guestOrigin.source,
        },
      },
      { headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
    );
  }
  /**
   * 2026-11-19 — 커머스 설정 읽기를 여기서 시작해 배달 시간 기준·거리 정책과 같은 admin_settings 조회 1번에 묶는다
   * (`readAdminSettingsBatched`). 아래 상품 단계에서 이 결과를 그대로 쓴다. 실패해도 기본값을 돌려주는 함수(throw 없음).
   */
  const commerceSettingsPromise = loadCommerceSettings(supabase);
  const [origin, deliveryRideTimeSource, serviceabilityCtx, compositionPolicy] = await Promise.all([
    resolveStoreListDeliveryOrigin(supabase, searchParams),
    loadDeliveryRideTimeSource(supabase),
    loadDeliveryServiceabilityRuntimeContext(supabase),
    /** 공개 콘텐츠 공유 캐시 3단계 — 구성 정책 행은 서버끼리 나눠 씀(정책 계산은 요청마다) */
    loadHomeFeedCompositionPolicyMetaShared(supabase).catch(() => null),
    /** DEF-64 — 인스턴스 공통 세대 확인 (무DB, 병렬이라 추가 지연 0) 후 아래 메모리 캐시 조회 */
    syncStorePublicReadCachesWithSharedGeneration(),
  ]);
  /**
   * S-07·S-08 — 배달 열람 게이트(단일 판정). 비로그인·주소 없는 회원은 매장 목록을 내보내지 않는다.
   * 서버 메모리 캐시 조회·저장보다 먼저 반환 — `origin.cacheKeyPart="none"` 공유 키에 사용자 혼입 없음.
   */
  const viewerGate = resolveDeliveryViewerGate(origin);
  if (viewerGate !== "ok") {
    return NextResponse.json(
      {
        ok: true,
        stores: [] as StoreHomeFeedItem[],
        meta: { source: "supabase" as const, viewer_gate: viewerGate, origin_source: origin.source },
      },
      { headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
    );
  }
  const userLat = origin.lat;
  const userLng = origin.lng;
  const popularityWindows = collectHomePopularMenuWindowDays(
    compositionPolicy?.shelfProduct?.shelves
  );
  /**
   * 묶음4 F-01·F-05 — 응답 문구 언어(uiLang)·배달 거리 정책 전체(정책+매장별 override 해시)를 키에 넣는다.
   * 게이트 통과 요청은 저장 주소 회원뿐이며 `origin.cacheKeyPart` 에 userId·주소 id·좌표·주소 식별·LGU 가
   * 들어 있어 사용자별 배달 범위 판정이 섞이지 않는다. 광고 노출 토큰·구성 정책·캠페인은 캐시 후 요청마다 계산.
   */
  const cacheKey = buildStoreHomeFeedCacheKey({
    region,
    district,
    searchQ,
    userLat,
    userLng,
    originKey: origin.cacheKeyPart,
    deliveryRideTimeSource,
    uiLang,
    distancePolicyKey: buildStoreHomeFeedServiceabilityPolicyKey(serviceabilityCtx),
    popularityWindowDaysKey: popularityWindows.join(","),
  });

  const cached = getStoreHomeFeedCache(cacheKey);
  if (cached) {
    const campaignRefresh = await attachDiscoveryCampaignsToHomeFeedStores(supabase, cached.stores);
    const refreshedPayload = {
      ...cached,
      stores: campaignRefresh.stores,
      meta: {
        ...cached.meta,
        discoveryCampaigns: { status: campaignRefresh.status },
      },
    };
    const finalized = await finalizeHomeFeedJsonPayload(supabase, refreshedPayload, compositionPolicy);
    return NextResponse.json(finalized, {
      headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL },
    });
  }

  try {
    const hasGeo = userLat != null && userLng != null;
    const distanceAxisEnabled = serviceabilityCtx.policy.enabled && hasGeo;
    const exposureScope = buildStoreDiscoveryHomeExposureScope({
      region,
      district,
      searchQ,
      originKey: origin.cacheKeyPart,
      hasGeo,
      geoKey: hasGeo ? `g:${userLat!.toFixed(5)},${userLng!.toFixed(5)}` : "",
    });

    let rows: FeedRow[] = [];
    const eligibilityRankById = new Map<string, number>();
    const outOfRangeById = new Map<string, boolean>();
    const distById = new Map<string, number | null>();
    let orderLoad: { status: "ok" | "error"; counts: Map<string, number> } = {
      status: "ok",
      counts: new Map(),
    };
    let effectiveById = new Map<string, FeedRow>();

    const rankingAuthority = resolveStoreDiscoveryRankingAuthority();
    /** 묶음4 F-03 — 랭킹 단계에서 읽은 서비스 영역을 최종 매핑이 재사용 (재조회 금지) */
    let serviceAreaById: Map<string, StoreServiceAreaRuntimeSlice> | null = null;

    if (isStoreDiscoveryRankingAuthorityNew()) {
      const live = await loadHomeDiscoveryRankedForLive(supabase, {
        originLat: userLat,
        originLng: userLng,
        originSource: origin.source,
        memberLguId: origin.canonicalLguId,
        district,
        searchQ,
        distanceAxisEnabled,
        exposureScope,
        serviceabilityCtx,
      });
      if (!live.ok) {
        // Fail-closed — never silent-fallback to OLD full-candidate ranking.
        return NextResponse.json(
          {
            ok: false,
            error: "discovery_ranking_unavailable",
            stores: [] as StoreHomeFeedItem[],
            meta: {
              source: "supabase" as const,
              ranking_authority: "new" as const,
              ranking_status: live.status,
            },
          },
          { status: 500, headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
        );
      }
      rows = live.rows as FeedRow[];
      for (const [id, rank] of live.eligibilityRankById) eligibilityRankById.set(id, rank);
      for (const [id, oor] of live.outOfRangeById) outOfRangeById.set(id, oor);
      for (const [id, d] of live.distById) distById.set(id, d);
      orderLoad = { status: "ok", counts: live.completedOrders30dById };
      serviceAreaById = live.serviceAreaById;

      if (rows.length === 0 && !searchQ) {
        return NextResponse.json(
          {
            ok: true,
            stores: [] as StoreHomeFeedItem[],
            meta: { source: "supabase" as const, ranking_authority: "new" as const, viewer_gate: viewerGate },
          },
          { headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
        );
      }

      const ownerDefaults = await loadOwnerDefaultAddressByUserId(
        supabase,
        rows.map((r) => String(r.owner_user_id ?? ""))
      );
      effectiveById = new Map(
        rows.map((r) => [
          r.id,
          resolveEffectiveStoreRouteAddress(
            r,
            ownerDefaults.get(String(r.owner_user_id ?? "").trim())
          ) as FeedRow,
        ])
      );
    } else {
      logStoreDiscoveryAuthorityRuntime({
        surface: "home",
        authority: "old",
        status: "old_path",
      });
      const candidateLoad = await loadHomeDiscoveryCandidateRows(supabase, { searchQ });
      if (candidateLoad.status === "error") {
        console.error("[api/stores/home-feed] candidate load error");
      }
      rows = candidateLoad.rows as FeedRow[];

      if (rows.length === 0 && !searchQ) {
        return NextResponse.json(
          {
            ok: true,
            stores: [] as StoreHomeFeedItem[],
            meta: { source: "supabase" as const, ranking_authority: "old" as const, viewer_gate: viewerGate },
          },
          { headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL } }
        );
      }
      const ownerDefaults = await loadOwnerDefaultAddressByUserId(
        supabase,
        rows.map((r) => String(r.owner_user_id ?? ""))
      );
      effectiveById = new Map(
        rows.map((r) => [
          r.id,
          resolveEffectiveStoreRouteAddress(
            r,
            ownerDefaults.get(String(r.owner_user_id ?? "").trim())
          ) as FeedRow,
        ])
      );

      const legacyServiceAreaById =
        userLat != null && userLng != null
          ? await loadStoreServiceAreaRuntimeMap(
              supabase,
              rows.map((r) => r.id)
            )
          : new Map<string, StoreServiceAreaRuntimeSlice>();
      serviceAreaById = legacyServiceAreaById;

      for (const r of rows) {
        const effective = effectiveById.get(r.id) ?? r;
        let outOfRange = false;
        let distanceKm: number | null = null;
        if (userLat != null && userLng != null) {
          const areaSlice = legacyServiceAreaById.get(r.id);
          const svc = evaluateStoreDeliveryServiceability({
            ctx: serviceabilityCtx,
            storeId: r.id,
            storeDeliveryRadiusKm: (r as { delivery_radius_km?: unknown }).delivery_radius_km,
            customerLat: userLat,
            customerLng: userLng,
            storeLat: effective.lat,
            storeLng: effective.lng,
            authorityMode: areaSlice?.authorityMode ?? DELIVERY_SERVICE_AREA_AUTHORITY.LEGACY_RADIUS,
            selectedLguIds: areaSlice?.selectedLguIds ?? [],
            memberLguId: origin.canonicalLguId,
          });
          outOfRange = resolveListDistanceOutOfRange({
            originSource: origin.source,
            serviceabilityApplies: svc.applies,
            reason: svc.reason,
          });
          distanceKm = svc.distanceKm ?? haversineKm(userLat, userLng, effective.lat, effective.lng);
        }
        outOfRangeById.set(r.id, outOfRange);
        distById.set(r.id, distanceKm);
        eligibilityRankById.set(
          r.id,
          resolveStoreDiscoveryEligibility({
            business_hours_json: r.business_hours_json,
            is_open: r.is_open,
            point_commerce_blocked: r.point_commerce_blocked,
            sales_allowed: r.sales_allowed,
            is_sample_store: r.is_sample_store,
            delivery_available: r.delivery_available,
            distanceOutOfRange: outOfRange,
          }).rank
        );
      }

      const allRowIds = rows.map((r) => r.id);
      orderLoad = await loadStoreCompletedOrderCount30dMapWithStatus(supabase, allRowIds);

      rows = sortStoreDiscoveryHomeFeedRows(rows, {
        district,
        eligibilityRankById,
        distanceKmById: userLat != null && userLng != null ? distById : null,
        outOfRangeById: userLat != null && userLng != null ? outOfRangeById : null,
        hasGeo: userLat != null && userLng != null,
        completedOrderCount30dById: orderLoad.counts,
        completedOrderCountStatus: orderLoad.status,
      });

      rows = applyStoreDiscoveryExposureRotation({
        recommendedSorted: rows,
        eligibilityRankById,
        exposureScope,
      });

      rows = rows.slice(0, STORE_HOME_FEED_RESPONSE_MAX);
    }

    if (process.env.NODE_ENV === "development" && userLat != null && userLng != null && rows.length > 0) {
      devLogRoutesSkipped("list_screen_disabled", "api/stores/home-feed");
    }

    const ids = rows.map((r) => r.id);
    const featuredByStore = new Map<
      string,
      { productId: string; name: string; price: number; imageUrl: string | null }[]
    >();
    let activeCatalogByStore = new Map<
      string,
      Map<string, { productId: string; name: string; price: number; imageUrl: string | null }>
    >();
    let popularProductStatsStatus: "ok" | "error" = "ok";
    const platformPopularByStore = new Map<
      string,
      Array<{
        productId: string;
        name: string;
        price: number;
        imageUrl: string | null;
        totalQty: number;
        popularRank: number;
        windowDays: number;
      }>
    >();

    /**
     * v4 PERF-07 — 상품·인기 통계 / 기간 캠페인 / 인기 집계 overlay 는 서로 독립(모두 `ids` 만 필요) → 병렬.
     * (기존: 상품 → 통계 → 캠페인 → overlay 직렬 4단)
     */
    /**
     * 공개 콘텐츠 공유 캐시 3단계 — 매장 부가 정보(상품 선반·인기 통계·주문 수·이벤트)는 모든 매장 스냅샷을 서버끼리 나눠 쓰고
     * 여기서 후보 id 로 고른다. 배달 가능 판정 값은 담지 않는다. 실패(undefined)면 아래 직접 조회 그대로.
     */
    const sharedExtrasPromise: Promise<StoreHomeExtrasForIds | undefined> =
      ids.length === 0
        ? Promise.resolve(undefined)
        : commerceSettingsPromise.then(async (commerce) => {
            const snap = await readStoreHomeExtrasShared({
              popularMenuWindowDays: commerce.popularMenuWindowDays,
              popularMenuTopN: commerce.popularMenuTopN,
              popularityWindows,
              sinceForStats: (days) => resolvePopularMenuStatsSinceIso(days),
            });
            return snap ? pickStoreHomeExtrasForIds(snap, ids, popularityWindows) : undefined;
          });

    const loadProductsAndPopular = async () => {
      if (ids.length === 0) return;
      const shared = await sharedExtrasPromise;
      const [commerce, { data: prods, error: pErr }] = await Promise.all([
        commerceSettingsPromise,
        shared
          ? Promise.resolve({ data: shared.products as unknown[], error: null as { message?: string } | null })
          : supabase
          .from("store_products")
          .select(
            "id, store_id, title, price, thumbnail_url, is_featured, sort_order, admin_review_status, store_menu_sections ( is_hidden )"
          )
          .in("store_id", ids)
          .eq("product_status", "active")
          /**
           * v4 PERF-07 — 상한: 선반은 매장당 대표 3개 + 인기 상위 N(카탈로그 조인)만 쓴다.
           * 정렬(추천 → 정렬순서)로 매장별 앞쪽 상품이 먼저 오게 하고 매장 수 × 상한(최대 1000 = PostgREST 기본 max rows)으로 자른다.
           */
          .order("is_featured", { ascending: false })
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true })
          .limit(resolveHomeFeedProductFetchCap(ids.length)),
      ]);
      if (pErr) {
        console.error("[api/stores/home-feed] products", pErr);
      } else {
        /** DSC-09 — 노출 = 주문 가능: 검수 반려·재검수 대기·숨김 구역 상품은 선반(대표·인기)에서 제외 */
        /** v4 재감사 PERF-07 — 전체 상한 뒤 매장별 상한(20)을 실제로 적용 (정렬 순서 유지) */
        const list = capHomeFeedProductsPerStore(
          ((prods ?? []) as ProductMini[]).filter((p) => !storeProductBuyerVisibilityBlocked(p))
        );
        activeCatalogByStore = buildActiveProductCatalogMap(list, resolveBrowseFeaturedMenuImageUrl);
        const grouped = new Map<string, ProductMini[]>();
        for (const p of list) {
          const arr = grouped.get(p.store_id) ?? [];
          arr.push(p);
          grouped.set(p.store_id, arr);
        }
        for (const [storeId, arr] of grouped) {
          const sorted = [...arr].sort((a, b) => {
            const f = Number(!!b.is_featured) - Number(!!a.is_featured);
            if (f !== 0) return f;
            return (a.sort_order ?? 0) - (b.sort_order ?? 0);
          });
          featuredByStore.set(
            storeId,
            sorted.slice(0, 3).map((x) => ({
              productId: String(x.id),
              name: x.title,
              price: Number(x.price),
              imageUrl: resolveBrowseFeaturedMenuImageUrl(x.thumbnail_url),
            }))
          );
        }
      }

      const since = resolvePopularMenuStatsSinceIso(commerce.popularMenuWindowDays);
      const statsLoad =
        shared?.popularStats ??
        (await loadStorePopularProductStatsBatch(supabase, ids, {
          since,
          limitPerStore: commerce.popularMenuTopN,
        }));
      popularProductStatsStatus = statsLoad.status;

      if (statsLoad.status === "error") {
        console.error("[api/stores/home-feed] popular product stats batch failed");
      }

      for (const storeId of ids) {
        const catalog = activeCatalogByStore.get(storeId);
        const statRows = statsLoad.status === "ok" ? (statsLoad.byStoreId.get(storeId) ?? []) : [];
        platformPopularByStore.set(
          storeId,
          assemblePlatformPopularProductsForStore(
            statRows,
            catalog,
            commerce.popularMenuMinQty,
            commerce.popularMenuWindowDays
          )
        );
      }
    };

    let discoveryCampaignsStatus: "ok" | "error" = "ok";
    const discoveryCampaignByStore = new Map<
      string,
      {
        id: string;
        campaignType: "event" | "promo";
        title: string;
        bodyCopy: string | null;
        startAt: string;
        endAt: string;
      }
    >();
    const loadCampaigns = async () => {
      const shared = await sharedExtrasPromise;
      const campaignLoad = shared
        ? { status: "ok" as const, byStoreId: shared.campaignsByStoreId }
        : await loadActiveStoreDiscoveryCampaignsForHome(supabase, ids);
      discoveryCampaignsStatus = campaignLoad.status;
      for (const [storeId, row] of campaignLoad.byStoreId) {
        discoveryCampaignByStore.set(storeId, mapDiscoveryCampaignHomePayload(row));
      }
    };

    const popularityNow = new Date();
    const popularityCountsByDays: Record<string, Record<string, number>> = {};
    const loadPopularityOverlay = async () => {
      if (ids.length === 0) return;
      const shared = await sharedExtrasPromise;
      const overlayLoads = await Promise.all(
        popularityWindows.map(async (days) => {
          const load =
            shared?.orderCountsByDays.get(days) ??
            (await loadStoreCompletedOrderCount30dMapWithStatus(supabase, ids, {
              sinceIso: resolveStorePopularitySinceIso(popularityNow, days),
            }));
          return { days, load };
        })
      );
      for (const { days, load } of overlayLoads) {
        const rec: Record<string, number> = {};
        for (const [id, n] of load.counts) rec[id] = n;
        popularityCountsByDays[String(days)] = rec;
        if (days === 30 && load.status === "ok") {
          orderLoad = load;
        }
      }
    };

    await Promise.all([loadProductsAndPopular(), loadCampaigns(), loadPopularityOverlay()]);

    /**
     * 묶음4 F-03 — 최종 OOR 매핑은 좌표가 있을 때만 서비스 영역을 쓴다.
     * 랭킹 단계(NEW: 거리축 on / OLD: 좌표 있음)에서 읽었으면 재사용, 좌표 없으면 조회하지 않는다.
     * (NEW + 거리축 off + 좌표 있음 — 랭킹에서 안 읽은 경우만 여기서 1회 조회)
     */
    const finalServiceAreaById: Map<string, StoreServiceAreaRuntimeSlice> =
      userLat == null || userLng == null
        ? new Map()
        : (serviceAreaById ??
          (await loadStoreServiceAreaRuntimeMap(
            supabase,
            rows.map((r) => r.id)
          )));

    /** v4 PL-06 — 추천 기간 판정 기준 시각 (응답 1회 고정) */
    const featuredNowMs = Date.now();
    const stores: StoreHomeFeedItem[] = rows.map((r) => {
      const cat = embedOne(r.store_categories as RelOne | RelOne[] | null | undefined);
      const extras = parseCommerceExtrasFromHoursJson(r.business_hours_json, uiLang);
      const commerce = buildBrowseStoreCommerceSnapshot(r.business_hours_json, uiLang);
      const deliveryFeeLabel = formatStoreBrowseDeliveryFeeLine(
        extras,
        {
          deliveryAvailable: !!r.delivery_available,
        },
        uiLang
      );
      const deliveryFeeStrikePhp = formatStoreBrowseDeliveryFeeStrikePhp(extras, {
        deliveryAvailable: !!r.delivery_available,
      });
      const paymentMethodsLine = resolvePublicPaymentMethodsLine(r.business_hours_json, uiLang);

      const minPhp = extras.minOrderPhp;
      const minOrderLabel =
        minPhp != null && Number.isFinite(minPhp) && minPhp > 0 ?
          translate(uiLang, "store_min_order_amount_colon", { amount: formatMoneyPhp(minPhp) })
        : null;

      let distanceKm: number | null = distById.get(r.id) ?? null;
      let distancePolicyApplied = false;
      let maxDeliveryDistanceKm: number | null = null;
      /**
       * Customer OOR flag MUST follow canonical dual-mode service-area evaluator
       * (legacy radius | V2 selected LGU). Coverage/shadow maps remain ranking-only.
       */
      let rowOutOfRange = false;
      if (userLat != null && userLng != null) {
        const effective = effectiveById.get(r.id) ?? r;
        const areaSlice = finalServiceAreaById.get(r.id);
        const svc = evaluateStoreDeliveryServiceability({
          ctx: serviceabilityCtx,
          storeId: r.id,
          storeDeliveryRadiusKm: (r as { delivery_radius_km?: unknown }).delivery_radius_km,
          customerLat: userLat,
          customerLng: userLng,
          storeLat: effective.lat,
          storeLng: effective.lng,
          authorityMode: areaSlice?.authorityMode ?? DELIVERY_SERVICE_AREA_AUTHORITY.LEGACY_RADIUS,
          selectedLguIds: areaSlice?.selectedLguIds ?? [],
          memberLguId: origin.canonicalLguId,
        });
        rowOutOfRange = resolveListDistanceOutOfRange({
          originSource: origin.source,
          serviceabilityApplies: svc.applies,
          reason: svc.reason,
        });
        distanceKm = svc.distanceKm ?? distanceKm ?? haversineKm(userLat, userLng, effective.lat, effective.lng);
        distancePolicyApplied = svc.applies;
        maxDeliveryDistanceKm = svc.applies ? svc.maxKm : null;
      }

      const regionLabel = formatStoreLocationLine(r) ?? translate(uiLang, "store_location_unregistered");

      const effective = effectiveById.get(r.id) ?? r;
      const isSameAddress = isSameDeliveryAddressForList(origin, effective);
      const displayDistanceKm = isSameAddress ? 0 : distanceKm;
      const rideRaw = isSameAddress ? 0 : null;
      const rideMinutes = r.delivery_available ? rideRaw : null;
      const routeCtx = userLat != null && userLng != null;
      const manualForEta =
        deliveryRideTimeSource === "store" ? extras.deliveryRideDisplayManual : null;
      const etaLabel = buildBrowseStoreListEtaLabel(
        extras,
        rideMinutes,
        {
          deliveryAvailable: !!r.delivery_available,
          routeContextPresent: routeCtx,
          manualRideDisplay: manualForEta,
        },
        uiLang
      );

      return {
        id: r.id,
        slug: r.slug,
        nameKo: r.store_name,
        tagline: r.description,
        primarySlug: cat?.slug ?? null,
        primaryNameKo: cat?.name ?? null,
        regionLabel,
        status: resolveStoreDiscoveryHomeDisplayStatus({
          business_hours_json: r.business_hours_json,
          is_open: r.is_open,
          point_commerce_blocked: r.point_commerce_blocked,
          sales_allowed: r.sales_allowed,
          is_sample_store: r.is_sample_store,
          delivery_available: r.delivery_available,
          distanceOutOfRange: rowOutOfRange,
        }),
        rating: r.rating_avg != null ? Number(r.rating_avg) : 0,
        reviewCount: r.review_count ?? 0,
        deliveryAvailable: !!r.delivery_available,
        pickupAvailable: r.pickup_available !== false,
        minOrderLabel,
        estPrepLabel: localizedStorePrepLabel(extras, uiLang),
        prepMinutes: extras.prepMinutes,
        rideMinutes,
        etaLabel,
        deliveryFeeLabel,
        deliveryFeeStrikePhp,
        paymentMethodsLine,
        commerce,
        distanceKm: displayDistanceKm,
        straightDistanceKm: distanceKm,
        distancePolicyApplied,
        distanceOutOfRange: rowOutOfRange,
        maxDeliveryDistanceKm,
        featuredItems: featuredByStore.get(r.id) ?? [],
        platformPopularProducts: platformPopularByStore.get(r.id) ?? [],
        profileImageUrl: r.profile_image_url,
        isFeatured: isStoreFeaturedActive(r, featuredNowMs),
        isSampleStore: r.is_sample_store === true,
        completedOrderCount30d:
          orderLoad.status === "ok" ? (orderLoad.counts.get(r.id) ?? 0) : 0,
        discoveryEligibilityRank: resolveStoreDiscoveryEligibility({
          business_hours_json: r.business_hours_json,
          is_open: r.is_open,
          point_commerce_blocked: r.point_commerce_blocked,
          sales_allowed: r.sales_allowed,
          is_sample_store: r.is_sample_store,
          delivery_available: !!r.delivery_available,
          distanceOutOfRange: rowOutOfRange,
        }).rank,
        firstListedAt:
          typeof r.first_listed_at === "string" && r.first_listed_at.trim() ?
            r.first_listed_at
          : null,
        discoveryCampaign: discoveryCampaignByStore.get(r.id) ?? null,
      };
    });

    const payload = {
      ok: true as const,
      stores,
      meta: {
        source: "supabase" as const,
        sorted_by: "eligibility_district_distance_orders_rating",
        ranking_authority: rankingAuthority,
        viewer_gate: viewerGate,
        origin_source: origin.source,
        origin_address_id: origin.addressId,
        popularProductStats: { status: popularProductStatsStatus },
        discoveryCampaigns: { status: discoveryCampaignsStatus },
        popularityOverlay: {
          untilIso: popularityNow.toISOString(),
          countsByDays: popularityCountsByDays,
        },
      },
    };
    setStoreHomeFeedCache(cacheKey, payload);
    const finalized = await finalizeHomeFeedJsonPayload(supabase, payload, compositionPolicy);
    return NextResponse.json(finalized, {
      headers: { "Cache-Control": STORE_HOME_FEED_HTTP_CACHE_CONTROL },
    });
  } catch (e) {
    console.error("[api/stores/home-feed]", e);
    return NextResponse.json(
      /** 묶음4 F-09 — 내부 오류 문구는 서버 로그에만. 응답은 고정 코드 */
      { ok: false, stores: [], error: STORE_PUBLIC_API_ERROR_CODES.homeFeed },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

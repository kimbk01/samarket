/**
 * 배달 홈 후보·배달 가능 판정 — 단일 정의 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1 4번).
 *
 * `GET /api/stores/home-feed`(배달 탭)와 `GET /api/home/stores-shelf`(앱 홈 「배달 매장」 선반)가 **같은 함수**로
 * 후보 매장·범위 밖·상태를 정한다. 판정 코드 사본을 만들지 않는다 — 두 화면의 매장 판정이 달라지면 안 된다.
 *
 * - 순위 방식: 기본 새 방식(`loadHomeDiscoveryRankedForLive`), 환경변수 `STORE_DISCOVERY_RANKING_AUTHORITY=old` 면 옛 경로.
 *   새 방식 실패는 옛 경로로 넘어가지 않는다(fail-closed) — 호출자가 500 으로 응답한다.
 * - 캐시 없음: 배달 가능 판정은 요청마다 계산한다
 *   (`docs/dibay-delivery-address-service-area-final-ssot-hard-lock.md` 「HOME old-location authority NONE (live revalidation)」).
 * - 이 파일은 home-feed 라우트 안에 있던 후보·범위 밖·상태 계산을 옮긴 것이다(동작 보존).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveListDistanceOutOfRange } from "@/lib/delivery/delivery-list-oor-policy";
import { haversineKm } from "@/lib/geo/haversine-km";
import { loadHomeDiscoveryCandidateRows, STORE_HOME_FEED_RESPONSE_MAX } from "@/lib/stores/store-discovery-candidate";
import { loadHomeDiscoveryRankedForLive } from "@/lib/stores/discovery/load-store-discovery-ranked-live";
import {
  isStoreDiscoveryRankingAuthorityNew,
  logStoreDiscoveryAuthorityRuntime,
  resolveStoreDiscoveryRankingAuthority,
  type StoreDiscoveryRankingAuthority,
} from "@/lib/stores/discovery/store-discovery-ranking-authority";
import {
  applyStoreDiscoveryExposureRotation,
  buildStoreDiscoveryHomeExposureScope,
} from "@/lib/stores/store-discovery-exposure";
import {
  evaluateStoreDeliveryServiceability,
  type DeliveryServiceabilityRuntimeContext,
} from "@/lib/delivery/load-delivery-serviceability-runtime";
import {
  loadStoreServiceAreaRuntimeMap,
  type StoreServiceAreaRuntimeSlice,
} from "@/lib/delivery/service-area/load-store-service-area-runtime-map";
import { DELIVERY_SERVICE_AREA_AUTHORITY } from "@/lib/delivery/service-area/authority";
import {
  loadOwnerDefaultAddressByUserId,
  resolveEffectiveStoreRouteAddress,
  type StoreListDeliveryOrigin,
} from "@/lib/stores/store-list-delivery-origin";
import { loadStoreCompletedOrderCount30dMapWithStatus } from "@/lib/stores/store-discovery-popular-store";
import { sortStoreDiscoveryHomeFeedRows } from "@/lib/stores/store-discovery-browse-sort";
import {
  resolveStoreDiscoveryEligibility,
  resolveStoreDiscoveryHomeDisplayStatus,
} from "@/lib/stores/store-discovery-eligibility";

type RelOne = { slug: string; name: string };

/** 후보 매장 행 (홈 후보 select 결과) */
export type DeliveryHomeFeedRow = {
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

export function embedDeliveryHomeCategory(v: RelOne | RelOne[] | null | undefined): RelOne | null {
  if (v == null) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export type DeliveryHomeOrderLoad = { status: "ok" | "error"; counts: Map<string, number> };

export type DeliveryHomeCandidates =
  | {
      ok: true;
      rankingAuthority: StoreDiscoveryRankingAuthority;
      rows: DeliveryHomeFeedRow[];
      effectiveById: Map<string, DeliveryHomeFeedRow>;
      eligibilityRankById: Map<string, number>;
      outOfRangeById: Map<string, boolean>;
      distById: Map<string, number | null>;
      /** 새 방식 = 후보 RPC 의 30일 완료 주문 수 · 옛 방식 = 30일 집계 RPC */
      orderLoad: DeliveryHomeOrderLoad;
      /** 묶음4 F-03 — 순위 단계에서 읽은 서비스 영역 (최종 매핑이 재사용, 없으면 null) */
      serviceAreaById: Map<string, StoreServiceAreaRuntimeSlice> | null;
    }
  | { ok: false; rankingAuthority: "new"; status: "unavailable" | "error" };

/**
 * 후보 매장·순위·범위 밖 판정. 검색어 없이 후보가 0 이면 다음 단계(주소 대체·옛 방식 서비스 영역·주문 집계) 없이
 * 빈 결과를 돌려준다 — 호출자가 빈 응답으로 끝낸다(기존 home-feed 동작).
 */
export async function loadDeliveryHomeCandidates(
  supabase: SupabaseClient,
  input: {
    origin: StoreListDeliveryOrigin;
    serviceabilityCtx: DeliveryServiceabilityRuntimeContext;
    region: string | null;
    district: string | null;
    searchQ: string | null;
  }
): Promise<DeliveryHomeCandidates> {
  const { origin, serviceabilityCtx, region, district, searchQ } = input;
  const userLat = origin.lat;
  const userLng = origin.lng;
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

  let rows: DeliveryHomeFeedRow[] = [];
  const eligibilityRankById = new Map<string, number>();
  const outOfRangeById = new Map<string, boolean>();
  const distById = new Map<string, number | null>();
  let orderLoad: DeliveryHomeOrderLoad = { status: "ok", counts: new Map() };
  let serviceAreaById: Map<string, StoreServiceAreaRuntimeSlice> | null = null;
  const rankingAuthority = resolveStoreDiscoveryRankingAuthority();

  const resolveEffective = async (list: DeliveryHomeFeedRow[]) => {
    const ownerDefaults = await loadOwnerDefaultAddressByUserId(
      supabase,
      list.map((r) => String(r.owner_user_id ?? ""))
    );
    return new Map(
      list.map((r) => [
        r.id,
        resolveEffectiveStoreRouteAddress(r, ownerDefaults.get(String(r.owner_user_id ?? "").trim())) as DeliveryHomeFeedRow,
      ])
    );
  };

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
      return { ok: false, rankingAuthority: "new", status: live.status };
    }
    rows = live.rows as DeliveryHomeFeedRow[];
    for (const [id, rank] of live.eligibilityRankById) eligibilityRankById.set(id, rank);
    for (const [id, oor] of live.outOfRangeById) outOfRangeById.set(id, oor);
    for (const [id, d] of live.distById) distById.set(id, d);
    orderLoad = { status: "ok", counts: live.completedOrders30dById };
    serviceAreaById = live.serviceAreaById;
    if (rows.length === 0 && !searchQ) {
      return emptyCandidates(rankingAuthority);
    }
    const effectiveById = await resolveEffective(rows);
    return {
      ok: true,
      rankingAuthority,
      rows,
      effectiveById,
      eligibilityRankById,
      outOfRangeById,
      distById,
      orderLoad,
      serviceAreaById,
    };
  }

  logStoreDiscoveryAuthorityRuntime({
    surface: "home",
    authority: "old",
    status: "old_path",
  });
  const candidateLoad = await loadHomeDiscoveryCandidateRows(supabase, { searchQ });
  if (candidateLoad.status === "error") {
    console.error("[delivery-home-candidates] candidate load error");
  }
  rows = candidateLoad.rows as DeliveryHomeFeedRow[];
  if (rows.length === 0 && !searchQ) {
    return emptyCandidates(rankingAuthority);
  }
  const effectiveById = await resolveEffective(rows);

  const legacyServiceAreaById = hasGeo
    ? await loadStoreServiceAreaRuntimeMap(
        supabase,
        rows.map((r) => r.id)
      )
    : new Map<string, StoreServiceAreaRuntimeSlice>();
  serviceAreaById = legacyServiceAreaById;

  for (const r of rows) {
    const svc = evaluateDeliveryHomeRowServiceability({
      row: r,
      effective: effectiveById.get(r.id) ?? r,
      areaSlice: legacyServiceAreaById.get(r.id),
      origin,
      serviceabilityCtx,
      fallbackDistanceKm: null,
    });
    outOfRangeById.set(r.id, svc.outOfRange);
    distById.set(r.id, svc.distanceKm);
    eligibilityRankById.set(
      r.id,
      resolveStoreDiscoveryEligibility({
        business_hours_json: r.business_hours_json,
        is_open: r.is_open,
        point_commerce_blocked: r.point_commerce_blocked,
        sales_allowed: r.sales_allowed,
        is_sample_store: r.is_sample_store,
        delivery_available: r.delivery_available,
        distanceOutOfRange: svc.outOfRange,
      }).rank
    );
  }

  orderLoad = await loadStoreCompletedOrderCount30dMapWithStatus(
    supabase,
    rows.map((r) => r.id)
  );

  rows = sortStoreDiscoveryHomeFeedRows(rows, {
    district,
    eligibilityRankById,
    distanceKmById: hasGeo ? distById : null,
    outOfRangeById: hasGeo ? outOfRangeById : null,
    hasGeo,
    completedOrderCount30dById: orderLoad.counts,
    completedOrderCountStatus: orderLoad.status,
  });
  rows = applyStoreDiscoveryExposureRotation({
    recommendedSorted: rows,
    eligibilityRankById,
    exposureScope,
  });
  rows = rows.slice(0, STORE_HOME_FEED_RESPONSE_MAX);

  return {
    ok: true,
    rankingAuthority,
    rows,
    effectiveById,
    eligibilityRankById,
    outOfRangeById,
    distById,
    orderLoad,
    serviceAreaById,
  };
}

function emptyCandidates(rankingAuthority: StoreDiscoveryRankingAuthority): DeliveryHomeCandidates {
  return {
    ok: true,
    rankingAuthority,
    rows: [],
    effectiveById: new Map(),
    eligibilityRankById: new Map(),
    outOfRangeById: new Map(),
    distById: new Map(),
    orderLoad: { status: "ok", counts: new Map() },
    serviceAreaById: null,
  };
}

/**
 * 묶음4 F-03 — 최종 범위 밖 매핑은 좌표가 있을 때만 서비스 영역을 쓴다.
 * 순위 단계(새 방식: 거리축 켬 / 옛 방식: 좌표 있음)에서 읽었으면 재사용, 좌표 없으면 조회하지 않는다.
 * (새 방식 + 거리축 끔 + 좌표 있음 — 순위에서 안 읽은 경우만 여기서 1회 조회)
 */
export async function resolveDeliveryHomeFinalServiceAreaById(
  supabase: SupabaseClient,
  candidates: Extract<DeliveryHomeCandidates, { ok: true }>,
  origin: StoreListDeliveryOrigin
): Promise<Map<string, StoreServiceAreaRuntimeSlice>> {
  if (origin.lat == null || origin.lng == null) return new Map();
  return (
    candidates.serviceAreaById ??
    (await loadStoreServiceAreaRuntimeMap(
      supabase,
      candidates.rows.map((r) => r.id)
    ))
  );
}

/**
 * 매장 1곳 범위 밖 판정 — Customer OOR flag MUST follow canonical dual-mode service-area evaluator
 * (legacy radius | V2 selected LGU). Coverage/shadow maps remain ranking-only.
 */
export function evaluateDeliveryHomeRowServiceability(input: {
  row: DeliveryHomeFeedRow;
  effective: DeliveryHomeFeedRow;
  areaSlice: StoreServiceAreaRuntimeSlice | undefined;
  origin: StoreListDeliveryOrigin;
  serviceabilityCtx: DeliveryServiceabilityRuntimeContext;
  /** 순위 단계 거리(있으면 판정 거리가 없을 때 대신 씀) */
  fallbackDistanceKm: number | null;
}): {
  outOfRange: boolean;
  distanceKm: number | null;
  distancePolicyApplied: boolean;
  maxDeliveryDistanceKm: number | null;
} {
  const { row: r, effective, areaSlice, origin, serviceabilityCtx } = input;
  const userLat = origin.lat;
  const userLng = origin.lng;
  if (userLat == null || userLng == null) {
    return {
      outOfRange: false,
      distanceKm: input.fallbackDistanceKm,
      distancePolicyApplied: false,
      maxDeliveryDistanceKm: null,
    };
  }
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
  const outOfRange = resolveListDistanceOutOfRange({
    originSource: origin.source,
    serviceabilityApplies: svc.applies,
    reason: svc.reason,
  });
  return {
    outOfRange,
    distanceKm:
      svc.distanceKm ?? input.fallbackDistanceKm ?? haversineKm(userLat, userLng, effective.lat, effective.lng),
    distancePolicyApplied: svc.applies,
    maxDeliveryDistanceKm: svc.applies ? svc.maxKm : null,
  };
}

/** 홈 표시 상태 (영업 중·준비 중·닫힘) — 범위 밖 판정 결과를 받아 기존 함수 그대로 */
export function resolveDeliveryHomeRowStatus(row: DeliveryHomeFeedRow, outOfRange: boolean) {
  return resolveStoreDiscoveryHomeDisplayStatus({
    business_hours_json: row.business_hours_json,
    is_open: row.is_open,
    point_commerce_blocked: row.point_commerce_blocked,
    sales_allowed: row.sales_allowed,
    is_sample_store: row.is_sample_store,
    delivery_available: row.delivery_available,
    distanceOutOfRange: outOfRange,
  });
}

import { NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import { translate } from "@/lib/i18n/messages";
import { resolveStoreListDeliveryOrigin } from "@/lib/stores/store-list-delivery-origin";
import { resolveDeliveryViewerGate } from "@/lib/stores/delivery-viewer-gate";
import { loadDeliveryServiceabilityRuntimeContext } from "@/lib/delivery/load-delivery-serviceability-runtime";
import { syncStorePublicReadCachesWithSharedGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import { storeAddressRecord } from "@/lib/stores/store-location-label";
import { formatAddress } from "@/lib/addresses/address-format";
import {
  embedDeliveryHomeCategory,
  evaluateDeliveryHomeRowServiceability,
  loadDeliveryHomeCandidates,
  resolveDeliveryHomeFinalServiceAreaById,
  resolveDeliveryHomeRowStatus,
} from "@/lib/stores/load-delivery-home-candidates.server";
import { loadHomeLayoutServerCached } from "@/lib/home/load-home-layout-server";
import { loadHomeStoreMenuPools } from "@/lib/home/load-home-store-menu-pools.server";
import {
  parseHomeStoresShelfQuery,
  pickHomeStoresShelfOrder,
  type HomeStoresShelfResponse,
  type HomeStoresShelfStore,
} from "@/lib/home/home-stores-shelf-contract";
import type { HomeStorePoolItem } from "@/lib/home/home-store-pool";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";
import {
  loadStoreCompletedOrderCount30dMapWithStatus,
  resolveStorePopularitySinceIso,
} from "@/lib/stores/store-discovery-popular-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 보는 사람 주소·배달 판정이 들어가므로 공유 캐시·CDN 에 맡기지 않는다 (배달 hard lock — 판정 캐시 금지) */
const CACHE_CONTROL = "private, no-store";

type ShelfCandidate = HomeStorePoolItem &
  Pick<StoreHomeFeedItem, "slug" | "nameKo" | "primaryNameKo" | "regionLabel" | "profileImageUrl" | "isSampleStore">;

function respond(body: HomeStoresShelfResponse | Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": CACHE_CONTROL } });
}

/**
 * 홈 「우리 동네 배달 매장」 선반 — 회원 전용, 홈이 그릴 것만 한 번에 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1).
 *
 * 예전: `/api/stores/home-feed`(매장 48곳 카드 전체 + 상품 선반·인기 메뉴·캠페인·인기 기간 집계·구성 정책·끼워 넣기)
 * → 화면이 고른 뒤 `/api/home/store-menus` — 클라이언트 왕복 2번.
 *
 * 순서 (DB 호출):
 * 1. 로그인 확인 — 비회원이면 바로 `login_required` (DB 0)
 * 2. 병렬: 저장 주소(`user_addresses` 1) · 배달 거리 정책(`admin_settings` 0~1, 인스턴스 15초 캐시) ·
 *    홈 구성(`unstable_cache` 태그 캐시) · 공유 세대 확인(무DB). 배달 시간 기준·커머스 설정·구성 정책은 읽지 않는다.
 * 3. 게이트 — `resolveDeliveryViewerGate` (home-feed 와 같은 함수)
 * 4. 후보·배달 가능 판정 — home-feed 와 **같은 함수** `loadDeliveryHomeCandidates`
 *    (새 방식: 후보 RPC 1 · `stores` 1 · 서비스 영역 1~2 / `STORE_DISCOVERY_RANKING_AUTHORITY=old` 면 옛 경로). 캐시 없음.
 * 5. 거르기·고르기 — `pickHomeStoresShelfOrder` (어드민 설정 · 세션 유지 / 안 나온 매장 먼저 · 보일 수 + 3)
 * 6. 메뉴 — `loadHomeStoreMenuPools` (`store_products` 1 ∥ 직접 고른 메뉴 0~1). 매장 승인·공개는 4번 행이 이미 같은 조건.
 *
 * `completedOrderCount30d` 는 후보 판정 값을 쓰되, 「최근 주문 있는 매장」 거르기일 때만 주문 원장 30일 집계 1회로 덮어쓴다 (home-feed 와 같은 값).
 */
export async function GET(req: Request) {
  if (!(await getRouteUserId())) {
    return respond({ ok: true, viewer_gate: "login_required", stores: [] } satisfies HomeStoresShelfResponse);
  }
  const supabase = tryGetSupabaseForStores();
  if (!supabase) return respond({ ok: false, error: "supabase_unconfigured" }, 503);

  const request = parseHomeStoresShelfQuery(new URL(req.url).searchParams);
  const uiLang = await resolveRequestAppLanguageOr("en");
  const [origin, serviceabilityCtx, layout] = await Promise.all([
    /** 홈은 좌표 쿼리를 보내지 않는다 — 회원 저장 주소만 (home-feed 를 쿼리 없이 부르던 것과 같다) */
    resolveStoreListDeliveryOrigin(supabase, new URLSearchParams()),
    loadDeliveryServiceabilityRuntimeContext(supabase),
    loadHomeLayoutServerCached(),
    syncStorePublicReadCachesWithSharedGeneration(),
  ]);

  const viewerGate = resolveDeliveryViewerGate(origin);
  if (viewerGate !== "ok") {
    return respond({ ok: true, viewer_gate: viewerGate, stores: [] } satisfies HomeStoresShelfResponse);
  }

  try {
    const live = await loadDeliveryHomeCandidates(supabase, {
      origin,
      serviceabilityCtx,
      region: null,
      district: null,
      searchQ: null,
    });
    if (!live.ok) {
      // Fail-closed — 옛 순위로 몰래 넘어가지 않는다 (home-feed 와 같은 규칙). 화면은 오류 칸.
      return respond(
        { ok: false, error: "discovery_ranking_unavailable", meta: { ranking_authority: "new", ranking_status: live.status } },
        500
      );
    }
    if (live.rows.length === 0) {
      return respond({
        ok: true,
        viewer_gate: "ok",
        stores: [],
        meta: { ranking_authority: live.rankingAuthority },
      } satisfies HomeStoresShelfResponse);
    }

    const cfg = layout.config.stores;
    /**
     * 「최근 주문 있는 매장」 거르기일 때만 30일 완료 주문 수를 주문 원장으로 다시 센다 —
     * home-feed 의 30일 인기 기간 덮어쓰기(`loadStoreCompletedOrderCount30dMapWithStatus`)와 같은 값 (재감사 2026-12-04).
     */
    const needsLive30d = cfg.mode === "auto" && cfg.autoFilter === "recent_orders";
    const [finalServiceAreaById, live30d] = await Promise.all([
      resolveDeliveryHomeFinalServiceAreaById(supabase, live, origin),
      needsLive30d
        ? loadStoreCompletedOrderCount30dMapWithStatus(
            supabase,
            live.rows.map((r) => r.id),
            { sinceIso: resolveStorePopularitySinceIso(new Date(), 30) }
          )
        : Promise.resolve(null),
    ]);
    const orderLoad = live30d && live30d.status === "ok" ? live30d : live.orderLoad;
    const candidates: ShelfCandidate[] = live.rows.map((r) => {
      const svc = evaluateDeliveryHomeRowServiceability({
        row: r,
        effective: live.effectiveById.get(r.id) ?? r,
        areaSlice: finalServiceAreaById.get(r.id),
        origin,
        serviceabilityCtx,
        fallbackDistanceKm: live.distById.get(r.id) ?? null,
      });
      const cat = embedDeliveryHomeCategory(r.store_categories);
      return {
        id: r.id,
        slug: r.slug,
        nameKo: r.store_name,
        primarySlug: cat?.slug ?? null,
        primaryNameKo: cat?.name ?? null,
        regionLabel: formatAddress(storeAddressRecord(r), "area") ?? translate(uiLang, "store_location_unregistered"),
        status: resolveDeliveryHomeRowStatus(r, svc.outOfRange),
        deliveryAvailable: !!r.delivery_available,
        distanceOutOfRange: svc.outOfRange,
        completedOrderCount30d: orderLoad.status === "ok" ? (orderLoad.counts.get(r.id) ?? 0) : 0,
        firstListedAt: typeof r.first_listed_at === "string" && r.first_listed_at.trim() ? r.first_listed_at : null,
        profileImageUrl: r.profile_image_url,
        isSampleStore: r.is_sample_store === true,
      };
    });

    const ordered = pickHomeStoresShelfOrder(candidates, cfg, request);
    const menus = await loadHomeStoreMenuPools(
      supabase,
      ordered.map((s) => s.id),
      cfg
    );
    if (!menus.ok) {
      console.error("[api/home/stores-shelf] menus", menus.error);
      return respond({ ok: false, error: "load_failed" }, 500);
    }
    const stores: HomeStoresShelfStore[] = ordered.map((s) => ({
      id: s.id,
      slug: s.slug,
      nameKo: s.nameKo,
      primaryNameKo: s.primaryNameKo,
      regionLabel: s.regionLabel,
      status: s.status,
      profileImageUrl: s.profileImageUrl,
      isSampleStore: s.isSampleStore,
      adLabel: cfg.mode === "manual" && cfg.picks.find((p) => p.storeId === s.id)?.adLabel === true,
      menus: menus.menus[s.id] ?? [],
    }));
    return respond({
      ok: true,
      viewer_gate: "ok",
      stores,
      meta: { ranking_authority: live.rankingAuthority },
    } satisfies HomeStoresShelfResponse);
  } catch (e) {
    console.error("[api/home/stores-shelf]", e);
    return respond({ ok: false, error: "load_failed" }, 500);
  }
}

/**
 * CUT E — load HOME hero banners via campaign→inventory→creative SSOT.
 * Fail-closed: query errors → []; missing creative → omit slide (page stays healthy).
 * Legacy image_url is compatibility read only when creative missing for older ACTIVE rows.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  STORE_BANNER_AD_CAMPAIGN_TABLE,
  type StoreBannerAdCampaignRow,
  type StoreBannerAdSurface,
  isStoreBannerAdSurface,
  compareStoreBannerAdCampaigns,
} from "@/lib/stores/store-banner-ad-campaign-authority";
import type { StoresHomeHeroBannerSlide } from "@/lib/stores/store-banner-ad-exposure";
import { evaluateBannerHomeHeroExposure } from "@/lib/stores/advertising/banner-home-hero-exposure";
import type {
  DeliveryAdLifecycleStatus,
  DeliveryAdReviewStatus,
} from "@/lib/stores/advertising/delivery-ad-lifecycle";
import { DELIVERY_AD_CREATIVE_TABLE } from "@/lib/stores/advertising/delivery-ad-creative";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import { issueEligibleDeliveryAdExposure } from "@/lib/stores/advertising/delivery-ad-exposure-token";
import { loadDeliveryAdFundingStatusByCampaignIds } from "@/lib/stores/advertising/load-delivery-ad-campaign-funding-status";
import { loadEligibleBannerStoreRows } from "@/lib/stores/advertising/load-banner-store-eligibility";
import {
  deliveryBannerClickDestination,
  isDeliveryBannerEventBlocked,
  loadUnpromotableBannerEventIds,
} from "@/lib/stores/advertising/delivery-banner-serving";
import {
  excludeViewerOutOfRangeBannerStores,
  type BannerViewerOrigin,
} from "@/lib/stores/advertising/banner-viewer-serviceability";
import { bannerPlacementDefaultCapacity } from "@/lib/ads/banner-placement-capacity-ssot";
import { DELIVERY_HERO_PLACEMENT_KEY } from "@/lib/admin/ads-exposure/capacity-gate";

const BANNER_JUNCTION = "delivery_banner_campaign_inventories";
const INVENTORY_TABLE = "delivery_ad_inventories";

export type HomeHeroBannerResolvedSlide = StoresHomeHeroBannerSlide & {
  inventoryKey: "STORES_HOME_HERO";
  aspectRatioWidth: number;
  aspectRatioHeight: number;
  cropPolicy: string;
  objectPosition: string;
  creativeId: string | null;
  /** Present for sort / window debugging; optional on compatibility slides. */
  startAt?: string;
  /** CUT G — server-issued; customer events only. */
  exposureToken?: string | null;
  storeId?: string | null;
  /** B-10 — 샘플 매장 연결 배너 (API 응답에서 채움) */
  isSampleStore?: boolean;
};

function isLifecycle(v: unknown): v is DeliveryAdLifecycleStatus {
  return typeof v === "string" && v.length > 0;
}
function isReview(v: unknown): v is DeliveryAdReviewStatus {
  return typeof v === "string" && v.length > 0;
}

async function loadInventoryKeysByCampaign(
  sb: SupabaseClient,
  campaignIds: string[]
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!campaignIds.length) return out;
  const { data: links } = await sb
    .from(BANNER_JUNCTION)
    .select("campaign_id, inventory_id")
    .in("campaign_id", campaignIds);
  if (!links?.length) return out;
  const invIds = [...new Set(links.map((r) => String((r as { inventory_id: string }).inventory_id)))];
  const { data: invs } = await sb.from(INVENTORY_TABLE).select("id, key, is_active").in("id", invIds);
  const keyById = new Map<string, string>();
  for (const inv of invs ?? []) {
    const row = inv as { id: string; key: string; is_active?: boolean };
    if (row.is_active === false) continue;
    keyById.set(String(row.id), String(row.key));
  }
  for (const link of links) {
    const cid = String((link as { campaign_id: string }).campaign_id);
    const key = keyById.get(String((link as { inventory_id: string }).inventory_id));
    if (!key) continue;
    const list = out.get(cid) ?? [];
    if (!list.includes(key)) list.push(key);
    out.set(cid, list);
  }
  return out;
}

/**
 * Canonical HOME HERO loader — lifecycle ACTIVE + APPROVED + inventory + creative.
 */
export async function loadVisibleStoresHomeHeroBanners(
  sb: SupabaseClient,
  nowMs: number = Date.now(),
  /** ADC-04 — 매장 목록과 같은 origin. 생략 = 지역 필터 없음. */
  viewerOrigin: BannerViewerOrigin | null = null
): Promise<HomeHeroBannerResolvedSlide[]> {
  try {
    const { data, error } = await sb
      .from(STORE_BANNER_AD_CAMPAIGN_TABLE)
      .select(
        "id, surface, title, subtitle, image_url, cta_href, sort_order, start_at, end_at, is_active, store_id, creative_id, lifecycle_status, review_status, campaign_source"
      )
      .eq("surface", "stores_home_hero")
      .eq("lifecycle_status", "ACTIVE")
      .eq("review_status", "APPROVED");

    if (error) {
      // Compatibility: pre-lifecycle columns
      if (/lifecycle_status|review_status|column/i.test(String(error.message))) {
        return loadVisibleStoresHomeHeroBannersLegacy(sb, nowMs);
      }
      console.error("[loadVisibleStoresHomeHeroBanners]", error.message);
      return [];
    }

    const rows = (data ?? []) as Record<string, unknown>[];
    const ids = rows.map((r) => String(r.id ?? "")).filter(Boolean);
    /** v4 PERF-14 — 매장 조회 1회 (자격·좌표·샘플) — 샘플 여부는 슬라이드에 직접 싣는다 */
    let sampleStoreIds = new Set<string>();
    const [invMap, fundingMap, eligibleStoreIds, blockedEventIds] = await Promise.all([
      loadInventoryKeysByCampaign(sb, ids),
      loadDeliveryAdFundingStatusByCampaignIds(sb, {
        productKind: "banner",
        campaignIds: ids,
      }),
      // ADS-06 — 정지·비노출·삭제 매장 배너 제외 (검색상단 오가닉 풀과 같은 기준).
      // ADC-04 — 이어서 이 사용자 기준 배달 불가(목록 제외) 매장 배너 제외.
      loadEligibleBannerStoreRows(
        sb,
        rows.map((r) => (r.store_id == null ? null : String(r.store_id)))
      ).then(({ eligibleStoreIds: ids, rows: storeRows, sampleStoreIds: samples }) => {
        sampleStoreIds = samples;
        return excludeViewerOutOfRangeBannerStores(sb, ids, viewerOrigin, storeRows);
      }),
      // 광고 감사 2026-12-01: 이벤트 연결 배너가 있을 때만 이벤트 1회 조회
      loadUnpromotableBannerEventIds(sb, rows.map((r) => String(r.cta_href ?? "")), nowMs),
    ]);

    const creativeIds = rows
      .map((r) => (r.creative_id == null ? "" : String(r.creative_id)))
      .filter(Boolean);
    const creativeById = new Map<
      string,
      { assetPath: string; reviewStatus: DeliveryAdReviewStatus | null }
    >();
    if (creativeIds.length) {
      const { data: creatives } = await sb
        .from(DELIVERY_AD_CREATIVE_TABLE)
        .select("id, asset_path, review_status")
        .in("id", creativeIds);
      for (const c of creatives ?? []) {
        const raw = c as Record<string, unknown>;
        creativeById.set(String(raw.id), {
          assetPath: String(raw.asset_path ?? "").trim(),
          reviewStatus: isReview(raw.review_status) ? raw.review_status : null,
        });
      }
    }

    const invView = inventoryViewFromKey("STORES_HOME_HERO");
    const eligible: Array<{
      slide: HomeHeroBannerResolvedSlide;
      sortOrder: number;
      startAt: string;
    }> = [];

    for (const raw of rows) {
      const id = String(raw.id ?? "").trim();
      if (!id || !isLifecycle(raw.lifecycle_status) || !isReview(raw.review_status)) continue;

      const creativeId = raw.creative_id == null ? null : String(raw.creative_id);
      const creative = creativeId ? creativeById.get(creativeId) : null;
      const legacyUrl = String(raw.image_url ?? "").trim();
      const assetPath = creative?.assetPath || legacyUrl;
      const inventoryKeys = invMap.get(id) ?? (legacyUrl ? ["STORES_HOME_HERO"] : []);

      const gate = evaluateBannerHomeHeroExposure({
        campaign: {
          id,
          lifecycleStatus: raw.lifecycle_status,
          reviewStatus: raw.review_status,
          startAt: String(raw.start_at ?? ""),
          endAt: String(raw.end_at ?? ""),
          inventoryKeys,
          creativeAssetPath: assetPath,
          creativeReviewStatus: creative?.reviewStatus ?? null,
          ctaHref: String(raw.cta_href ?? ""),
          storeId: raw.store_id == null ? null : String(raw.store_id),
          campaignSource: raw.campaign_source == null ? "OWNER_PAID" : String(raw.campaign_source),
          fundingStatus: fundingMap.get(id) ?? "UNFUNDED",
        },
        eligibleStoreIds,
        nowMs,
      });
      if (!gate.ok) continue;

      const storeId = raw.store_id == null ? null : String(raw.store_id);
      // 광고 감사 2026-12-01: 끝난·비공개 이벤트로 연결된 배너는 내보내지 않는다 (예전: 「/ 로 시작」만 검사)
      if (isDeliveryBannerEventBlocked(String(raw.cta_href ?? ""), blockedEventIds)) continue;
      // D-28: 매장 없는 운영자 자체 배너도 노출 토큰을 발급해 노출을 기록한다(store_id NULL)
      // 광고 감사 2026-12-01: 클릭도 기록 — 매장 없으면 목적지 internal_path (예전: 빈 문자열 → 클릭 함수 실패)
      const { token } = issueEligibleDeliveryAdExposure({
        campaignId: id,
        productKind: "banner",
        creativeId,
        inventoryId: null,
        storeId,
        surface: "STORES_HOME_HERO",
        placementIndex: Number(raw.sort_order) || 0,
        ...deliveryBannerClickDestination(storeId, String(raw.cta_href ?? "")),
        preview: false,
      });

      eligible.push({
        sortOrder: Number(raw.sort_order) || 0,
        startAt: String(raw.start_at ?? ""),
        slide: {
          id,
          imageUrl: assetPath,
          title: raw.title == null ? null : String(raw.title).trim() || null,
          subtitle: raw.subtitle == null ? null : String(raw.subtitle).trim() || null,
          ctaHref: String(raw.cta_href ?? "").trim(),
          sortOrder: Number(raw.sort_order) || 0,
          inventoryKey: "STORES_HOME_HERO",
          aspectRatioWidth: invView.aspectRatioWidth,
          aspectRatioHeight: invView.aspectRatioHeight,
          cropPolicy: invView.cropPolicy,
          objectPosition: invView.objectPosition,
          creativeId,
          exposureToken: token,
          storeId,
          /** B-10 — 샘플 매장 연결 배너 (v4 PERF-14: 자격 조회 행에서) */
          isSampleStore: storeId ? sampleStoreIds.has(storeId) : false,
        },
      });
    }

    eligible.sort((a, b) =>
      compareStoreBannerAdCampaigns(
        { id: a.slide.id, sortOrder: a.sortOrder, startAt: a.startAt },
        { id: b.slide.id, sortOrder: b.sortOrder, startAt: b.startAt }
      )
    );
    const heroCap = bannerPlacementDefaultCapacity(DELIVERY_HERO_PLACEMENT_KEY);
    return eligible.slice(0, heroCap).map((e) => e.slide);
  } catch (e) {
    console.error("[loadVisibleStoresHomeHeroBanners]", e instanceof Error ? e.message : e);
    return [];
  }
}

/** Pre-CUT-B/E fallback — is_active + image_url only. */
async function loadVisibleStoresHomeHeroBannersLegacy(
  sb: SupabaseClient,
  nowMs: number
): Promise<HomeHeroBannerResolvedSlide[]> {
  const { data, error } = await sb
    .from(STORE_BANNER_AD_CAMPAIGN_TABLE)
    .select(
      "id, surface, title, subtitle, image_url, cta_href, sort_order, start_at, end_at, is_active"
    )
    .eq("surface", "stores_home_hero")
    .eq("is_active", true);
  if (error) {
    console.error("[loadVisibleStoresHomeHeroBannersLegacy]", error.message);
    return [];
  }
  const invView = inventoryViewFromKey("STORES_HOME_HERO");
  // PV-5: 고객 응답에 시작 시각을 싣지 않는다 — 정렬에만 쓰고 슬라이드에서는 뺀다(새 경로와 같음)
  const out: Array<{ slide: HomeHeroBannerResolvedSlide; startAt: string }> = [];
  for (const row of data ?? []) {
    const raw = row as Record<string, unknown>;
    if (!isStoreBannerAdSurface(raw.surface)) continue;
    const imageUrl = String(raw.image_url ?? "").trim();
    if (!imageUrl) continue;
    const startMs = Date.parse(String(raw.start_at ?? ""));
    const endMs = Date.parse(String(raw.end_at ?? ""));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (!(startMs <= nowMs && endMs > nowMs)) continue;
    out.push({
      startAt: String(raw.start_at ?? ""),
      slide: {
        id: String(raw.id),
        imageUrl,
        title: raw.title == null ? null : String(raw.title),
        subtitle: raw.subtitle == null ? null : String(raw.subtitle),
        ctaHref: String(raw.cta_href ?? ""),
        sortOrder: Number(raw.sort_order) || 0,
        inventoryKey: "STORES_HOME_HERO",
        aspectRatioWidth: invView.aspectRatioWidth,
        aspectRatioHeight: invView.aspectRatioHeight,
        cropPolicy: invView.cropPolicy,
        objectPosition: invView.objectPosition,
        creativeId: null,
      },
    });
  }
  out.sort((a, b) =>
    compareStoreBannerAdCampaigns(
      { id: a.slide.id, sortOrder: a.slide.sortOrder, startAt: a.startAt },
      { id: b.slide.id, sortOrder: b.slide.sortOrder, startAt: b.startAt }
    )
  );
  return out.map((e) => e.slide);
}

/** Kept for Admin/compat callers that need raw table rows. */
export async function loadStoreBannerAdCampaignsForSurface(
  sb: SupabaseClient,
  surface: StoreBannerAdSurface
): Promise<StoreBannerAdCampaignRow[]> {
  const { data, error } = await sb
    .from(STORE_BANNER_AD_CAMPAIGN_TABLE)
    .select(
      "id, surface, title, subtitle, image_url, cta_href, sort_order, start_at, end_at, is_active"
    )
    .eq("surface", surface);
  if (error) {
    if (error.message?.includes(STORE_BANNER_AD_CAMPAIGN_TABLE)) return [];
    console.error("[loadStoreBannerAdCampaignsForSurface]", error.message);
    return [];
  }
  const parsed: StoreBannerAdCampaignRow[] = [];
  for (const row of data ?? []) {
    const raw = row as Record<string, unknown>;
    if (!isStoreBannerAdSurface(raw.surface)) continue;
    const id = String(raw.id ?? "").trim();
    const imageUrl = String(raw.image_url ?? "").trim();
    if (!id || !imageUrl) continue;
    parsed.push({
      id,
      surface: raw.surface,
      title: raw.title == null ? null : String(raw.title),
      subtitle: raw.subtitle == null ? null : String(raw.subtitle),
      imageUrl,
      ctaHref: raw.cta_href == null ? "" : String(raw.cta_href),
      sortOrder: Number(raw.sort_order) || 0,
      startAt: String(raw.start_at ?? ""),
      endAt: String(raw.end_at ?? ""),
      isActive: raw.is_active === true,
    });
  }
  return parsed;
}

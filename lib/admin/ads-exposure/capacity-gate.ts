/**
 * Delivery HERO capacity gate — Owner LOCK.
 * STORES_HOME_HERO capacity = 5, period-overlap booking.
 * Same SSOT as Admin occupancy + runtime clamp (banner-placement-capacity-ssot).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BANNER_CAPACITY_FULL_COPY,
  BANNER_PLACEMENT_CAPACITY_SSOT,
  bannerPlacementDefaultCapacity,
} from "@/lib/ads/banner-placement-capacity-ssot";
import type { PlacementOccupancyInput } from "@/lib/admin/ads-operator/placement-occupancy";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { INVENTORY_KEY_TO_BANNER_DB_SURFACE } from "@/lib/stores/advertising/delivery-ad-placement";
import {
  bannerBrowseTargetsOverlap,
  parseBannerBrowseTarget,
  type BannerBrowseTarget,
} from "@/lib/stores/advertising/banner-browse-target";
import { translateBy } from "@/lib/i18n/translate-by";

export const DELIVERY_HERO_PLACEMENT_KEY = "STORES_HOME_HERO" as const;

export const DELIVERY_HERO_CAPACITY =
  BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.defaultCapacity;

/**
 * Occupies HERO pool for overlap booking (write gate).
 * Pending review must block overbook — not presentation-only ACTIVE/SCHEDULED.
 * ADC-10: 심사 대기 상태명은 lifecycle SSOT(`delivery-ad-lifecycle.ts` · DB CHECK)의
 * SUBMITTED / UNDER_REVIEW / CHANGES_REQUESTED — 존재하지 않는 PENDING_REVIEW·IN_REVIEW 로는 점유가 0 이었다.
 */
export const HERO_OCCUPYING_LIFECYCLES = new Set([
  "ACTIVE",
  "SCHEDULED",
  "SUBMITTED",
  "UNDER_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PAUSED_ADMIN",
  "PAUSED_OWNER",
]);

function rangesOverlap(
  aStart: string | null,
  aEnd: string | null,
  bStartMs: number,
  bEndMs: number
): boolean {
  const start = aStart ? Date.parse(aStart) : Number.NEGATIVE_INFINITY;
  const end = aEnd ? Date.parse(aEnd) : Number.POSITIVE_INFINITY;
  if (aStart && !Number.isFinite(start)) return false;
  if (aEnd && !Number.isFinite(end)) return false;
  return start <= bEndMs && end >= bStartMs;
}

export type CapacityGateResult =
  | {
      ok: true;
      placementKey: string;
      capacity: number;
      overlappingCount: number;
      vacant: number;
    }
  | {
      ok: false;
      error: "capacity_full" | "invalid_schedule" | "capacity_check_failed";
      placementKey: string;
      capacity: number;
      overlappingCount: number;
      vacant: number;
      messageKo: string;
      messageEn: string;
    };

/** SA-08: 점유 조회 실패 → 판매 막음 (자리 있음으로 통과시키지 않는다) */
function capacityCheckFailed(placementKey: string, capacity: number): CapacityGateResult {
  return {
    ok: false,
    error: "capacity_check_failed",
    placementKey,
    capacity,
    overlappingCount: 0,
    vacant: 0,
    messageKo: translateBy("ko", "owner_ads_error_check_failed"),
    messageEn: translateBy("en", "owner_ads_error_check_failed"),
  };
}

export function isDeliveryHeroPlacement(key: string): boolean {
  return key === DELIVERY_HERO_PLACEMENT_KEY;
}

export function assertHeroCapacityForWindow(input: {
  campaigns: PlacementOccupancyInput[];
  startAt: string;
  endAt: string;
  excludeCampaignId?: string | null;
  capacity?: number;
  /** B-02 — HERO 외 지면도 같은 판정 (기본 HERO). */
  placementKey?: string;
  /** B-02 — 업종 상단: 같은 업종 페이지에 함께 나올 수 있는 캠페인만 점유로 센다. */
  occupiesSamePool?: (campaign: PlacementOccupancyInput) => boolean;
}): CapacityGateResult {
  const placementKey = input.placementKey ?? DELIVERY_HERO_PLACEMENT_KEY;
  const startMs = Date.parse(input.startAt);
  const endMs = Date.parse(input.endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return {
      ok: false,
      error: "invalid_schedule",
      placementKey,
      capacity: input.capacity ?? DELIVERY_HERO_CAPACITY,
      overlappingCount: 0,
      vacant: 0,
      messageKo: translateBy("ko", "admin_s7d_capacity_end_after_start"),
      messageEn: translateBy("en", "admin_s7d_capacity_end_after_start"),
    };
  }

  const cap = input.capacity ?? DELIVERY_HERO_CAPACITY;
  const pool = (
    input.excludeCampaignId
      ? input.campaigns.filter((c) => c.id !== input.excludeCampaignId)
      : input.campaigns
  ).filter(
    (c) =>
      c.inventoryKeys.includes(placementKey) &&
      HERO_OCCUPYING_LIFECYCLES.has(String(c.lifecycleStatus ?? "").toUpperCase()) &&
      rangesOverlap(c.startAt, c.endAt, startMs, endMs) &&
      (input.occupiesSamePool ? input.occupiesSamePool(c) : true)
  );

  const overlappingCount = pool.length;
  const vacant = Math.max(0, cap - overlappingCount);
  if (overlappingCount >= cap) {
    return {
      ok: false,
      error: "capacity_full",
      placementKey,
      capacity: cap,
      overlappingCount,
      vacant,
      messageKo: BANNER_CAPACITY_FULL_COPY.humanKo,
      messageEn: BANNER_CAPACITY_FULL_COPY.humanEn,
    };
  }

  return {
    ok: true,
    placementKey,
    capacity: cap,
    overlappingCount,
    vacant,
  };
}

type BannerCampaignRow = {
  id: string;
  store_id?: string | null;
  owner_user_id?: string | null;
  title?: string | null;
  image_url?: string | null;
  creative_id?: string | null;
  campaign_source?: string | null;
  sort_order?: number | null;
  lifecycle_status?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  surface?: string | null;
  browse_primary_slug?: string | null;
  browse_secondary_slug?: string | null;
};

export type HeroOccupancyCampaign = PlacementOccupancyInput & {
  ownerUserId: string | null;
  imageUrl: string | null;
  campaignSource: string | null;
  sortOrder: number | null;
  /** B-01 — 업종 상단 배너 대상 (없음·NULL = 전체 업종) */
  browseTarget?: BannerBrowseTarget;
};

/**
 * Load HERO-occupying banner campaigns for capacity / occupancy / reorder.
 * Junction: delivery_banner_campaign_inventories.inventory_id → delivery_ad_inventories.key
 */
export async function loadHeroOccupancyCampaigns(
  sb: SupabaseClient
): Promise<HeroOccupancyCampaign[]> {
  return loadBannerOccupancyCampaigns(sb, DELIVERY_HERO_PLACEMENT_KEY);
}

/** 점유 조회 한 번에 읽는 최대 행 (R-36 — 넘으면 fail-closed) */
const BANNER_OCCUPANCY_ROW_CAP = 2000;

/** B-02 — 지면(inventory key)별 점유 캠페인. HERO 와 같은 규칙(점유 lifecycle + 기간 겹침). */
export async function loadBannerOccupancyCampaigns(
  sb: SupabaseClient,
  placementKey: string
): Promise<HeroOccupancyCampaign[]> {
  const { data, error } = await sb
    .from(STORE_BANNER_AD_CAMPAIGN_TABLE)
    .select(
      "id, store_id, owner_user_id, title, image_url, creative_id, campaign_source, sort_order, lifecycle_status, start_at, end_at, surface, browse_primary_slug, browse_secondary_slug"
    )
    /**
     * 광고 감사 SA-08 (2026-11-26): 자리를 차지하는 상태만 읽는다(예전: 상태 조건 없이 500행 — 종료 행이 쌓이면 점유 행이 빠졌다).
     * 조회 실패는 「자리 0개 사용」이 아니라 오류로 올린다 — 판매 쪽은 막는다(fail-closed).
     */
    .in("lifecycle_status", [...HERO_OCCUPYING_LIFECYCLES])
    .limit(BANNER_OCCUPANCY_ROW_CAP);
  if (error) {
    console.warn("[capacity-gate] load hero campaigns", error.message);
    throw new Error("capacity_check_failed");
  }
  /** R-36: 상한까지 꽉 차면 일부만 읽었을 수 있다 — 잘린 채 자리 계산하지 않고 「확인 못 함」으로 닫는다 */
  if ((data ?? []).length >= BANNER_OCCUPANCY_ROW_CAP) {
    console.warn("[capacity-gate] occupancy rows hit cap", BANNER_OCCUPANCY_ROW_CAP);
    throw new Error("capacity_check_failed");
  }

  const rows = ((data ?? []) as BannerCampaignRow[]).filter((r) =>
    HERO_OCCUPYING_LIFECYCLES.has(String(r.lifecycle_status ?? "").toUpperCase())
  );
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const storeIds = [...new Set(rows.map((r) => String(r.store_id ?? "")).filter(Boolean))];
  const storeNameById = new Map<string, string>();
  if (storeIds.length) {
    const { data: stores } = await sb
      .from("stores")
      .select("id, store_name")
      .in("id", storeIds);
    for (const store of stores ?? []) {
      const row = store as { id?: string; store_name?: string | null };
      const id = String(row.id ?? "");
      const name = String(row.store_name ?? "").trim();
      if (id && name) storeNameById.set(id, name);
    }
  }
  const invByCampaign = new Map<string, string[]>();
  const { data: links, error: linksErr } = await sb
    .from("delivery_banner_campaign_inventories")
    .select("campaign_id, inventory_id")
    .in("campaign_id", ids);
  /** R-15: 연결 조회 실패를 「점유 없음」으로 넘기지 않는다(fail-closed) */
  if (linksErr) throw new Error("capacity_check_failed");
  const invIds = [
    ...new Set(
      (links ?? [])
        .map((l) => String((l as { inventory_id?: string }).inventory_id ?? ""))
        .filter(Boolean)
    ),
  ];
  const keyByInvId = new Map<string, string>();
  if (invIds.length) {
    const { data: invs, error: invErr } = await sb
      .from("delivery_ad_inventories")
      .select("id, key, is_active")
      .in("id", invIds);
    if (invErr) throw new Error("capacity_check_failed");
    for (const inv of invs ?? []) {
      const row = inv as { id: string; key: string; is_active?: boolean };
      if (row.is_active === false) continue;
      keyByInvId.set(String(row.id), String(row.key));
    }
  }
  for (const link of links ?? []) {
    const cid = String((link as { campaign_id?: string }).campaign_id ?? "");
    const key = keyByInvId.get(String((link as { inventory_id?: string }).inventory_id ?? ""));
    if (!cid || !key) continue;
    const list = invByCampaign.get(cid) ?? [];
    if (!list.includes(key)) list.push(key);
    invByCampaign.set(cid, list);
  }

  const out: HeroOccupancyCampaign[] = [];
  for (const r of rows) {
    const keys = invByCampaign.get(r.id);
    const surface = String(r.surface ?? "");
    const surfaceKey = Object.entries(INVENTORY_KEY_TO_BANNER_DB_SURFACE).find(([, v]) => v === surface)?.[0];
    const inventoryKeys = keys && keys.length > 0 ? keys : surfaceKey ? [surfaceKey] : [];
    if (!inventoryKeys.includes(placementKey)) continue;
    const storeId = r.store_id ? String(r.store_id) : null;
    out.push({
      id: r.id,
      storeId,
      storeName:
        (storeId ? storeNameById.get(storeId) : null) ??
        (String(r.title ?? "").trim() || r.id.slice(0, 8)),
      title: String(r.title ?? "").trim() || null,
      inventoryKeys,
      lifecycleStatus: String(r.lifecycle_status ?? ""),
      startAt: r.start_at ? String(r.start_at) : null,
      endAt: r.end_at ? String(r.end_at) : null,
      creativeId: r.creative_id ? String(r.creative_id) : null,
      ownerUserId: r.owner_user_id ? String(r.owner_user_id) : null,
      imageUrl: String(r.image_url ?? "").trim() || null,
      campaignSource: String(r.campaign_source ?? "").trim() || null,
      sortOrder:
        typeof r.sort_order === "number" && Number.isFinite(r.sort_order)
          ? r.sort_order
          : null,
      capacity: bannerPlacementDefaultCapacity(placementKey),
      browseTarget: parseBannerBrowseTarget(r),
    });
  }
  return out;
}

/**
 * B-02·B-04 — 배너 등록·승인·일정 저장 수용량 (모든 배너 지면, 캠페인의 실제 지면 기준).
 * 상한 = 수용량 SSOT max. 업종 상단은 같은 업종 페이지에 함께 나올 수 있는 캠페인끼리만 센다.
 */
export async function assertDeliveryBannerCapacityAvailable(
  sb: SupabaseClient,
  input: {
    inventoryKey: string;
    startAt: string;
    endAt: string;
    excludeCampaignId?: string | null;
    browseTarget?: BannerBrowseTarget | null;
  }
): Promise<CapacityGateResult> {
  const key = String(input.inventoryKey ?? "").trim();
  const ssot = (BANNER_PLACEMENT_CAPACITY_SSOT as Record<string, { max: number } | undefined>)[key];
  if (!ssot) {
    return { ok: true, placementKey: key, capacity: 1, overlappingCount: 0, vacant: 1 };
  }
  let campaigns: HeroOccupancyCampaign[];
  try {
    campaigns = await loadBannerOccupancyCampaigns(sb, key);
  } catch {
    return capacityCheckFailed(key, ssot.max);
  }
  const target = input.browseTarget ?? { primarySlug: null, secondarySlug: null };
  return assertHeroCapacityForWindow({
    campaigns,
    startAt: input.startAt,
    endAt: input.endAt,
    excludeCampaignId: input.excludeCampaignId,
    capacity: ssot.max,
    placementKey: key,
    occupiesSamePool:
      key === "STORES_CATEGORY_TOP"
        ? (c) =>
            bannerBrowseTargetsOverlap(
              (c as HeroOccupancyCampaign).browseTarget ?? { primarySlug: null, secondarySlug: null },
              target
            )
        : undefined,
  });
}

/** B-04 — 저장된 배너 캠페인의 실제 지면·업종 대상 (승인·일정 저장 수용량 검사용). */
export async function loadBannerCampaignPlacement(
  sb: SupabaseClient,
  campaignId: string
): Promise<{ inventoryKey: string; browseTarget: BannerBrowseTarget } | null> {
  const { data } = await sb
    .from(STORE_BANNER_AD_CAMPAIGN_TABLE)
    .select("id, surface, browse_primary_slug, browse_secondary_slug")
    .eq("id", campaignId)
    .maybeSingle();
  if (!data) return null;
  const row = data as BannerCampaignRow;
  const { data: links } = await sb
    .from("delivery_banner_campaign_inventories")
    .select("inventory_id")
    .eq("campaign_id", campaignId);
  const invIds = (links ?? []).map((l) => String((l as { inventory_id?: string }).inventory_id ?? "")).filter(Boolean);
  let inventoryKey: string | null = null;
  if (invIds.length) {
    const { data: invs } = await sb.from("delivery_ad_inventories").select("key").in("id", invIds).limit(1);
    inventoryKey = invs?.[0] ? String((invs[0] as { key: string }).key) : null;
  }
  inventoryKey ??=
    Object.entries(INVENTORY_KEY_TO_BANNER_DB_SURFACE).find(([, v]) => v === String(row.surface ?? ""))?.[0] ?? null;
  if (!inventoryKey) return null;
  return { inventoryKey, browseTarget: parseBannerBrowseTarget(row) };
}

export async function assertDeliveryHeroCapacityAvailable(
  sb: SupabaseClient,
  input: {
    startAt: string;
    endAt: string;
    excludeCampaignId?: string | null;
    inventoryKey?: string | null;
  }
): Promise<CapacityGateResult> {
  const key = String(input.inventoryKey ?? DELIVERY_HERO_PLACEMENT_KEY).trim();
  if (!isDeliveryHeroPlacement(key)) {
    return {
      ok: true,
      placementKey: key,
      capacity: 1,
      overlappingCount: 0,
      vacant: 1,
    };
  }
  let campaigns: HeroOccupancyCampaign[];
  try {
    campaigns = await loadHeroOccupancyCampaigns(sb);
  } catch {
    return capacityCheckFailed(key, 0);
  }
  return assertHeroCapacityForWindow({
    campaigns,
    startAt: input.startAt,
    endAt: input.endAt,
    excludeCampaignId: input.excludeCampaignId,
  });
}

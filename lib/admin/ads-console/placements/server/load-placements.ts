/**
 * 자리·순서 · 자리 지도 읽기 (광고 설계 v4 §6-1 · §6-7) — 요청 1번에 정해진 수의 조회만 한다(자리마다 따로 읽지 않음):
 *  1) 광고 원장 함수 1번 (`admin_ads_ledger_rows` — 진행 중 상태 · DIPICK·매장 홍보·팝업·당겨서 새로고침·내정보·이벤트·상위노출)
 *  2) 피드 캠페인 1번 + 상한 설정 1번 → 정보공유 자리(주제·노출 수 포함 · `loadLoungeSlots` 에 넘겨 다시 읽지 않음) · 마켓 자리
 *  3) 인트로 소재 1번 · 홈 구성 1번 · 홈 구성 정책 1번 · 업종 정책 1번 · 배달 광고 판매 표 1번 · 마켓 카테고리 이름 1번
 * 화면이 쓰는 모양은 순수 투영 `projectPlacements` 가 만든다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADS_CONSOLE_LEDGER_ROWS_RPC,
  ADS_CONSOLE_ROW_CAP,
} from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleRowFromLedger, adsConsoleRowsFromHomeBanners } from "@/lib/admin/ads-console/list-model";
import { adsConsoleFeedCampaignIdentity } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { DELIVERY_BANNER_CREATIVE_READINESS } from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import { listFeedAdCampaignsForAdmin } from "@/lib/ads/feed-ad-campaigns-db";
import { loadFeedAdPoolCapacitySettings } from "@/lib/ads/feed-ad-pool-capacity-server";
import { loadLoungeSlots } from "@/lib/ads/feed-ad-lounge-slots";
import {
  countFeedAdPoolOccupancy,
  feedAdPoolCapacity,
  feedAdPoolKey,
  feedAdPoolOccupiesCampaign,
} from "@/lib/ads/feed-ad-pool-capacity";
import { listEligibleCampaignsForPlacement, type FeedAdCampaignView } from "@/lib/ads/feed-ad-placement";
import { listLaunchIntroPoolRows } from "@/lib/launch-intro/pool-server";
import { LAUNCH_INTRO_PUBLIC_BUCKET } from "@/lib/launch-intro/document";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { loadRuntimeCompositionPolicy } from "@/lib/stores/composition/stores-composition-policy-runtime";
import {
  homeBannerBeforeRestPolicyEnabled,
  homePaidAdInsertionPolicyMax,
} from "@/lib/stores/composition/stores-composition-insertion-live";
import { listBrowseScopePolicyRows, mapBrowseScopeDbRow } from "@/lib/stores/product/stores-browse-scope-policy-db";
import { resolveBrowseScopePolicy } from "@/lib/stores/product/stores-browse-scope-policy-catalog";
import { loadDeliveryAdCommercialCatalog } from "@/lib/stores/advertising/delivery-ad-commercial-catalog";
import {
  PLACEMENT_SPOTS,
} from "@/lib/admin/ads-console/placements/placement-registry";
import {
  placementSellableWithoutPrice,
  projectPlacements,
  type PlacementItemView,
  type PlacementLedgerRow,
  type PlacementLoungeSurface,
  type PlacementsModel,
  type PlacementTradeTarget,
} from "@/lib/admin/ads-console/placements/placement-model";

/** 원장에서 읽는 종류 — 피드(캠페인 표)·인트로(소재 표)·홈 배너(홈 구성)는 원천 표에서 따로 읽는다 */
export const PLACEMENT_LEDGER_KINDS: readonly AdsConsoleKind[] = [
  ...new Set(
    PLACEMENT_SPOTS.filter((s) => s.ledgerLocationKeys.length > 0 && !s.key.includes("_feed_"))
      .flatMap((s) => s.kinds)
      .filter((k) => k !== "intro" && k !== "home_banner")
  ),
];

/** 진행 중 원장 탭만 (끝난·반려·삭제 행은 자리를 차지하지 않는다) */
const LEDGER_ACTIVE_TABS = ["pending", "scheduled", "live", "waiting", "paused", "incomplete"] as const;

const LEDGER_SELECT = [
  "source_id",
  "kind",
  "family",
  "ledger_domain",
  "ops",
  "status_tab",
  "at",
  "location_key",
  "location_target",
  "location_target_name",
  "advertiser_type",
  "advertiser_id",
  "advertiser_name",
  "pay_currency",
  "start_at",
  "end_at",
  "title",
  "image_url",
  "priority",
  "deleted",
].join(", ");

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** 원장 원문 → 자리 행 (상태·광고주 판정은 광고 콘솔 목록과 같은 함수) */
export function placementLedgerRowFromRaw(raw: Record<string, unknown>, nowMs: number): PlacementLedgerRow | null {
  const row = adsConsoleRowFromLedger(raw, nowMs);
  if (!row || raw.deleted === true) return null;
  return {
    kind: row.kind,
    id: row.id,
    status: row.status,
    advertiserClass: row.advertiserClass,
    advertiserName: row.advertiserName,
    title: row.title,
    imageUrl: row.imageUrl,
    locationKey: row.locationKey,
    locationTarget: row.locationTarget,
    locationTargetName: row.locationTargetName,
    startAt: row.startAt,
    endAt: row.endAt,
    priority: num(raw.priority),
    at: row.at,
  };
}

function feedItem(c: FeedAdCampaignView): PlacementItemView {
  const ident = adsConsoleFeedCampaignIdentity({
    campaignId: c.id,
    existingRequestId: c.requestId ?? null,
    eventLinked: false,
    source: c.source,
  });
  return {
    kind: ident.kind,
    id: ident.adId,
    title: c.name || null,
    imageUrl: c.slides[0]?.imageUrl || null,
    advertiserClass: ident.advertiserClass,
    advertiserName: null,
    status: "live",
    startAt: c.startAt,
    endAt: c.endAt,
    orderValue: null,
    revision: null,
    detailHref: `/admin/advertising/ads/${encodeURIComponent(ident.kind)}/${encodeURIComponent(ident.adId)}`,
  };
}

export async function loadPlacements(sb: SupabaseClient, nowMs: number = Date.now()): Promise<PlacementsModel> {
  const nowIso = new Date(nowMs).toISOString();
  const ledgerQuery = sb
    .rpc(ADS_CONSOLE_LEDGER_ROWS_RPC, {
      p_popup_winner_ids: [] as string[],
      p_pending_asset: DELIVERY_BANNER_CREATIVE_READINESS.pendingAssetPath,
      p_now: nowIso,
      p_include_deleted: false,
    })
    .select(LEDGER_SELECT)
    .in("kind", [...PLACEMENT_LEDGER_KINDS])
    .in("status_tab", [...LEDGER_ACTIVE_TABS])
    .order("at", { ascending: false })
    .range(0, ADS_CONSOLE_ROW_CAP - 1);

  const [ledgerRes, campaigns, settings, introRes, home, homePolicy, browseRows, catalog] = await Promise.all([
    ledgerQuery,
    listFeedAdCampaignsForAdmin(sb),
    loadFeedAdPoolCapacitySettings(sb),
    listLaunchIntroPoolRows(sb),
    loadHomeLayoutFromStore().catch(() => null),
    loadRuntimeCompositionPolicy(sb, "home").catch(() => null),
    listBrowseScopePolicyRows(sb).catch(() => null),
    loadDeliveryAdCommercialCatalog(sb).catch(() => null),
  ]);
  if (ledgerRes.error) throw new Error(ledgerRes.error.message);

  const ledger = ((Array.isArray(ledgerRes.data) ? ledgerRes.data : []) as unknown as Record<string, unknown>[])
    .map((r) => placementLedgerRowFromRaw(r, nowMs))
    .filter((r): r is PlacementLedgerRow => r != null);

  // ── 정보공유 (캠페인·상한을 넘겨 다시 읽지 않는다) ──
  const lounge = await loadLoungeSlots(sb, nowMs, { campaigns, settings });
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const loungeSurfaces: PlacementLoungeSurface[] = lounge.surfaces.map((s) => ({
    key: s.key,
    kind: s.kind,
    topicSlug: s.topicSlug,
    topicName: s.topicName,
    topicNameEn: s.topicNameEn,
    used: s.used,
    capacity: s.capacity,
    ads: s.ads.map((a) => {
      const c = byId.get(a.id);
      const item = c ? feedItem(c) : null;
      return {
        id: a.id,
        name: a.name,
        kind: a.kind,
        endAt: a.endAt,
        imageUrl: a.imageUrl,
        impressionsToday: a.impressionsToday,
        impressionsYesterday: a.impressionsYesterday,
        fairnessWarning: a.fairnessWarning,
        detailKind: item?.kind,
        detailId: item?.id,
        advertiserClass: item?.advertiserClass,
        startAt: c?.startAt ?? null,
      };
    }),
  }));

  // ── 마켓 (홈 · 카테고리별) ──
  const trade = campaigns.filter((c) => c.domain === "trade");
  const occupancy = countFeedAdPoolOccupancy(trade, nowMs);
  const categoryIds = [
    ...new Set(
      trade
        .filter((c) => c.placement === "TRADE_CATEGORY" && feedAdPoolOccupiesCampaign(c, nowMs))
        .map((c) => String(c.targetCategoryId ?? "").trim())
        .filter(Boolean)
    ),
  ];
  const names = new Map<string, string>();
  if (categoryIds.length) {
    const { data } = await sb.from("categories").select("id, name").in("id", categoryIds);
    for (const r of (data ?? []) as { id?: string; name?: string | null }[]) {
      if (r.id) names.set(String(r.id), String(r.name ?? "").trim());
    }
  }
  const tradeHome: PlacementTradeTarget = {
    key: "",
    label: null,
    used: occupancy.get(feedAdPoolKey("TRADE_HOME", {})) ?? 0,
    capacity: feedAdPoolCapacity("TRADE_HOME", { settings }),
    ads: listEligibleCampaignsForPlacement(trade, { domain: "trade", placement: "TRADE_HOME", nowMs }).map(feedItem),
  };
  const tradeCategories: PlacementTradeTarget[] = categoryIds.sort().map((id) => ({
    key: id,
    label: names.get(id) || null,
    used: occupancy.get(feedAdPoolKey("TRADE_CATEGORY", { targetCategoryId: id })) ?? 0,
    capacity: feedAdPoolCapacity("TRADE_CATEGORY", { target: id, settings }),
    ads: listEligibleCampaignsForPlacement(trade, {
      domain: "trade",
      placement: "TRADE_CATEGORY",
      categoryId: id,
      nowMs,
    }).map(feedItem),
  }));

  // ── 인트로 ──
  const introRows = introRes.ok ? introRes.rows : [];
  const intro = introRows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    sortOrder: r.sort_order,
    startAt: r.start_at,
    endAt: r.end_at,
    imageUrl: r.image_path ? sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).getPublicUrl(r.image_path).data.publicUrl : null,
    updatedAt: r.updated_at,
    locale: r.locale,
  }));

  // ── 홈 배너 (저장값이 없으면 앱 기본값 — 운영 배너가 아니다) ──
  const homeBanners =
    home && home.source === "db"
      ? adsConsoleRowsFromHomeBanners(home.config.banners, nowMs)
          // 삭제 표시된 배너는 자리·순서에 넣지 않는다 (광고 목록 「삭제됨」에만 · 설계 v4 5-1)
          .filter((b) => b.status !== "deleted")
          .map((b) => ({
          id: b.id,
          title: b.title,
          imageUrl: b.imageUrl,
          status: b.status,
          startAt: b.startAt,
          endAt: b.endAt,
        }))
      : [];

  // ── DIPICK 자리 켜짐 ──
  const homeMiddleOn = homePolicy ? homeBannerBeforeRestPolicyEnabled(homePolicy.rows) : null;
  const sponsoredHomeMax = homePolicy ? homePaidAdInsertionPolicyMax(homePolicy.rows) : null;
  const categoryTopOn = new Map<string, boolean>();
  if (browseRows) {
    const mapped = browseRows.map(mapBrowseScopeDbRow);
    const byScope = new Map(mapped.map((r) => [r.scopeKey, r]));
    for (const r of mapped) {
      if (r.subSlug) continue;
      const primary = String(r.primarySlug ?? "").trim().toLowerCase();
      if (!primary) continue;
      const resolved = resolveBrowseScopePolicy({ primarySlug: primary, subSlug: null, primaryRow: byScope.get(r.scopeKey) ?? r, subRow: null });
      categoryTopOn.set(primary, resolved.bannerAds.enabled === true);
    }
  }

  return projectPlacements({
    nowIso,
    ledger,
    lounge: {
      surfaces: loungeSurfaces,
      allBase: lounge.capacity.allBase,
      topicBase: lounge.capacity.topicBase,
    },
    trade: {
      home: tradeHome,
      categories: tradeCategories,
      categoryBase: feedAdPoolCapacity("TRADE_CATEGORY", { settings }),
    },
    intro,
    homeBanners,
    homeRevision: home?.source === "db" ? home.revision : null,
    homeMiddleOn,
    categoryTopOn,
    sponsoredHomeMax,
    sellableWithoutPrice: catalog ? placementSellableWithoutPrice(catalog.placements, catalog.packages) : [],
  });
}

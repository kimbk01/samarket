/**
 * 광고 감사 2026-12-01 — 목록 쪽 DIPICK 배너·매장 홍보 행에 판(lifecycle_status·updated_at)을 붙인다.
 * 목록·묶음 조치(일시중지·종료)가 화면이 본 판을 보내 「그 사이 다른 관리자가 바꿈」을 막는다(공통 조치 API DEF-6).
 * 쿼리는 표마다 1번(이 쪽 행만).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdsConsoleRow, AdsConsoleServingBlock } from "@/lib/admin/ads-console/types";
import { loadEligibleBannerStoreIds } from "@/lib/stores/advertising/load-banner-store-eligibility";
import {
  isBannerEventPromotableAt,
  loadBannerEventLookup,
  type BannerEventLookup,
} from "@/lib/stores/advertising/delivery-banner-serving";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";

/** 노출 막힘 이유를 보는 상태 (끝남·정지·초안은 원래 안 나가니 보지 않는다) */
const SERVING_STATUSES = new Set(["live", "scheduled"]);

/**
 * 광고 감사 2026-12-01 (DIPICK): 앱은 매장이 비공개·승인 취소되거나 연결 이벤트가 끝나면 배너를 빼는데 어드민은 「노출 중」이었다.
 * 앱 로더와 같은 기준(`loadEligibleBannerStoreIds` · `loadUnpromotableBannerEventIds`)으로 막힘 이유를 붙인다.
 * 자동 정지·환급은 하지 않는다(돈 — 관리자가 보고 조치).
 */
export function deliveryServingBlockOf(input: {
  kind: string;
  status: string;
  storeId: string | null;
  ctaHref: string | null;
  /** 예약 행은 배너 시작 시각으로 이벤트를 판정한다 */
  startAt: string | null;
  eligibleStoreIds: ReadonlySet<string>;
  events: BannerEventLookup;
  nowMs?: number;
}): AdsConsoleServingBlock | null {
  if (input.kind !== "delivery_banner" && input.kind !== "delivery_sponsored") return null;
  if (!SERVING_STATUSES.has(input.status)) return null;
  if (input.storeId && !input.eligibleStoreIds.has(input.storeId)) return "store_not_eligible";
  if (input.kind === "delivery_banner") {
    const nowMs = input.nowMs ?? Date.now();
    const startMs = input.startAt ? Date.parse(input.startAt) : NaN;
    const atMs = input.status === "scheduled" && Number.isFinite(startMs) && startMs > nowMs ? startMs : nowMs;
    if (!isBannerEventPromotableAt(input.events, input.ctaHref, atMs)) return "event_unavailable";
  }
  return null;
}

export async function attachAdsConsoleDeliveryVersions<T extends AdsConsoleRow>(
  sb: SupabaseClient,
  rows: readonly T[]
): Promise<T[]> {
  const byTable: Record<string, string[]> = { banner: [], sponsored: [] };
  for (const r of rows) {
    if (r.kind === "delivery_banner") byTable.banner!.push(r.id);
    if (r.kind === "delivery_sponsored") byTable.sponsored!.push(r.id);
  }
  if (!byTable.banner!.length && !byTable.sponsored!.length) return [...rows];
  const versions = new Map<string, { lifecycle: string; updatedAt: string }>();
  const hrefs = new Map<string, string>();
  const load = async (table: string, ids: string[], withHref: boolean) => {
    if (!ids.length) return;
    const { data, error } = await sb
      .from(table)
      .select(withHref ? "id, lifecycle_status, updated_at, cta_href" : "id, lifecycle_status, updated_at")
      .in("id", ids);
    // 읽기 실패 = 판 없음 → 묶음 조치가 그 행에서 400(판 필요)로 멈춘다(덮어쓰지 않음)
    if (error) {
      console.error("[ads-console list] delivery version read", error.message);
      return;
    }
    for (const v of (data ?? []) as unknown as { id?: string; lifecycle_status?: string; updated_at?: string; cta_href?: string | null }[]) {
      if (v.id && v.lifecycle_status && v.updated_at) versions.set(String(v.id), { lifecycle: v.lifecycle_status, updatedAt: v.updated_at });
      if (v.id && v.cta_href) hrefs.set(String(v.id), String(v.cta_href));
    }
  };
  await Promise.all([load(STORE_BANNER_AD_CAMPAIGN_TABLE, byTable.banner!, true), load(STORE_PAID_AD_CAMPAIGN_TABLE, byTable.sponsored!, false)]);

  // 막힘 판정 대상 = 노출 중·예약 행만 (매장 1회 · 이벤트는 연결이 있을 때만 1회)
  const serving = rows.filter((r) => (r.kind === "delivery_banner" || r.kind === "delivery_sponsored") && SERVING_STATUSES.has(r.status));
  const noEvents: BannerEventLookup = { ids: [], rows: new Map(), failed: false };
  const [eligibleStoreIds, events] = serving.length
    ? await Promise.all([
        loadEligibleBannerStoreIds(sb, serving.map((r) => r.storeId)),
        loadBannerEventLookup(sb, serving.filter((r) => r.kind === "delivery_banner").map((r) => hrefs.get(r.id) ?? null)),
      ])
    : [new Set<string>(), noEvents];

  return rows.map((r) => {
    if (r.kind !== "delivery_banner" && r.kind !== "delivery_sponsored") return r;
    const servingBlock = deliveryServingBlockOf({
      kind: r.kind,
      status: r.status,
      storeId: r.storeId,
      ctaHref: hrefs.get(r.id) ?? null,
      startAt: r.startAt,
      eligibleStoreIds,
      events,
    });
    return { ...r, version: versions.get(r.id) ?? null, servingBlock };
  });
}

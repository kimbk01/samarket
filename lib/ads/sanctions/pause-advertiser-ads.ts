/**
 * 계정 정지 연동 — 광고주가 정지·차단되거나 매장이 운영 중지·비노출이 되면 그 광고주의 노출 중 광고를 일시중지한다
 * (설계 plan.html v3 §7 「계정 정지와 연동」 · impl-spec §6). 일시중지 동안 기간 보전은 각 재개 함수가 한다(재개 때 종료일 연장).
 *
 * - DB 트리거가 아니라 **정지 처리 서버 함수에서** 부른다(회원 = admin-member-moderation suspend·ban,
 *   매장 = execute-admin-store-patch-action suspend_store · set_store_visible false).
 * - 기존 일시중지 함수만 부른다(새 상태 변경 없음): 상위노출 `applyBoostLifecycle` pause · 피드 배너 `adminPauseFeedAd` ·
 *   DIPICK 배너/매장 홍보 `adminTransitionDeliveryAdCampaign` pause · 사장님 팝업 `transitionPlatformPopupCampaign` paused.
 * - 하나가 실패해도 나머지는 계속하고, 정지 처리 자체를 되돌리지 않는다(결과만 돌려주고 로그).
 * - 정지 해제·노출 복구 때 자동 재개는 하지 않는다(관리자가 광고 상세에서 재개).
 * - 운영 광고(DIPICK 운영 배너 DIBAY_FIRST_PARTY 등)는 광고주가 아니므로 건드리지 않는다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyBoostLifecycle } from "@/lib/promotion/admin-boost-lifecycle";
import { adminPauseFeedAd } from "@/lib/ads/admin-feed-ad-lifecycle";
import { adminTransitionDeliveryAdCampaign } from "@/lib/stores/advertising/admin-delivery-ad-writer";
import { adminActionAllowed } from "@/lib/stores/advertising/admin-delivery-ad-contract";
import type { DeliveryAdLifecycleStatus } from "@/lib/stores/advertising/delivery-ad-lifecycle";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";
import { transitionPlatformPopupCampaign } from "@/lib/platform-popup/admin-transitions";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

export type PausedAdRef = { kind: string; id: string };
export type PauseAdvertiserAdsResult = {
  paused: PausedAdRef[];
  failed: (PausedAdRef & { error: string })[];
};

/** 감사·DB 함수 사유 칸 (2자 이상) — 관리자 사유가 없을 때 쓰는 기술 코드(화면 문장 아님) */
export const AD_PAUSE_ON_SUSPENSION_REASON = "account_suspension" as const;
export const AD_PAUSE_ON_STORE_HIDDEN_REASON = "store_hidden" as const;

function cleanReason(reason: string | null | undefined, fallback: string): string {
  const r = String(reason ?? "").trim();
  return r.length >= 2 ? r.slice(0, 500) : fallback;
}

const emptyResult = (): PauseAdvertiserAdsResult => ({ paused: [], failed: [] });

function mergePauseResults(parts: readonly PauseAdvertiserAdsResult[]): PauseAdvertiserAdsResult {
  return {
    paused: parts.flatMap((p) => p.paused),
    failed: parts.flatMap((p) => p.failed),
  };
}

/** 상위노출 (거래·커뮤니티) 노출 중 → 일시중지 */
async function pauseMemberPromotions(
  sb: SupabaseClient,
  memberId: string,
  actorId: string,
  reason: string,
  nowIso: string
): Promise<PauseAdvertiserAdsResult> {
  const out = emptyResult();
  try {
    const { data: orders } = await sb
      .from("point_promotion_orders")
      .select("id, domain, order_status, end_at, deleted_at")
      .eq("user_id", memberId)
      .eq("order_status", "active");
    for (const o of (orders ?? []) as {
      id: string;
      domain?: string | null;
      end_at?: string | null;
      deleted_at?: string | null;
    }[]) {
      if (o.deleted_at) continue;
      if (o.end_at && o.end_at <= nowIso) continue;
      const domain = o.domain === "community" ? "community" : "trade";
      const kind = domain === "community" ? "community_promotion" : "trade_promotion";
      const res = await applyBoostLifecycle(sb, {
        orderId: o.id,
        domain,
        action: "pause",
        adminUserId: actorId,
        reason,
      });
      if (res.ok) out.paused.push({ kind, id: o.id });
      else out.failed.push({ kind, id: o.id, error: res.error });
    }
  } catch (e) {
    console.error("[pause-advertiser-ads] promotions", e instanceof Error ? e.message : e);
  }
  return out;
}

/** 회원 피드 배너 노출 중·예약 → 일시중지 */
async function pauseMemberFeedAds(
  sb: SupabaseClient,
  memberId: string,
  actorId: string,
  reason: string
): Promise<PauseAdvertiserAdsResult> {
  const out = emptyResult();
  try {
    const { data: reqs } = await sb
      .from("feed_ad_requests")
      .select("id, campaign_id")
      .eq("user_id", memberId)
      .not("campaign_id", "is", null);
    const campaignIds = ((reqs ?? []) as { campaign_id?: string | null }[])
      .map((r) => String(r.campaign_id ?? ""))
      .filter(Boolean);
    if (campaignIds.length) {
      const { data: camps } = await sb
        .from("feed_ad_campaigns")
        .select("id, status, deleted_at")
        .in("id", campaignIds)
        .in("status", ["active", "scheduled"]);
      for (const c of (camps ?? []) as { id: string; deleted_at?: string | null }[]) {
        if (c.deleted_at) continue;
        const res = await adminPauseFeedAd(sb, {
          campaignId: c.id,
          adminUserId: actorId,
          publicReason: null,
          internalReason: reason,
          screen: "account_suspension",
        });
        if (res.ok) out.paused.push({ kind: "feed_member", id: c.id });
        else out.failed.push({ kind: "feed_member", id: c.id, error: String(res.error ?? "failed") });
      }
    }
  } catch (e) {
    console.error("[pause-advertiser-ads] feed", e instanceof Error ? e.message : e);
  }
  return out;
}

/**
 * 회원 광고(상위노출 · 회원 피드 배너) 일시중지.
 * 종류 묶음은 서로 독립이라 동시에 돌리고, 묶음 안 광고는 하나씩(기존 조치 함수 그대로) — 실패는 광고마다 모은다.
 */
async function pauseMemberRunningAdsWithoutPoolInvalidate(
  sb: SupabaseClient,
  input: { memberId: string; actorId: string; reason?: string | null; now?: Date }
): Promise<PauseAdvertiserAdsResult> {
  const memberId = input.memberId.trim();
  if (!memberId) return emptyResult();
  const reason = cleanReason(input.reason, AD_PAUSE_ON_SUSPENSION_REASON);
  const nowIso = (input.now ?? new Date()).toISOString();
  return mergePauseResults(
    await Promise.all([
      pauseMemberPromotions(sb, memberId, input.actorId, reason, nowIso),
      pauseMemberFeedAds(sb, memberId, input.actorId, reason),
    ])
  );
}

/** DIPICK 배너 또는 매장 홍보 (운영 광고 DIBAY_FIRST_PARTY 제외) */
async function pauseStoreDeliveryAds(
  sb: SupabaseClient,
  storeIds: readonly string[],
  actorId: string,
  reason: string,
  productKind: "banner" | "store_sponsored",
  table: string,
  kind: "delivery_banner" | "delivery_sponsored"
): Promise<PauseAdvertiserAdsResult> {
  const out = emptyResult();
  try {
    const { data } = await sb
      .from(table)
      .select("id, lifecycle_status, updated_at, campaign_source, deleted_at")
      .in("store_id", storeIds)
      .in("lifecycle_status", ["ACTIVE", "SCHEDULED"]);
    for (const c of (data ?? []) as {
      id: string;
      lifecycle_status: string;
      updated_at: string;
      campaign_source?: string | null;
      deleted_at?: string | null;
    }[]) {
      if (c.deleted_at) continue;
      if (String(c.campaign_source ?? "OWNER_PAID") === "DIBAY_FIRST_PARTY") continue;
      const from = c.lifecycle_status as DeliveryAdLifecycleStatus;
      if (!adminActionAllowed("pause", from)) {
        out.failed.push({ kind, id: c.id, error: "illegal_transition" });
        continue;
      }
      const res = await adminTransitionDeliveryAdCampaign(sb, {
        adminUserId: actorId,
        productKind,
        campaignId: c.id,
        action: "pause",
        expectedLifecycle: from,
        expectedUpdatedAt: c.updated_at,
        reason,
      });
      if (res.ok) out.paused.push({ kind, id: c.id });
      else out.failed.push({ kind, id: c.id, error: String(res.error) });
    }
  } catch (e) {
    console.error("[pause-advertiser-ads] delivery", productKind, e instanceof Error ? e.message : e);
  }
  return out;
}

/** 사장님 팝업 노출 중·예약 → 일시중지 */
async function pauseStorePopups(
  sb: SupabaseClient,
  storeIds: readonly string[],
  actorId: string,
  reason: string
): Promise<PauseAdvertiserAdsResult> {
  const out = emptyResult();
  try {
    const { data: pops } = await sb
      .from("platform_popup_campaigns")
      .select("id, status, deleted_at")
      .in("owner_store_id", storeIds)
      .in("status", ["active", "scheduled"]);
    for (const p of (pops ?? []) as { id: string; deleted_at?: string | null }[]) {
      if (p.deleted_at) continue;
      const res = await transitionPlatformPopupCampaign(sb, {
        campaignId: p.id,
        actorUserId: actorId,
        actorRole: "admin",
        nextStatus: "paused",
        reason,
      });
      if (res.ok) out.paused.push({ kind: "popup_owner", id: p.id });
      else out.failed.push({ kind: "popup_owner", id: p.id, error: res.error });
    }
  } catch (e) {
    console.error("[pause-advertiser-ads] popup", e instanceof Error ? e.message : e);
  }
  return out;
}

/** 매장 광고(DIPICK 배너 · 매장 홍보 · 사장님 팝업) 일시중지 — 종류 묶음은 동시에 */
async function pauseStoreRunningAdsWithoutPoolInvalidate(
  sb: SupabaseClient,
  input: { storeIds: readonly string[]; actorId: string; reason?: string | null }
): Promise<PauseAdvertiserAdsResult> {
  const storeIds = [...new Set(input.storeIds.map((s) => s.trim()).filter(Boolean))];
  if (!storeIds.length) return emptyResult();
  const reason = cleanReason(input.reason, AD_PAUSE_ON_STORE_HIDDEN_REASON);
  return mergePauseResults(
    await Promise.all([
      pauseStoreDeliveryAds(sb, storeIds, input.actorId, reason, "banner", STORE_BANNER_AD_CAMPAIGN_TABLE, "delivery_banner"),
      pauseStoreDeliveryAds(
        sb,
        storeIds,
        input.actorId,
        reason,
        "store_sponsored",
        STORE_PAID_AD_CAMPAIGN_TABLE,
        "delivery_sponsored"
      ),
      pauseStorePopups(sb, storeIds, input.actorId, reason),
    ])
  );
}

/** 회원이 사장님인 매장 id 전부 (회원 정지 → 그 매장의 DIPICK 광고·사장님 팝업도 일시중지) */
export async function listMemberOwnedStoreIds(sb: SupabaseClient, memberId: string): Promise<string[]> {
  const id = memberId.trim();
  if (!id) return [];
  try {
    const { data, error } = await sb.from("stores").select("id").eq("owner_user_id", id);
    if (error) {
      console.error("[pause-advertiser-ads] owned stores", error.message);
      return [];
    }
    return ((data ?? []) as { id?: string | null }[]).map((r) => String(r.id ?? "")).filter(Boolean);
  } catch (e) {
    console.error("[pause-advertiser-ads] owned stores", e instanceof Error ? e.message : e);
    return [];
  }
}

/** 정지 처리 쪽에서 부르는 한 줄 — 절대 throw 하지 않는다 */
export async function safePauseAdvertiserRunningAds(
  sb: SupabaseClient,
  input: {
    memberId?: string | null;
    storeIds?: readonly string[];
    /** 회원 정지·차단 — 그 회원이 사장님인 매장의 매장 광고(DIPICK 배너·매장 홍보·사장님 팝업)도 일시중지 */
    includeMemberOwnedStores?: boolean;
    actorId: string | null | undefined;
    reason?: string | null;
  }
): Promise<PauseAdvertiserAdsResult> {
  let out = emptyResult();
  const actorId = String(input.actorId ?? "").trim();
  if (!actorId) return out;
  try {
    const memberId = input.memberId?.trim() ?? "";
    const ownedStoreIds =
      memberId && input.includeMemberOwnedStores ? await listMemberOwnedStoreIds(sb, memberId) : [];
    const storeIds = [...new Set([...(input.storeIds ?? []), ...ownedStoreIds])];
    // 회원 광고 · 매장 광고는 서로 독립 — 동시에
    out = mergePauseResults(
      await Promise.all([
        memberId ? pauseMemberRunningAds(sb, { memberId, actorId, reason: input.reason }) : Promise.resolve(emptyResult()),
        storeIds.length ? pauseStoreRunningAds(sb, { storeIds, actorId, reason: input.reason }) : Promise.resolve(emptyResult()),
      ])
    );
  } catch (e) {
    console.error("[pause-advertiser-ads]", e instanceof Error ? e.message : e);
  }
  if (out.failed.length) console.error("[pause-advertiser-ads] failed", JSON.stringify(out.failed).slice(0, 2000));
  return out;
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function pauseMemberRunningAds(
  ...args: Parameters<typeof pauseMemberRunningAdsWithoutPoolInvalidate>
): ReturnType<typeof pauseMemberRunningAdsWithoutPoolInvalidate> {
  try {
    return await pauseMemberRunningAdsWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function pauseStoreRunningAds(
  ...args: Parameters<typeof pauseStoreRunningAdsWithoutPoolInvalidate>
): ReturnType<typeof pauseStoreRunningAdsWithoutPoolInvalidate> {
  try {
    return await pauseStoreRunningAdsWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

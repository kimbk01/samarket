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

/** 회원 광고(상위노출 · 회원 피드 배너) 일시중지 */
export async function pauseMemberRunningAds(
  sb: SupabaseClient,
  input: { memberId: string; actorId: string; reason?: string | null; now?: Date }
): Promise<PauseAdvertiserAdsResult> {
  const out: PauseAdvertiserAdsResult = { paused: [], failed: [] };
  const memberId = input.memberId.trim();
  if (!memberId) return out;
  const reason = cleanReason(input.reason, AD_PAUSE_ON_SUSPENSION_REASON);
  const nowIso = (input.now ?? new Date()).toISOString();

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
        adminUserId: input.actorId,
        reason,
      });
      if (res.ok) out.paused.push({ kind, id: o.id });
      else out.failed.push({ kind, id: o.id, error: res.error });
    }
  } catch (e) {
    console.error("[pause-advertiser-ads] promotions", e instanceof Error ? e.message : e);
  }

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
          adminUserId: input.actorId,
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

/** 매장 광고(DIPICK 배너 · 매장 홍보 · 사장님 팝업) 일시중지 */
export async function pauseStoreRunningAds(
  sb: SupabaseClient,
  input: { storeIds: readonly string[]; actorId: string; reason?: string | null }
): Promise<PauseAdvertiserAdsResult> {
  const out: PauseAdvertiserAdsResult = { paused: [], failed: [] };
  const storeIds = [...new Set(input.storeIds.map((s) => s.trim()).filter(Boolean))];
  if (!storeIds.length) return out;
  const reason = cleanReason(input.reason, AD_PAUSE_ON_STORE_HIDDEN_REASON);

  for (const [productKind, table, kind] of [
    ["banner", STORE_BANNER_AD_CAMPAIGN_TABLE, "delivery_banner"],
    ["store_sponsored", STORE_PAID_AD_CAMPAIGN_TABLE, "delivery_sponsored"],
  ] as const) {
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
          adminUserId: input.actorId,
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
  }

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
        actorUserId: input.actorId,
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

/** 정지 처리 쪽에서 부르는 한 줄 — 절대 throw 하지 않는다 */
export async function safePauseAdvertiserRunningAds(
  sb: SupabaseClient,
  input: { memberId?: string | null; storeIds?: readonly string[]; actorId: string | null | undefined; reason?: string | null }
): Promise<PauseAdvertiserAdsResult> {
  const out: PauseAdvertiserAdsResult = { paused: [], failed: [] };
  const actorId = String(input.actorId ?? "").trim();
  if (!actorId) return out;
  try {
    if (input.memberId?.trim()) {
      const r = await pauseMemberRunningAds(sb, { memberId: input.memberId, actorId, reason: input.reason });
      out.paused.push(...r.paused);
      out.failed.push(...r.failed);
    }
    if (input.storeIds?.length) {
      const r = await pauseStoreRunningAds(sb, { storeIds: input.storeIds, actorId, reason: input.reason });
      out.paused.push(...r.paused);
      out.failed.push(...r.failed);
    }
  } catch (e) {
    console.error("[pause-advertiser-ads]", e instanceof Error ? e.message : e);
  }
  if (out.failed.length) console.error("[pause-advertiser-ads] failed", JSON.stringify(out.failed).slice(0, 2000));
  return out;
}

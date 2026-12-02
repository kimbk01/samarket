/**
 * 제재 종료 (설계 plan.html v3 §7 「제재 종료」 · impl-spec §3 sanction_end · §6) — 통합 조치 API(C1)가 이 함수를 부른다.
 *
 * 정책 위반 사유 코드 + 메모 → 기존 종료 함수를 **환급 0 귀책**으로 불러 즉시 종료 → 제재 종료 기록(ad_sanction_events)
 * + (신고에서 왔으면) 그 신고를 처리됨으로 → 광고주 알림.
 *   상위노출(마켓)      runTradePromotionAction end · fault member  (회원 알림 = 기존 notifyTradePromotionDecision)
 *   상위노출(정보공유)  runCommunityPromotionOrderAction end · fault member (회원 알림 = 기존 notifyCommunityPromotionEnded)
 *   피드 배너           adminEndFeedAd · fault member (회원 신청 배너면 기존 notifyFeedAdMember admin_ended)
 *   DIPICK 배너·매장 홍보 admin_delivery_ad_end_with_refund · fault owner (사장님 알림 = sanction-notify.ts)
 *   사장님 팝업         admin_platform_popup_owner_end_with_refund · fault owner (사장님 알림 = sanction-notify.ts)
 *   운영 팝업·당겨서 새로고침 transitionPlatformPopupCampaign ended (광고주 없음 — 알림 없음)
 * 새 돈 계산은 없다. 종료 함수가 실패하면 기록·알림 없이 그 오류를 돌려준다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { translate } from "@/lib/i18n/messages";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { runTradePromotionAction } from "@/lib/admin/trade-admin/trade-promotion-admin";
import { runCommunityPromotionOrderAction } from "@/lib/admin/community-admin/community-promotion-order-action";
import { adminEndFeedAd, FEED_AD_PUBLIC_REASON_MAX } from "@/lib/ads/admin-feed-ad-lifecycle";
import { resolveFeedAdTarget } from "@/lib/admin/advertising-workspace/feed-ad-admin-actions";
import { transitionPlatformPopupCampaign } from "@/lib/platform-popup/admin-transitions";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";
import { ADMIN_DELIVERY_AD_END_WITH_REFUND_RPC } from "@/lib/stores/advertising/admin-delivery-ad-end";
import { adminEndOwnerPopupWithRefund } from "@/lib/ads/sanctions/owner-popup-end";
import { safeNotifyOwnerAdSanctionEnd } from "@/lib/ads/sanctions/sanction-notify";
import {
  AD_SANCTION_NO_REFUND_FAULT,
  AD_SANCTION_REASON_LABEL_KEY,
  isAdSanctionEndKind,
  isAdSanctionReasonCode,
  type AdSanctionEndKind,
  type AdSanctionReasonCode,
} from "@/lib/ads/sanctions/sanction-contract";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";

export const ADMIN_AD_SANCTION_RECORD_RPC = "admin_ad_sanction_record" as const;

export type SanctionEndAdInput = {
  kind: string;
  id: string;
  adminId: string;
  reasonCode: string;
  memo?: string | null;
  reportId?: string | null;
  /** 시험·호출 측 주입용 (없으면 service_role 클라이언트) */
  sb?: SupabaseClient;
};

export type SanctionEndAdResult =
  | {
      ok: true;
      kind: AdSanctionEndKind;
      id: string;
      eventId: string | null;
      refundAmount: number;
      notified: boolean;
      reportUpdated: boolean;
      /** 종료는 됐지만 제재 종료 기록을 남기지 못함 (로그 확인 필요) */
      recordFailed?: true;
    }
  | { ok: false; error: string; httpStatus: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EndOutcome =
  | { ok: true; refundAmount: number; notified: boolean }
  | { ok: false; error: string; httpStatus: number };

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function fail(error: string, httpStatus: number): { ok: false; error: string; httpStatus: number } {
  return { ok: false, error, httpStatus };
}

/** 광고주에게 보이는 종료 사유 문장 — 광고주 알림 언어로 (「정책 위반: 허위 광고」) */
export function sanctionPublicReason(language: AppLanguageCode, code: AdSanctionReasonCode): string {
  return translate(language, "ads_sanction_public_reason", {
    reason: translate(language, AD_SANCTION_REASON_LABEL_KEY[code]),
  }).slice(0, FEED_AD_PUBLIC_REASON_MAX);
}

async function languageOf(sb: SupabaseClient, userId: string | null | undefined): Promise<AppLanguageCode> {
  const uid = String(userId ?? "").trim();
  if (!uid) return "ko";
  try {
    return await loadNotificationUserLanguage(sb, uid);
  } catch {
    return "ko";
  }
}

async function endPromotion(
  sb: SupabaseClient,
  kind: "trade_promotion" | "community_promotion",
  input: { id: string; adminId: string; code: AdSanctionReasonCode; memo: string | null }
): Promise<EndOutcome> {
  const { data: order } = await sb
    .from("point_promotion_orders")
    .select("id, domain, user_id")
    .eq("id", input.id)
    .maybeSingle();
  const o = order as { domain?: string | null; user_id?: string | null } | null;
  if (!o) return fail("not_found", 404);
  if ((kind === "community_promotion") !== (o.domain === "community")) return fail("kind_mismatch", 409);
  const reason = sanctionPublicReason(await languageOf(sb, o.user_id), input.code);
  const reasonCode = `sanction_${input.code}`;

  if (kind === "trade_promotion") {
    const res = await runTradePromotionAction(sb, {
      orderId: input.id,
      actorId: input.adminId,
      action: "end",
      reason,
      fault: AD_SANCTION_NO_REFUND_FAULT.promotion,
      reasonCode,
    });
    if (!res.ok) return fail(res.error, res.httpStatus);
    return { ok: true, refundAmount: num(res.data.refund_points), notified: !res.notifyWarning };
  }
  const res = await runCommunityPromotionOrderAction(sb, null, {
    orderId: input.id,
    actorId: input.adminId,
    action: "end",
    reason,
    fault: AD_SANCTION_NO_REFUND_FAULT.promotion,
    reasonCode,
    internalReason: input.memo ?? undefined,
  });
  if (!res.ok) return fail(res.error, res.httpStatus);
  return { ok: true, refundAmount: num(res.body.refundPoints), notified: true };
}

async function endFeed(
  sb: SupabaseClient,
  kind: "feed_member" | "feed_admin",
  input: { id: string; adminId: string; code: AdSanctionReasonCode; memo: string | null }
): Promise<EndOutcome> {
  const target = await resolveFeedAdTarget(sb, input.id);
  if (!target.campaignId) return fail("not_found", 404);
  if (kind === "feed_member" && !target.requestId) {
    const { data: camp } = await sb.from("feed_ad_campaigns").select("request_id").eq("id", target.campaignId).maybeSingle();
    if (!(camp as { request_id?: string | null } | null)?.request_id) return fail("kind_mismatch", 409);
  }
  let ownerId: string | null = null;
  if (target.requestId) {
    const { data: req } = await sb.from("feed_ad_requests").select("user_id").eq("id", target.requestId).maybeSingle();
    ownerId = (req as { user_id?: string | null } | null)?.user_id ?? null;
  }
  const res = await adminEndFeedAd(sb, {
    campaignId: target.campaignId,
    adminUserId: input.adminId,
    fault: AD_SANCTION_NO_REFUND_FAULT.feed,
    publicReason: sanctionPublicReason(await languageOf(sb, ownerId), input.code),
    internalReason: input.memo,
    screen: "sanction_end",
  });
  if (!res.ok) {
    const code = String(res.error ?? "save_failed");
    return fail(code, code === "not_found" ? 404 : code === "already_ended" || code === "not_active" ? 409 : 400);
  }
  return { ok: true, refundAmount: num(res.refund_points), notified: Boolean(ownerId) };
}

async function endDelivery(
  sb: SupabaseClient,
  kind: "delivery_banner" | "delivery_sponsored",
  input: { id: string; adminId: string; code: AdSanctionReasonCode }
): Promise<EndOutcome> {
  const table = kind === "delivery_banner" ? STORE_BANNER_AD_CAMPAIGN_TABLE : STORE_PAID_AD_CAMPAIGN_TABLE;
  const { data: camp } = await sb.from(table).select("id, owner_user_id, store_id").eq("id", input.id).maybeSingle();
  const c = camp as { owner_user_id?: string | null; store_id?: string | null } | null;
  if (!c) return fail("not_found", 404);
  const { data, error } = await sb.rpc(ADMIN_DELIVERY_AD_END_WITH_REFUND_RPC, {
    p_campaign_id: input.id,
    p_admin_id: input.adminId,
    p_fault: AD_SANCTION_NO_REFUND_FAULT.delivery,
    // 사유 문장 = 광고주(사장님) 언어 — 사장님 화면·알림에 그대로 보인다
    p_reason: sanctionPublicReason(await languageOf(sb, c.owner_user_id), input.code),
    p_preview: false,
  });
  if (error) return fail("rpc_failed", 500);
  const p = (data ?? null) as Record<string, unknown> | null;
  if (!p || p.ok !== true) {
    const raw = typeof p?.error === "string" ? p.error : "";
    const code = /^[a-z_]{1,64}$/.test(raw) ? raw : "rpc_failed";
    return fail(code, code === "not_found" ? 404 : code === "already_ended" || code === "illegal_transition" ? 409 : 400);
  }
  const notified = await safeNotifyOwnerAdSanctionEnd(sb, {
    ownerUserId: c.owner_user_id,
    storeId: c.store_id,
    adKind: kind,
    adId: input.id,
    reasonCode: input.code,
  });
  return { ok: true, refundAmount: num(p.refund_amount), notified };
}

/** 사장님 팝업 id = 캠페인 id 또는 사장님 신청 id (원장 행은 둘 다 있다) → 캠페인 id · 사장님 · 매장 */
async function resolveOwnerPopup(
  sb: SupabaseClient,
  id: string
): Promise<{ campaignId: string; ownerUserId: string | null; storeId: string | null } | null> {
  const { data: camp } = await sb
    .from("platform_popup_campaigns")
    .select("id, owner_request_id, owner_store_id")
    .eq("id", id)
    .maybeSingle();
  let campaignId: string | null = null;
  let requestId: string | null = null;
  let storeId: string | null = null;
  if (camp) {
    const c = camp as { id: string; owner_request_id?: string | null; owner_store_id?: string | null };
    campaignId = c.id;
    requestId = c.owner_request_id ?? null;
    storeId = c.owner_store_id ?? null;
  } else {
    requestId = id;
  }
  let ownerUserId: string | null = null;
  const reqQuery = requestId
    ? sb.from("platform_popup_owner_requests").select("id, owner_user_id, store_id, admin_campaign_id").eq("id", requestId)
    : sb
        .from("platform_popup_owner_requests")
        .select("id, owner_user_id, store_id, admin_campaign_id")
        .eq("admin_campaign_id", campaignId ?? "");
  const { data: req } = await reqQuery.maybeSingle();
  if (req) {
    const r = req as { owner_user_id?: string | null; store_id?: string | null; admin_campaign_id?: string | null };
    ownerUserId = r.owner_user_id ?? null;
    storeId = storeId ?? r.store_id ?? null;
    campaignId = campaignId ?? r.admin_campaign_id ?? null;
  }
  if (!campaignId && requestId) {
    const { data: byReq } = await sb
      .from("platform_popup_campaigns")
      .select("id")
      .eq("owner_request_id", requestId)
      .maybeSingle();
    campaignId = (byReq as { id?: string } | null)?.id ?? null;
  }
  return campaignId ? { campaignId, ownerUserId, storeId } : null;
}

async function endOwnerPopup(
  sb: SupabaseClient,
  input: { id: string; adminId: string; code: AdSanctionReasonCode }
): Promise<EndOutcome> {
  const target = await resolveOwnerPopup(sb, input.id);
  if (!target) return fail("not_found", 404);
  const res = await adminEndOwnerPopupWithRefund(sb, {
    campaignId: target.campaignId,
    adminUserId: input.adminId,
    fault: AD_SANCTION_NO_REFUND_FAULT.popupOwner,
    reason: sanctionPublicReason(await languageOf(sb, target.ownerUserId), input.code),
  });
  if (!res.ok) return fail(res.error, res.httpStatus);
  const notified = await safeNotifyOwnerAdSanctionEnd(sb, {
    ownerUserId: target.ownerUserId,
    storeId: target.storeId,
    adKind: "popup_owner",
    adId: input.id,
    reasonCode: input.code,
  });
  return { ok: true, refundAmount: res.refundAmount, notified };
}

async function endOperatorPopup(
  sb: SupabaseClient,
  kind: "popup_admin" | "ptr",
  input: { id: string; adminId: string; code: AdSanctionReasonCode }
): Promise<EndOutcome> {
  const { data: camp } = await sb
    .from("platform_popup_campaigns")
    .select("id, presentation_type, owner_store_id, owner_request_id")
    .eq("id", input.id)
    .maybeSingle();
  const c = camp as {
    presentation_type?: string | null;
    owner_store_id?: string | null;
    owner_request_id?: string | null;
  } | null;
  if (!c) return fail("not_found", 404);
  if ((kind === "ptr") !== (c.presentation_type === "ptr_reveal")) return fail("kind_mismatch", 409);
  if (c.owner_store_id || c.owner_request_id) return fail("kind_mismatch", 409);
  const res = await transitionPlatformPopupCampaign(sb, {
    campaignId: input.id,
    actorUserId: input.adminId,
    actorRole: "admin",
    nextStatus: "ended",
    // 운영 팝업·PTR 은 광고주가 운영자 — 조치한 관리자 언어
    reason: sanctionPublicReason(await languageOf(sb, input.adminId), input.code),
  });
  if (!res.ok) return fail(res.error, res.httpStatus ?? 400);
  return { ok: true, refundAmount: 0, notified: false };
}

async function sanctionEndAdWithoutPoolInvalidate(input: SanctionEndAdInput): Promise<SanctionEndAdResult> {
  if (!isAdSanctionEndKind(input.kind)) return fail("sanction_not_supported", 400);
  const id = String(input.id ?? "").trim();
  if (!UUID_RE.test(id)) return fail("not_found", 404);
  const adminId = String(input.adminId ?? "").trim();
  if (!adminId) return fail("forbidden", 403);
  if (!isAdSanctionReasonCode(input.reasonCode)) return fail("invalid_reason_code", 400);
  const reportId = String(input.reportId ?? "").trim();
  if (reportId && !UUID_RE.test(reportId)) return fail("invalid_report_id", 400);
  const sb = input.sb ?? tryCreateSupabaseServiceClient();
  if (!sb) return fail("service_unavailable", 503);

  const kind: AdSanctionEndKind = input.kind;
  const code: AdSanctionReasonCode = input.reasonCode;
  const memoRaw = String(input.memo ?? "").trim();
  const memo = memoRaw ? memoRaw.slice(0, 1000) : null;
  const args = { id, adminId, code, memo };

  let outcome: EndOutcome;
  switch (kind) {
    case "trade_promotion":
    case "community_promotion":
      outcome = await endPromotion(sb, kind, args);
      break;
    case "feed_member":
    case "feed_admin":
      outcome = await endFeed(sb, kind, args);
      break;
    case "delivery_banner":
    case "delivery_sponsored":
      outcome = await endDelivery(sb, kind, args);
      break;
    case "popup_owner":
      outcome = await endOwnerPopup(sb, args);
      break;
    case "popup_admin":
    case "ptr":
      outcome = await endOperatorPopup(sb, kind, args);
      break;
  }
  if (!outcome.ok) return outcome;

  if (outcome.refundAmount > 0) {
    // 환급 0 귀책으로 불렀는데 환급이 나왔다면 종료 함수 규칙이 바뀐 것 — 기록은 사실대로 남기고 로그로 알린다.
    console.error("[sanction-end] unexpected refund", kind, id, outcome.refundAmount);
  }

  const { data, error } = await sb.rpc(ADMIN_AD_SANCTION_RECORD_RPC, {
    p_ad_kind: kind,
    p_ad_id: id,
    p_reason_code: code,
    p_memo: memo,
    p_admin: adminId,
    p_report_id: reportId || null,
    p_refund_amount: outcome.refundAmount,
  });
  const rec = (data ?? null) as { ok?: boolean; event_id?: string; report_updated?: boolean } | null;
  if (error || !rec || rec.ok !== true) {
    console.error("[sanction-end] record failed", kind, id, error?.message ?? rec);
    return {
      ok: true,
      kind,
      id,
      eventId: null,
      refundAmount: outcome.refundAmount,
      notified: outcome.notified,
      reportUpdated: false,
      recordFailed: true,
    };
  }
  return {
    ok: true,
    kind,
    id,
    eventId: typeof rec.event_id === "string" ? rec.event_id : null,
    refundAmount: outcome.refundAmount,
    notified: outcome.notified,
    reportUpdated: rec.report_updated === true,
  };
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
async function sanctionEndAdImpl(
  ...args: Parameters<typeof sanctionEndAdWithoutPoolInvalidate>
): ReturnType<typeof sanctionEndAdWithoutPoolInvalidate> {
  try {
    return await sanctionEndAdWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function sanctionEndAd(...args: Parameters<typeof sanctionEndAdImpl>): ReturnType<typeof sanctionEndAdImpl> {
  try {
    return await sanctionEndAdImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

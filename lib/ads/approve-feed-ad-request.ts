/**
 * Member Feed Ad Request — Admin approve financial + campaign activation.
 * CONTRACT (PHASE 1):
 *   1. CAPTURED POINT + NO VALID AD = IMPOSSIBLE
 *   2. ACTIVE AD + UNPAID/UNRESOLVED BILLING = IMPOSSIBLE
 *
 * Authority: prepare draft (non-eligible) → CAPTURE → activate.
 * Not: CAPTURE-first (leak) · Not: active-first then CAPTURE (unpaid active).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  feedAdCreativeUrlRejectReason,
  isProductionReachableFeedAdCreativeUrl,
} from "@/lib/ads/feed-ad-creative-url";
import {
  captureHeldPointsForFeedAdRequest,
  compensateFeedAdPointHold,
  releaseHeldPointsForFeedAdRequest,
  uncaptureFeedAdPointHold,
} from "@/lib/ads/feed-ad-request-point-flow";
import { feedAdDestinationRef, feedAdDomainAllowsNoDestination } from "@/lib/ads/feed-ad-destination";
import { normalizeFeedAdTopicSlug } from "@/lib/ads/feed-ad-placement";
import { memberFeedAdCampaignName } from "@/lib/ads/feed-ad-advertiser-name";
import { assertFeedAdPoolCapacityAvailable } from "@/lib/ads/feed-ad-pool-capacity-server";
import { isFeedAdPoolCapacityDbError } from "@/lib/ads/feed-ad-pool-capacity";
import { notifyFeedAdMember } from "@/lib/ads/feed-ad-notices";
import { checkMemberFeedAdDestination } from "@/lib/ads/feed-ad-member-destination-check";
import { feedAdCommunitySlidesPairError, normalizeFeedAdWideAnchor } from "@/lib/ads/feed-ad-community-card";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

export type ApproveFeedAdRequestResult =
  | { ok: true; status: "active"; campaignId: string }
  | {
      ok: false;
      error: string;
      httpStatus?: number;
      /** FB-P09: 화면 안내(한국어) — 동시 승인에서 자리가 차서 진 경우 */
      message?: string;
      /** FB-P09: 보류 포인트가 그대로 남았는지 (진 쪽 = true) */
      holdKept?: boolean;
    };

type RequestRow = {
  id: string;
  user_id: string;
  product_id: string;
  domain: string;
  placement: string;
  target_category_id: string | null;
  target_topic_slug: string | null;
  destination_type: string | null;
  destination_id: string | null;
  destination_url: string | null;
  duration_days: number;
  point_cost: number;
  status: string;
  reviewed_by: string | null;
};

async function deleteCampaignCascade(
  sb: SupabaseClient,
  campaignId: string
): Promise<void> {
  await sb.from("feed_ad_creatives").delete().eq("campaign_id", campaignId);
  await sb.from("feed_ad_campaigns").delete().eq("id", campaignId);
}

async function unclaimReview(
  sb: SupabaseClient,
  requestId: string,
  adminUserId: string
): Promise<void> {
  await sb
    .from("feed_ad_requests")
    .update({
      reviewed_by: null,
      reviewed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("status", "pending_review")
    .eq("reviewed_by", adminUserId);
}

/**
 * B-DB (2026-11-27): 포인트를 보상 환급(compensate)한 뒤에는 「검토 중」으로 되돌리지 않고 반려(system_failure)로 닫는다 —
 * 예전에는 보류 없는 「검토 중」 신청이 남아 다시 승인하면 돈 없이 광고가 나갈 수 있었다. 회원에게 알림.
 * (회원이 그 사이 취소했으면 덮어쓰지 않음)
 */
async function closeRequestAfterCompensation(
  sb: SupabaseClient,
  requestId: string,
  userId: string,
  domain: string | null
): Promise<void> {
  const now = new Date().toISOString();
  const { data } = await sb
    .from("feed_ad_requests")
    .update({
      status: "rejected",
      review_reason: "system_failure",
      campaign_id: null,
      reviewed_by: null,
      reviewed_at: now,
      updated_at: now,
    })
    .eq("id", requestId)
    .eq("status", "pending_review")
    .select("id")
    .maybeSingle();
  if (data && userId) {
    await notifyFeedAdMember(sb, { userId, requestId, kind: "system_failure", domain });
  }
}

/**
 * Approve pending member feed-ad request.
 * Double-click: claim via reviewed_by CAS while status stays pending_review until activation.
 */
async function approveFeedAdRequestWithoutPoolInvalidate(
  sb: SupabaseClient,
  input: { requestId: string; adminUserId: string }
): Promise<ApproveFeedAdRequestResult> {
  const requestId = input.requestId.trim();
  if (!requestId) return { ok: false, error: "missing_id", httpStatus: 400 };

  const { data: reqRow, error: fetchErr } = await sb
    .from("feed_ad_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (fetchErr || !reqRow) {
    return { ok: false, error: "not_found", httpStatus: 404 };
  }

  const row = reqRow as RequestRow;
  if (String(row.status) !== "pending_review") {
    return { ok: false, error: "not_pending", httpStatus: 409 };
  }

  const { data: creatives, error: crErr } = await sb
    .from("feed_ad_request_creatives")
    .select("*")
    .eq("request_id", requestId)
    .order("sort_order", { ascending: true });
  if (crErr) {
    return { ok: false, error: crErr.message, httpStatus: 500 };
  }
  const slides = (creatives ?? []).filter(
    (c) => String((c as { image_url?: string }).image_url ?? "").trim().length > 0
  );
  if (slides.length < 1) {
    return { ok: false, error: "creatives_missing", httpStatus: 400 };
  }

  // 라운지 배너 = 그림 2종 모두 필수 (2026-11-30 설계) — 없으면 승인 전 어드민이 소재 교체로 채운다
  const communityRequest = String(row.domain ?? "") === "community";
  const pairError = feedAdCommunitySlidesPairError(
    String(row.domain ?? ""),
    slides.map((c) => ({
      imageUrl: String((c as { image_url?: string }).image_url ?? ""),
      imageUrlWide: String((c as { image_url_wide?: string | null }).image_url_wide ?? ""),
    }))
  );
  if (pairError) return { ok: false, error: pairError, httpStatus: 400 };

  // Delivery authority: reject before claim/CAPTURE — no false success, no unpaid active.
  for (const c of slides) {
    const urls = [
      String((c as { image_url?: string }).image_url ?? ""),
      // v4 §4: 넓은 화면용 그림은 선택 — 있을 때만 주소 검사
      ...(communityRequest && String((c as { image_url_wide?: string | null }).image_url_wide ?? "").trim()
        ? [String((c as { image_url_wide?: string | null }).image_url_wide ?? "")]
        : []),
    ];
    const badUrl = urls.find((u) => !isProductionReachableFeedAdCreativeUrl(u));
    if (badUrl !== undefined) {
      return {
        ok: false,
        error: feedAdCreativeUrlRejectReason(badUrl) ?? "creative_url_invalid",
        httpStatus: 400,
      };
    }
  }

  // DS-3 · C-1: 목적지 없음(또는 깨진 목적지) 신청은 승인하지 않는다 — 누르면 반응 없는 배너 금지
  // DS-3 예외 (Owner 2026-12-01): 라운지 신청의 「연결 없음 (그림만)」은 승인한다(글 확인 없음)
  const imageOnly =
    String(row.destination_type ?? "") === "none" && feedAdDomainAllowsNoDestination(String(row.domain ?? ""));
  if (
    !imageOnly &&
    !feedAdDestinationRef({
      destinationType: row.destination_type,
      destinationId: row.destination_id,
      destinationUrl: row.destination_url,
    })
  ) {
    return { ok: false, error: "destination_required", httpStatus: 400 };
  }

  /**
   * FB-05 (광고 감사 · 2026-11-27): 승인 시점에도 연결한 글이 **신청자 본인의 공개 글**인지 다시 확인 —
   * 신청 뒤 글을 숨기거나 지우면 돈 받고 누르면 안 열리는 배너가 된다. 신청 POST 와 같은 함수(보류 포인트는 그대로).
   */
  if (!imageOnly) {
    const destCheck = await checkMemberFeedAdDestination(sb, String(row.user_id ?? ""), {
      destinationType: String(row.destination_type ?? ""),
      destinationId: String(row.destination_id ?? ""),
    });
    if (!destCheck.ok) {
      return {
        ok: false,
        error: destCheck.error,
        httpStatus: destCheck.error === "destination_check_failed" ? 503 : 409,
      };
    }
  }

  const now = new Date();
  const durationDays = Math.max(1, Number(row.duration_days ?? 7));
  const end = new Date(now.getTime() + durationDays * 86_400_000);
  const userId = String(row.user_id ?? "");
  const pointCost = Number(row.point_cost ?? 0);

  // 재감사 S-1 (F-3): 승인하면 풀을 점유하므로 수용량(위치별 3)을 먼저 검사한다 — 가득 차면 승인하지 않음(보류 포인트 그대로)
  const capacity = await assertFeedAdPoolCapacityAvailable(sb, String(row.placement ?? ""), {
    targetCategoryId: row.target_category_id,
    targetTopicSlug: row.target_topic_slug ? normalizeFeedAdTopicSlug(String(row.target_topic_slug)) : null,
  });
  if (!capacity.ok) {
    return {
      ok: false,
      error: capacity.error,
      httpStatus: capacity.httpStatus,
      ...(capacity.error === "capacity_full"
        ? { holdKept: true }
        : {}),
    };
  }

  // Claim (F6): only one admin may proceed; status remains pending until activation.
  const { data: claimed, error: claimErr } = await sb
    .from("feed_ad_requests")
    .update({
      reviewed_by: input.adminUserId,
      reviewed_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", requestId)
    .eq("status", "pending_review")
    .is("reviewed_by", null)
    .select("id")
    .maybeSingle();

  if (claimErr) {
    return { ok: false, error: claimErr.message, httpStatus: 500 };
  }
  if (!claimed?.id) {
    return { ok: false, error: "not_pending", httpStatus: 409 };
  }

  let campaignId: string | null = null;
  // 재감사 S-1 (F-1): 캠페인 이름 = 고객 화면 광고주 이름 → 신청 회원 닉네임 (내부 상품 코드 금지)
  const { data: requester } = await sb.from("profiles").select("nickname").eq("id", userId).maybeSingle();
  const campaignName = memberFeedAdCampaignName((requester as { nickname?: string | null } | null)?.nickname);

  try {
    // F1: prepare campaign in non-eligible draft (not ACTIVE).
    const { data: campaign, error: campErr } = await sb
      .from("feed_ad_campaigns")
      .insert({
        name: campaignName,
        domain: String(row.domain),
        placement: String(row.placement),
        target_category_id: row.target_category_id,
        target_topic_slug: row.target_topic_slug
          ? normalizeFeedAdTopicSlug(String(row.target_topic_slug))
          : null,
        status: "draft",
        priority: 50,
        start_at: now.toISOString(),
        end_at: end.toISOString(),
        destination_type: String(row.destination_type ?? "internal_page"),
        destination_id: String(row.destination_id ?? ""),
        destination_url: String(row.destination_url ?? ""),
        source: "MEMBER_REQUESTED",
        request_id: requestId,
        created_by: input.adminUserId,
      })
      .select("id")
      .maybeSingle();

    if (campErr || !campaign?.id) {
      await unclaimReview(sb, requestId, input.adminUserId);
      return {
        ok: false,
        error: campErr?.message ?? "campaign_create_failed",
        httpStatus: 500,
      };
    }
    campaignId = String(campaign.id);

    // F2: creatives must persist before CAPTURE.
    const { error: slideErr } = await sb.from("feed_ad_creatives").insert(
      slides.map((c, i) => {
        const cr = c as Record<string, unknown>;
        return {
          campaign_id: campaignId,
          sort_order: i + 1,
          image_url: String(cr.image_url ?? ""),
          ...(communityRequest ? { image_url_wide: String(cr.image_url_wide ?? "") || null } : {}),
          // 광고 설계 v4 §4: 넓은 칸 안전 띠 위치 — 신청 행에 칸이 있을 때만(마이그레이션 전엔 없음 → 가운데)
          ...(communityRequest && cr.image_wide_anchor != null
            ? { image_wide_anchor: normalizeFeedAdWideAnchor(cr.image_wide_anchor) }
            : {}),
          alt_text: String(cr.alt_text ?? ""),
          headline: String(cr.headline ?? ""),
          is_active: true,
        };
      })
    );

    if (slideErr) {
      await deleteCampaignCascade(sb, campaignId);
      await unclaimReview(sb, requestId, input.adminUserId);
      return { ok: false, error: slideErr.message, httpStatus: 500 };
    }

    // F3: CAPTURE only after draft campaign+creatives exist (still not eligible).
    const captured = await captureHeldPointsForFeedAdRequest(sb, {
      requestId,
      userId,
      pointCost,
    });
    if (!captured.ok) {
      await deleteCampaignCascade(sb, campaignId);
      await unclaimReview(sb, requestId, input.adminUserId);
      return { ok: false, error: captured.error, httpStatus: 500 };
    }

    // F5 activation: only now may ad become eligible + request active.
    const { data: activated, error: actErr } = await sb
      .from("feed_ad_campaigns")
      .update({
        status: "active",
        updated_at: now.toISOString(),
      })
      .eq("id", campaignId)
      .eq("status", "draft")
      .select("id")
      .maybeSingle();

    if (isFeedAdPoolCapacityDbError(actErr)) {
      // FB-P09: 같은 순간 다른 승인이 마지막 자리를 가져가 DB 트리거가 막았다 → 진 쪽은 포인트를 돌려주지 않고
      // 보류로 되돌린 뒤 「검토 중」으로 남긴다(다시 승인 가능 · 반려하면 그때 환급). 원장 이동 0.
      const uncaptured = await uncaptureFeedAdPointHold(sb, { requestId });
      await deleteCampaignCascade(sb, campaignId);
      if (!uncaptured.ok) {
        // 보류로 되돌리지 못하면 「확정 + 광고 없음」이 남지 않게 기존 보상(환급)으로 닫는다
        await compensateFeedAdPointHold(sb, { requestId });
        await closeRequestAfterCompensation(sb, requestId, userId, String(row.domain ?? "") || null);
        return { ok: false, error: "capacity_full", httpStatus: 409, holdKept: false };
      }
      await unclaimReview(sb, requestId, input.adminUserId);
      return {
        ok: false,
        error: "capacity_full",
        httpStatus: 409,
        holdKept: true,
      };
    }
    if (actErr || !activated?.id) {
      // F4: CAPTURED but not ACTIVE — compensate credit + remove draft ad.
      await compensateFeedAdPointHold(sb, { requestId });
      await deleteCampaignCascade(sb, campaignId);
      await closeRequestAfterCompensation(sb, requestId, userId, String(row.domain ?? "") || null);
      return {
        ok: false,
        error: actErr?.message ?? "campaign_activate_failed",
        httpStatus: 500,
      };
    }

    const { data: reqActive, error: updReq } = await sb
      .from("feed_ad_requests")
      .update({
        status: "active",
        campaign_id: campaignId,
        start_at: now.toISOString(),
        end_at: end.toISOString(),
        reviewed_by: input.adminUserId,
        reviewed_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("id", requestId)
      .eq("status", "pending_review")
      .select("id")
      .maybeSingle();

    if (updReq || !reqActive?.id) {
      // F4: campaign already active — must not leave ACTIVE + unresolved billing.
      // Pause eligibility: set campaign ended, compensate points, unclaim impossible (status may stick).
      await sb
        .from("feed_ad_campaigns")
        .update({ status: "ended", updated_at: new Date().toISOString() })
        .eq("id", campaignId);
      await compensateFeedAdPointHold(sb, { requestId });
      // B-DB: 보상 환급 뒤 「검토 중」으로 되돌리지 않는다(보류 없는 검토 중 방지) — 반려(system_failure)로 닫는다
      await closeRequestAfterCompensation(sb, requestId, userId, String(row.domain ?? "") || null);
      return {
        ok: false,
        error: updReq?.message ?? "request_activate_failed",
        httpStatus: 500,
      };
    }

    /** FB-09: 승인 알림 */
    await notifyFeedAdMember(sb, { userId, requestId, kind: "approved", domain: String(row.domain ?? "") || null });
    return { ok: true, status: "active", campaignId };
  } catch (e) {
    if (campaignId) {
      await deleteCampaignCascade(sb, campaignId).catch(() => undefined);
    }
    await compensateFeedAdPointHold(sb, { requestId }).catch(() => undefined);
    await releaseHeldPointsForFeedAdRequest(sb, { requestId }).catch(() => undefined);
    await closeRequestAfterCompensation(sb, requestId, userId, String(row.domain ?? "") || null).catch(() => undefined);
    return {
      ok: false,
      error: e instanceof Error ? e.message : "approve_failed",
      httpStatus: 500,
    };
  }
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function approveFeedAdRequest(
  ...args: Parameters<typeof approveFeedAdRequestWithoutPoolInvalidate>
): ReturnType<typeof approveFeedAdRequestWithoutPoolInvalidate> {
  try {
    return await approveFeedAdRequestWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

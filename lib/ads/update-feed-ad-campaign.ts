/**
 * 피드 배너 수정 (감사 AD-10 · Owner J-8) — 기존 `feed_ad_campaigns` · `feed_ad_creatives` 원장을 그대로 고친다.
 * - 관리자 직접 등록(`ADMIN_DIRECT`): 이름 · 우선순위 · 기간 · 목적지 · 소재.
 * - 회원 신청(`MEMBER_REQUESTED`, 유료): 소재만. 기간은 보상 연장 경로(`adminCompensateExtendFeedAdCampaign`)로만 바꾼다.
 * - 종료(`ended`)된 캠페인은 고치지 않는다 (게시 이력 보존). `active` 라도 종료 시각이 지났으면 종료로 본다 (N-01).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeFeedAdDestination } from "@/lib/ads/feed-ad-destination";
import type { FeedAdCampaignView, FeedAdDestinationType } from "@/lib/ads/feed-ad-placement";
import { feedAdCampaignEndedByWindow } from "@/lib/ads/feed-ad-pool-capacity";
import { normalizeFeedAdCampaignNameInput } from "@/lib/ads/feed-ad-advertiser-name";
import { withFeedAdStoreSlug } from "@/lib/ads/feed-ad-store-destination";
import { feedAdPoolCapacityErrorResult } from "@/lib/ads/feed-ad-error-copy";
import {
  feedAdCommunitySlidesPairError,
  isFeedAdWideAnchorColumnMissingError,
  normalizeFeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";
import { feedAdCampaignPeriodError } from "@/lib/ads/feed-ad-period";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/** 띠 위치 → 저장 칸 값 (가운데 = null · D 계약 「null·없음 = 가운데」) */
export function feedAdWideAnchorColumnValue(raw: unknown): "top" | "bottom" | null {
  const a = normalizeFeedAdWideAnchor(raw);
  return a === "center" ? null : a;
}

export type FeedAdCampaignPatchInput = {
  name?: string;
  priority?: number;
  startAt?: string | null;
  endAt?: string | null;
  destinationType?: FeedAdDestinationType | "none";
  destinationId?: string;
  destinationUrl?: string;
  slides?: Array<{
    sortOrder: number;
    imageUrl?: string;
    imageUrlWide?: string;
    /** 넓은 화면 안전 띠 위치 (v4 §4) — 정보공유만 · 가운데 = null */
    wideAnchor?: string;
    altText?: string;
    headline?: string;
  }>;
};

export type FeedAdCampaignPatchPlan =
  | { ok: false; error: string; status: number }
  | {
      ok: true;
      campaign: Record<string, unknown>;
      slides: Array<{
        sort_order: number;
        image_url: string;
        image_url_wide?: string | null;
        image_wide_anchor?: string | null;
        alt_text: string;
        headline: string;
        is_active: boolean;
      }>;
    };

const CAMPAIGN_FIELDS = ["name", "priority", "startAt", "endAt", "destinationType", "destinationId", "destinationUrl"] as const;

/** 수정 가능 범위·값 검증 (DB 없이) — 테스트 대상 */
export function planFeedAdCampaignPatch(
  before: Pick<FeedAdCampaignView, "status" | "source"> & {
    endAt?: string | null;
    startAt?: string | null;
    /** 라운지(community)면 소재 2종 필수 */
    domain?: string;
  },
  input: FeedAdCampaignPatchInput,
  nowMs: number = Date.now()
): FeedAdCampaignPatchPlan {
  if (before.status === "ended") return { ok: false, error: "campaign_ended", status: 409 };
  // N-01/E-11 — `active` 인데 종료 시각이 이미 지난 캠페인은 종료로 본다 (화면 「종료」와 같은 규칙 · DB 상태는 고치지 않음).
  if (before.status === "active" && feedAdCampaignEndedByWindow(before.endAt, nowMs)) {
    return { ok: false, error: "campaign_ended", status: 409 };
  }
  const touchesCampaign = CAMPAIGN_FIELDS.some((k) => input[k] !== undefined);
  if (before.source === "MEMBER_REQUESTED" && touchesCampaign) {
    return { ok: false, error: "member_requested_creative_only", status: 400 };
  }

  const campaign: Record<string, unknown> = {};
  if (input.name !== undefined) campaign.name = normalizeFeedAdCampaignNameInput(input.name);
  if (input.priority !== undefined) {
    if (!Number.isFinite(input.priority)) return { ok: false, error: "invalid_priority", status: 400 };
    campaign.priority = Math.trunc(input.priority);
  }
  if (input.startAt !== undefined) campaign.start_at = input.startAt || null;
  if (input.endAt !== undefined) campaign.end_at = input.endAt || null;
  // 정보공유(라운지)만: 등록과 같은 기간 검사 함수 (`feed-ad-period.ts`) — 한쪽만 바꿔도 기존 값과 맞춰 본다.
  // 마켓은 PR #742 전 동작 그대로(바꾸는 두 값이 모두 있을 때 종료 ≤ 시작만 막음) — 광고 어드민 통합 설계 §6 · 2026-12-01.
  if (before.domain !== "community") {
    const startMs = typeof campaign.start_at === "string" ? Date.parse(campaign.start_at) : NaN;
    const endMs = typeof campaign.end_at === "string" ? Date.parse(campaign.end_at) : NaN;
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
      return { ok: false, error: "invalid_period", status: 400 };
    }
  } else if (input.startAt !== undefined || input.endAt !== undefined) {
    const periodError = feedAdCampaignPeriodError({
      startAt: input.startAt !== undefined ? input.startAt || null : (before.startAt ?? null),
      endAt: input.endAt !== undefined ? input.endAt || null : (before.endAt ?? null),
      // 이미 종료 일시가 있는 진행·예정 광고만 — 종료를 지워 무기한으로 만들지 못하게 (예전 종료 없는 광고 수정은 막지 않음)
      requireEnd: (before.status === "active" || before.status === "scheduled") && Boolean(before.endAt),
    });
    if (periodError) return { ok: false, error: periodError, status: 400 };
  }
  if (input.destinationType !== undefined || input.destinationId !== undefined || input.destinationUrl !== undefined) {
    const destEmpty =
      !String(input.destinationId ?? "").trim() &&
      !String(input.destinationUrl ?? "").trim() &&
      (!input.destinationType || input.destinationType === "internal_page" || input.destinationType === "none");
    // DS-3 예외 (Owner 2026-12-01): 라운지만 「연결 없음 (그림만)」 — 명시한 "none" 만 (빈 칸은 그대로 연결 필수)
    const dest = normalizeFeedAdDestination(
      {
        destinationType: input.destinationType === "none" ? "none" : destEmpty ? "" : (input.destinationType ?? "internal_page"),
        destinationId: input.destinationId,
        destinationUrl: input.destinationUrl,
      },
      { domain: String(before.domain ?? "") }
    );
    if (!dest.ok) return { ok: false, error: dest.error, status: 400 };
    campaign.destination_type = dest.value.destinationType;
    campaign.destination_id = dest.value.destinationId;
    campaign.destination_url = dest.value.destinationUrl;
  }

  const rawSlides = (input.slides ?? []).filter((s) => Number.isFinite(s.sortOrder) && s.sortOrder >= 1 && s.sortOrder <= 3);
  // 라운지 배너 = 그림 2종 모두 필수 (2026-11-30 설계)
  const pairError = feedAdCommunitySlidesPairError(String(before.domain ?? ""), rawSlides);
  if (pairError) return { ok: false, error: pairError, status: 400 };
  const community = before.domain === "community";
  const slides = rawSlides.map((s) => ({
    sort_order: Math.trunc(s.sortOrder),
    image_url: (s.imageUrl ?? "").trim(),
    ...(community
      ? { image_url_wide: (s.imageUrlWide ?? "").trim() || null, image_wide_anchor: feedAdWideAnchorColumnValue(s.wideAnchor) }
      : {}),
    alt_text: (s.altText ?? "").trim(),
    // 정보공유 배너는 제목을 그리지 않는다(v4 §4 · 광고 감사 2026-12-01) — 저장도 비움
    headline: community ? "" : (s.headline ?? "").trim(),
    is_active: Boolean((s.imageUrl ?? "").trim()),
  }));
  return { ok: true, campaign, slides };
}

/** 계획 적용 — 캠페인은 상태가 그대로일 때만(동시 종료 방지), 소재는 sort_order 단위로 갱신·추가 (행 삭제 없음) */
async function applyFeedAdCampaignPatchWithoutPoolInvalidate(
  sb: SupabaseClient,
  campaignId: string,
  beforeStatus: string,
  plan: Extract<FeedAdCampaignPatchPlan, { ok: true }>
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const nowIso = new Date().toISOString();
  // DS-2: 매장 목적지는 slug 로 저장 (uuid → slug · 없는 매장 거부)
  const storeDest = await withFeedAdStoreSlug(sb, plan.campaign);
  if (!storeDest.ok) return { ok: false, error: storeDest.error, status: 400 };
  const { data: updated, error } = await sb
    .from("feed_ad_campaigns")
    .update({ ...storeDest.row, updated_at: nowIso })
    .eq("id", campaignId)
    .eq("status", beforeStatus)
    .select("id");
  // FB-A10: 기간을 바꿔 다시 점유하게 되면 DB 트리거가 자리 없음으로 막는다 → 409 + 한국어
  const capacity = feedAdPoolCapacityErrorResult(error);
  if (capacity) return { ok: false, error: capacity.error, status: capacity.httpStatus };
  if (error) return { ok: false, error: dbErrorCode("save_failed", "[update-feed-ad-campaign]", error), status: 500 };
  if ((updated ?? []).length === 0) return { ok: false, error: "status_changed", status: 409 };

  if (plan.slides.length === 0) return { ok: true };
  const { data: existing, error: exErr } = await sb
    .from("feed_ad_creatives")
    .select("id, sort_order")
    .eq("campaign_id", campaignId);
  if (exErr) return { ok: false, error: dbErrorCode("load_failed", "[update-feed-ad-campaign]", exErr), status: 500 };
  const bySort = new Map((existing ?? []).map((r) => [Number((r as { sort_order?: number }).sort_order), String((r as { id?: string }).id)]));
  // 띠 위치 칸이 아직 없는 DB(마이그레이션 전)면 그 칸만 빼고 한 번 더 (D · `isFeedAdWideAnchorColumnMissingError`)
  const withoutAnchor = <T extends Record<string, unknown>>(row: T) => {
    const { image_wide_anchor: _drop, ...rest } = row;
    void _drop;
    return rest;
  };
  for (const s of plan.slides) {
    const id = bySort.get(s.sort_order);
    if (id) {
      let { error: uErr } = await sb.from("feed_ad_creatives").update({ ...s, updated_at: nowIso }).eq("id", id);
      if (isFeedAdWideAnchorColumnMissingError(uErr)) {
        ({ error: uErr } = await sb.from("feed_ad_creatives").update({ ...withoutAnchor(s), updated_at: nowIso }).eq("id", id));
      }
      if (uErr) return { ok: false, error: dbErrorCode("save_failed", "[update-feed-ad-campaign]", uErr), status: 500 };
    } else if (s.image_url) {
      let { error: iErr } = await sb.from("feed_ad_creatives").insert({ ...s, campaign_id: campaignId });
      if (isFeedAdWideAnchorColumnMissingError(iErr)) {
        ({ error: iErr } = await sb.from("feed_ad_creatives").insert({ ...withoutAnchor(s), campaign_id: campaignId }));
      }
      if (iErr) return { ok: false, error: dbErrorCode("save_failed", "[update-feed-ad-campaign]", iErr), status: 500 };
    }
  }
  return { ok: true };
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function applyFeedAdCampaignPatch(
  ...args: Parameters<typeof applyFeedAdCampaignPatchWithoutPoolInvalidate>
): ReturnType<typeof applyFeedAdCampaignPatchWithoutPoolInvalidate> {
  try {
    return await applyFeedAdCampaignPatchWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

/**
 * Admin Feed Banner period extension — COMPENSATION only (no Point spend).
 * Paid renew remains Member `renewFeedAdCampaign` FULL_CHAIN.
 *
 * 광고 설계 v4 G3 (독립 감사 결함): 예전에는 한 번 누를 때만 상품 「연장 최대 일수」를 넘지 않게 봐서 여러 번 누르면 끝없이 늘었다.
 * 이제 상위노출과 같이 누적 상한 — 처음 종료일(시작 + 상품 일수 + 회원 유료 갱신 일수 + 일시중지 시간) + 연장 최대 일수
 * (`readFeedAdFreeExtendCap` · extend-limits.ts). 넘으면 409 `extend_cap_exceeded`(남은 날 `leftDays`).
 * 저장은 읽은 종료일일 때만 바꾼다(그 사이 다른 연장·갱신이 먼저면 409 `stale_state` — 상한을 다시 계산하게).
 * 상품이 없는 운영 배너는 무료 연장이 아니라 수정에서 기간을 고친다(409 `operator_use_edit`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { feedAdPoolCapacityErrorResult } from "@/lib/ads/feed-ad-error-copy";
import { readFeedAdFreeExtendCap } from "@/lib/admin/ads-console/extend-limits";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

export type AdminExtendFeedAdResult =
  | {
      ok: true;
      previousEndAt: string;
      newEndAt: string;
      daysAdded: number;
      extensionKind: "ADMIN_FREE_COMPENSATION";
      /** 이번 연장 뒤 더 연장할 수 있는 날 */
      leftDays: number;
      capEndAt: string;
    }
  | { ok: false; error: string; httpStatus: number; leftDays?: number; maxDays?: number };

const DAY_MS = 86_400_000;

async function adminCompensateExtendFeedAdCampaignWithoutPoolInvalidate(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    campaignId?: string | null;
    requestId?: string | null;
    requestedDays: number;
    reason: string;
  }
): Promise<AdminExtendFeedAdResult> {
  const adminUserId = input.adminUserId.trim();
  const reason = input.reason.trim();
  if (!adminUserId) return { ok: false, error: "missing_admin", httpStatus: 400 };
  if (!reason) return { ok: false, error: "reason_required", httpStatus: 400 };
  if (!Number.isInteger(input.requestedDays) || input.requestedDays < 1) {
    return { ok: false, error: "days_out_of_range", httpStatus: 400 };
  }

  let campaignId = (input.campaignId ?? "").trim();
  const requestId = (input.requestId ?? "").trim() || null;
  if (!campaignId && requestId) {
    const { data: req } = await sb
      .from("feed_ad_requests")
      .select("id, campaign_id")
      .eq("id", requestId)
      .maybeSingle();
    campaignId = String((req as { campaign_id?: string | null } | null)?.campaign_id ?? "").trim();
  }
  if (!campaignId) return { ok: false, error: "missing_campaign", httpStatus: 400 };

  const { data: camp, error } = await sb
    .from("feed_ad_campaigns")
    .select("id, status, end_at, request_id")
    .eq("id", campaignId)
    .maybeSingle();
  if (error || !camp?.id) return { ok: false, error: "not_found", httpStatus: 404 };

  const st = String((camp as { status?: string }).status ?? "").toLowerCase();
  if (st !== "active" && st !== "scheduled" && st !== "paused") {
    return { ok: false, error: "not_extendable", httpStatus: 409 };
  }
  if (!(camp as { request_id?: string | null }).request_id) {
    return { ok: false, error: "operator_use_edit", httpStatus: 409 };
  }

  const nowMs = Date.now();
  let cap: Awaited<ReturnType<typeof readFeedAdFreeExtendCap>>;
  try {
    cap = await readFeedAdFreeExtendCap(sb, campaignId, nowMs);
  } catch {
    return { ok: false, error: "product_read_failed", httpStatus: 500 };
  }
  if (!cap) return { ok: false, error: "invalid_end", httpStatus: 409 };
  if (input.requestedDays > cap.leftDays) {
    return { ok: false, error: "extend_cap_exceeded", httpStatus: 409, leftDays: cap.leftDays, maxDays: cap.maxDays };
  }

  const previousEndAt = cap.endAt;
  const prevMs = Date.parse(previousEndAt);
  if (!Number.isFinite(prevMs)) return { ok: false, error: "invalid_end", httpStatus: 409 };
  const base = Math.max(prevMs, nowMs);
  const newEnd = new Date(base);
  newEnd.setUTCDate(newEnd.getUTCDate() + input.requestedDays);
  const newEndAt = newEnd.toISOString();
  const now = new Date(nowMs).toISOString();

  const { data: updated, error: updErr } = await sb
    .from("feed_ad_campaigns")
    .update({
      end_at: newEndAt,
      updated_at: now,
      // FB-A06: 사유는 캠페인 칸에 덮어쓰지 않는다 — 조치마다 감사 1행(ads-admin-action-audit)에 남긴다.
    })
    .eq("id", campaignId)
    .eq("end_at", previousEndAt)
    .in("status", ["active", "scheduled", "paused"])
    .select("id");
  // FB-A10: 연장으로 다시 점유하게 되면(기간 지난 배너 등) DB 트리거가 자리 없음으로 막는다 → 409 + 한국어
  const capacity = feedAdPoolCapacityErrorResult(updErr);
  if (capacity) return { ok: false, ...capacity };
  if (updErr) return { ok: false, error: updErr.message, httpStatus: 500 };
  // 읽은 뒤 종료일·상태가 바뀜(다른 연장·회원 갱신·종료가 먼저) → 덮어쓰지 않고 멈춘다
  if (!updated?.length) return { ok: false, error: "stale_state", httpStatus: 409 };

  const linkedRequest = requestId || cap.requestId;
  if (linkedRequest) {
    await sb
      .from("feed_ad_requests")
      .update({
        end_at: newEndAt,
        updated_at: now,
      })
      .eq("id", linkedRequest);
  }

  return {
    ok: true,
    previousEndAt,
    newEndAt,
    daysAdded: input.requestedDays,
    extensionKind: "ADMIN_FREE_COMPENSATION",
    leftDays: Math.max(0, Math.floor((Date.parse(cap.capEndAt) - Date.parse(newEndAt)) / DAY_MS)),
    capEndAt: cap.capEndAt,
  };
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function adminCompensateExtendFeedAdCampaign(
  ...args: Parameters<typeof adminCompensateExtendFeedAdCampaignWithoutPoolInvalidate>
): ReturnType<typeof adminCompensateExtendFeedAdCampaignWithoutPoolInvalidate> {
  try {
    return await adminCompensateExtendFeedAdCampaignWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

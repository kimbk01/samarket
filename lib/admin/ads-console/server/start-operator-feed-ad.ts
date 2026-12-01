/**
 * 운영 피드 배너 초안 → 「노출 시작」 (설계 §6 「운영 피드 배너 초안 → 노출 시작 버튼 추가」 · impl-spec §3).
 * 운영자 직접 등록(`ADMIN_DIRECT`) 초안만: 시작 시각이 미래면 노출 예약(scheduled), 아니면 노출 중(active).
 * 자리 상한은 DB 트리거가 막는다(자리 없음 → 409 capacity_full) — 새 상한 계산 없음.
 * 돈 없음(운영 광고 무료).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { feedAdCampaignPeriodError } from "@/lib/ads/feed-ad-period";
import { feedAdPoolCapacityErrorResult } from "@/lib/ads/feed-ad-error-copy";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

export type StartOperatorFeedAdResult =
  | { ok: true; status: "active" | "scheduled"; before: Record<string, unknown> }
  | { ok: false; error: string; httpStatus: number };

/** 판정만 (DB 없이 · 시험 대상) */
export function planOperatorFeedAdStart(
  row: { status?: string | null; source?: string | null; start_at?: string | null; end_at?: string | null; deleted_at?: string | null },
  creativeCount: number,
  nowMs: number
): { ok: true; next: "active" | "scheduled" } | { ok: false; error: string; httpStatus: number } {
  if (row.deleted_at) return { ok: false, error: "deleted", httpStatus: 409 };
  if (String(row.source ?? "").toUpperCase() === "MEMBER_REQUESTED") {
    return { ok: false, error: "member_requested_not_startable", httpStatus: 400 };
  }
  if (String(row.status ?? "").toLowerCase() !== "draft") return { ok: false, error: "not_draft", httpStatus: 409 };
  const periodError = feedAdCampaignPeriodError({ startAt: row.start_at ?? null, endAt: row.end_at ?? null, requireEnd: true });
  if (periodError) return { ok: false, error: periodError, httpStatus: 400 };
  const endMs = Date.parse(String(row.end_at ?? ""));
  if (Number.isFinite(endMs) && endMs <= nowMs) return { ok: false, error: "period_already_ended", httpStatus: 400 };
  if (creativeCount < 1) return { ok: false, error: "creative_required", httpStatus: 400 };
  const startMs = Date.parse(String(row.start_at ?? ""));
  return { ok: true, next: Number.isFinite(startMs) && startMs > nowMs ? "scheduled" : "active" };
}

async function startOperatorFeedAdCampaignWithoutPoolInvalidate(sb: SupabaseClient, campaignId: string): Promise<StartOperatorFeedAdResult> {
  const { data: row, error } = await sb
    .from("feed_ad_campaigns")
    .select("id, status, source, start_at, end_at, deleted_at")
    .eq("id", campaignId)
    .maybeSingle();
  if (error) return { ok: false, error: "read_failed", httpStatus: 500 };
  if (!row) return { ok: false, error: "not_found", httpStatus: 404 };
  const { count, error: cErr } = await sb
    .from("feed_ad_creatives")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .neq("image_url", "");
  if (cErr) return { ok: false, error: "read_failed", httpStatus: 500 };
  const plan = planOperatorFeedAdStart(row as Record<string, string | null>, count ?? 0, Date.now());
  if (!plan.ok) return plan;
  const { data: updated, error: uErr } = await sb
    .from("feed_ad_campaigns")
    .update({ status: plan.next, updated_at: new Date().toISOString() })
    .eq("id", campaignId)
    .eq("status", "draft")
    .select("id");
  const capacity = feedAdPoolCapacityErrorResult(uErr);
  if (capacity) return { ok: false, error: capacity.error, httpStatus: capacity.httpStatus };
  if (uErr) {
    console.error("[ads-console] feed start failed", uErr.message);
    return { ok: false, error: "save_failed", httpStatus: 500 };
  }
  if (!updated?.length) return { ok: false, error: "status_changed", httpStatus: 409 };
  return { ok: true, status: plan.next, before: row as Record<string, unknown> };
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function startOperatorFeedAdCampaign(
  ...args: Parameters<typeof startOperatorFeedAdCampaignWithoutPoolInvalidate>
): ReturnType<typeof startOperatorFeedAdCampaignWithoutPoolInvalidate> {
  try {
    return await startOperatorFeedAdCampaignWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

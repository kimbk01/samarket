/**
 * 광고 상세 「무료 연장」·「기간 수정」 입력 상한 — 처리 함수가 검사하는 값과 같은 곳에서 읽는다 (extend-limits.ts).
 * - 상위노출: DB `admin_promotion_extend_cap` (처음 종료일 + 90일 · 남은 일수) — 함수가 아직 없으면 null(서버가 처리 때 검사)
 * - 피드 배너 회원 신청: 누적 상한의 남은 날 — 처음 종료일 + 상품 「연장 최대 일수」 − 지금 종료일
 *   (`readFeedAdFreeExtendCap` · 처리 함수 `adminCompensateExtendFeedAdCampaign` 와 같은 계산 · 상위노출처럼 남은 날을 입력 최대로)
 * - 그 밖: null (DIPICK 은 화면이 연장 정책을 읽는다)
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PROMOTION_FREE_EXTEND_MAX_DAYS, readFeedAdFreeExtendCap } from "@/lib/admin/ads-console/extend-limits";
import type { AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";

export type AdsConsoleExtendLimitInfo = {
  /** 무료 연장 입력 최대 일수 */
  maxDays: number | null;
  /** 기간 수정 최대 종료 시각 (상위노출만) */
  capEndAt: string | null;
};

export async function loadAdsConsoleExtendLimit(
  sb: SupabaseClient,
  row: Pick<AdsConsoleRowWithSource, "kind" | "id" | "linkedRequestId" | "linkedCampaignId">
): Promise<AdsConsoleExtendLimitInfo | null> {
  if (row.kind === "trade_promotion" || row.kind === "community_promotion") {
    const { data, error } = await sb.rpc("admin_promotion_extend_cap", { p_order_id: row.id });
    if (error) {
      console.error("[ads-console] promotion extend cap read failed", error.message);
      return { maxDays: null, capEndAt: null };
    }
    const out = (data ?? {}) as Record<string, unknown>;
    if (out.ok !== true) return { maxDays: null, capEndAt: null };
    const left = Number(out.max_days);
    return {
      maxDays: Number.isFinite(left) ? Math.max(0, Math.min(PROMOTION_FREE_EXTEND_MAX_DAYS, Math.floor(left))) : null,
      capEndAt: typeof out.cap_end_at === "string" ? out.cap_end_at : null,
    };
  }
  if (row.kind === "feed_member") {
    try {
      const campaignId = await feedCampaignIdOf(sb, row);
      // 캠페인 전(승인 대기 신청)은 연장 대상이 아니다 — 판정 표가 버튼을 흐린다
      if (!campaignId) return { maxDays: null, capEndAt: null };
      const cap = await readFeedAdFreeExtendCap(sb, campaignId);
      return { maxDays: cap ? cap.leftDays : null, capEndAt: null };
    } catch (e) {
      console.error("[ads-console] feed extend max read failed", e instanceof Error ? e.message : e);
      return { maxDays: null, capEndAt: null };
    }
  }
  return null;
}

/** 피드 배너 회원 행 → 캠페인 id (원장 연결 칸 · 없으면 신청 행의 campaign_id) */
async function feedCampaignIdOf(
  sb: SupabaseClient,
  row: Pick<AdsConsoleRowWithSource, "id" | "linkedRequestId" | "linkedCampaignId">
): Promise<string | null> {
  if (row.linkedCampaignId) return row.linkedCampaignId;
  const requestId = row.linkedRequestId || row.id;
  const { data, error } = await sb.from("feed_ad_requests").select("campaign_id").eq("id", requestId).maybeSingle();
  if (error) throw new Error(error.message || "feed_ad_request_load_failed");
  const campaignId = String((data as { campaign_id?: string | null } | null)?.campaign_id ?? "").trim();
  return campaignId || null;
}

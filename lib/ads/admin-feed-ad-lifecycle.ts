/**
 * D-5 · D-6 · FB-M11 (Owner 「설계안대로 구현」 2026-11-04): 관리자 피드 배너 정지·재개·종료 — DB 함수 호출만.
 *
 * DB 약속(마이그레이션 담당 M · 운영 적용은 별도 승인):
 * - `admin_feed_ad_pause(p_campaign_id, p_admin_id, p_public_reason, p_internal_reason)` → {ok, status:'paused'} | {ok:false, error:'not_active'|'not_found'}
 * - `admin_feed_ad_resume(…)` → {ok, status:'active', end_at, extended_seconds} — 멈춘 시간만큼 연장(회원 유료만)
 * - `admin_feed_ad_end(p_campaign_id, p_admin_id, p_fault, p_public_reason, p_internal_reason, p_preview)` →
 *   {ok, preview, refund_points, paid_points, remaining_seconds} | {ok:false, error:'fault_required'|'already_ended'|'not_found'}
 *   운영 귀책 + 회원 유료 = floor(실제 차감 합 × 남은 초 / 전체 초) 환급 · 원장 id `feed-ad-end-refund:<campaignId>` 고정
 *
 * 결과(jsonb)는 그대로 돌려준다. 오류는 코드만 — 화면이 표시 언어 문구로 바꾼다(`adminOperatorErrorMessage`).
 * 공개 사유(회원에게 보임 · 120자) ≠ 내부 메모(어드민만). 회원 응답에는 공개 사유만 나간다.
 * 어드민 화면·라우트 연결은 담당 A.
 *
 * D-14 (광고 3차 재감사 · 2026-11-07): 세 함수 모두 마지막 인자 `p_screen`(조치한 화면)을 넘긴다.
 * 감사는 DB 함수가 같은 트랜잭션에서 1행만 쓴다 (대상 = 신청 있으면 feed_ad_request/신청 id, 없으면 feed_ad_campaign/캠페인 id ·
 * after_json.screen). 호출하는 TS 는 정지·재개·종료 감사를 따로 쓰지 않는다.
 */
import { loadFeedAdRequestOwner, notifyFeedAdMember } from "@/lib/ads/feed-ad-notices";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";

export const FEED_AD_PUBLIC_REASON_MAX = 120;
export type FeedAdEndFault = "operator" | "member" | "none";

export type AdminFeedAdLifecycleResult = { ok: boolean; error?: string } & Record<string, unknown>;

type ReasonInput = {
  campaignId: string;
  adminUserId: string;
  publicReason?: string | null;
  internalReason?: string | null;
  /** D-14: 조치한 화면 (감사 after_json.screen) */
  screen?: string | null;
};

function screenArg(input: ReasonInput): string | null {
  const s = String(input.screen ?? "").trim();
  return s ? s.slice(0, 64) : null;
}

function cleanReasons(input: ReasonInput):
  | { ok: true; publicReason: string | null; internalReason: string | null }
  | { ok: false; error: string } {
  const publicReason = String(input.publicReason ?? "").trim();
  const internalReason = String(input.internalReason ?? "").trim();
  if (publicReason.length > FEED_AD_PUBLIC_REASON_MAX) return { ok: false, error: "public_reason_too_long" };
  return {
    ok: true,
    publicReason: publicReason || null,
    internalReason: internalReason ? internalReason.slice(0, 500) : null,
  };
}

function fail(error: string): AdminFeedAdLifecycleResult {
  return { ok: false, error };
}

async function callRpc(sb: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<AdminFeedAdLifecycleResult> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) return fail("rpc_failed");
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok === false) {
    const code = String(out.error ?? "failed");
    return { ...out, ok: false, error: code };
  }
  return { ...out, ok: true };
}

async function adminPauseFeedAdWithoutPoolInvalidate(sb: SupabaseClient, input: ReasonInput): Promise<AdminFeedAdLifecycleResult> {
  if (!input.campaignId?.trim() || !input.adminUserId?.trim()) return fail("not_found");
  const r = cleanReasons(input);
  if (!r.ok) return fail(r.error);
  return callRpc(sb, "admin_feed_ad_pause", {
    p_campaign_id: input.campaignId.trim(),
    p_admin_id: input.adminUserId.trim(),
    p_public_reason: r.publicReason,
    p_internal_reason: r.internalReason,
    p_screen: screenArg(input),
  });
}

async function adminResumeFeedAdWithoutPoolInvalidate(sb: SupabaseClient, input: ReasonInput): Promise<AdminFeedAdLifecycleResult> {
  if (!input.campaignId?.trim() || !input.adminUserId?.trim()) return fail("not_found");
  const r = cleanReasons(input);
  if (!r.ok) return fail(r.error);
  return callRpc(sb, "admin_feed_ad_resume", {
    p_campaign_id: input.campaignId.trim(),
    p_admin_id: input.adminUserId.trim(),
    p_public_reason: r.publicReason,
    p_internal_reason: r.internalReason,
    p_screen: screenArg(input),
  });
}

async function adminEndFeedAdWithoutPoolInvalidate(
  sb: SupabaseClient,
  input: ReasonInput & { fault: FeedAdEndFault | string | null | undefined; preview?: boolean }
): Promise<AdminFeedAdLifecycleResult> {
  if (!input.campaignId?.trim() || !input.adminUserId?.trim()) return fail("not_found");
  const fault = String(input.fault ?? "").trim();
  if (fault !== "operator" && fault !== "member" && fault !== "none") return fail("fault_required");
  const r = cleanReasons(input);
  if (!r.ok) return fail(r.error);
  const result = await callRpc(sb, "admin_feed_ad_end", {
    p_campaign_id: input.campaignId.trim(),
    p_admin_id: input.adminUserId.trim(),
    p_fault: fault,
    p_public_reason: r.publicReason,
    p_internal_reason: r.internalReason,
    p_preview: input.preview === true,
    p_screen: screenArg(input),
  });
  /** FB-09 (B-DB): 운영 종료 알림(회원 신청 배너만 · 미리보기 제외) — 회원에게 보이는 사유(public)만 */
  if (result.ok && input.preview !== true) {
    const { data: camp } = await sb
      .from("feed_ad_campaigns")
      .select("request_id")
      .eq("id", input.campaignId.trim())
      .maybeSingle();
    const requestId = String((camp as { request_id?: unknown } | null)?.request_id ?? "");
    const owner = requestId ? await loadFeedAdRequestOwner(sb, requestId) : null;
    if (owner) {
      await notifyFeedAdMember(sb, {
        userId: owner.userId,
        requestId,
        kind: "admin_ended",
        domain: owner.domain,
        reason: r.publicReason ?? null,
      });
    }
  }
  return result;
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function adminPauseFeedAd(
  ...args: Parameters<typeof adminPauseFeedAdWithoutPoolInvalidate>
): ReturnType<typeof adminPauseFeedAdWithoutPoolInvalidate> {
  try {
    return await adminPauseFeedAdWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function adminResumeFeedAd(
  ...args: Parameters<typeof adminResumeFeedAdWithoutPoolInvalidate>
): ReturnType<typeof adminResumeFeedAdWithoutPoolInvalidate> {
  try {
    return await adminResumeFeedAdWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

/** 광고 감사 2026-12-01: 피드 배너가 바뀌었을 수 있으니 공개 풀 공유 캐시를 만료한다(실패해도 만료 — 다시 읽을 뿐) */
export async function adminEndFeedAd(
  ...args: Parameters<typeof adminEndFeedAdWithoutPoolInvalidate>
): ReturnType<typeof adminEndFeedAdWithoutPoolInvalidate> {
  try {
    return await adminEndFeedAdWithoutPoolInvalidate(...args);
  } finally {
    invalidateFeedAdPublicPool();
  }
}

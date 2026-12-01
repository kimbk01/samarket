/**
 * 연장 최대 일수 — 처리 함수가 실제로 받는 상한 (화면 입력 최대 = 서버 검사 값 · 설계 v3 §6 「무료 연장 입력 최대 = 상품 연장 최대 일수」).
 * - 피드 배너: 상품 표 `feed_ad_products.extend_max_days` (20271201140000 · 1~365 · 기본 90 · 상품·가격 화면에서 수정).
 *   관리자 무료 연장 = 처음 종료일 + 이 일수까지 누적 (`readFeedAdFreeExtendCap` · `adminCompensateExtendFeedAdCampaign`) ·
 *   회원 유료 갱신 = 지금까지 갱신한 일수 + 이번 일수가 이 값까지 (DB `member_feed_ad_renew_v2` 가 결제와 같은 트랜잭션에서 검사).
 *   상품을 모르는 광고(운영 피드 배너)·칸이 아직 없는 DB = 기본 90.
 * - 상위노출 무료 연장·기간 수정: 처음 종료일(시작 + 일수 + 회원 연장 일수 + 일시중지 시간)에서 최대 90일 (`admin_promotion_extend_cap`).
 * - DIPICK 배너·매장 홍보: 연장 정책 표 `maximum_extension_days` (상품·가격 화면에서 수정).
 * 설계 표(8-5)의 피드 배너 「30일」은 작업자 오기였다 — 시안을 코드 값 90일로 정정(2026-12-01).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const FEED_AD_EXTEND_MAX_DAYS_DEFAULT = 90;
export const FEED_AD_EXTEND_MAX_DAYS_MIN = 1;
export const FEED_AD_EXTEND_MAX_DAYS_LIMIT = 365;
/** @deprecated 상품 값(`feedAdExtendMaxDaysOf`)을 쓴다 — 상품을 모를 때의 기본값과 같다 */
export const FEED_AD_FREE_EXTEND_MAX_DAYS = FEED_AD_EXTEND_MAX_DAYS_DEFAULT;
/** 상위노출 무료 연장 한 번 최대 · 처음 종료일 기준 총 연장 상한 (DB `admin_promotion_extend_free` 와 같은 값) */
export const PROMOTION_FREE_EXTEND_MAX_DAYS = 90;

/** 상품 행 값 → 연장 최대 일수 (없거나 범위 밖이면 기본 90) */
export function feedAdExtendMaxDaysOf(raw: unknown): number {
  if (raw == null || raw === "") return FEED_AD_EXTEND_MAX_DAYS_DEFAULT;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < FEED_AD_EXTEND_MAX_DAYS_MIN || n > FEED_AD_EXTEND_MAX_DAYS_LIMIT) return FEED_AD_EXTEND_MAX_DAYS_DEFAULT;
  return n;
}

/** 회원 유료 갱신 가능 여부 — 지금까지 갱신 일수 + 이번 일수 ≤ 상품 연장 최대 일수 */
export function feedAdRenewWithinMax(renewedDays: number, addDays: number, maxDays: number): boolean {
  return Math.max(0, renewedDays) + Math.max(0, addDays) <= maxDays;
}

/**
 * 연장 최대 일수 정본 읽기 (설계 v4 · 7-7) — `feed_ad_products.extend_max_days` 를 읽는 곳은 이 두 함수뿐이다.
 * 관리자 무료 연장 판정(A)·회원 갱신·광고 상세 입력 상한이 모두 여기를 부른다.
 * - 칸이 아직 없는 DB(마이그레이션 20271201140000 적용 전 · Postgres 42703) = 기본 90
 * - 상품·신청 행이 없으면 null (호출하는 쪽이 기본값을 쓴다)
 * - 그 밖의 조회 오류는 던진다 (「상한 없음」으로 바꾸지 않는다)
 */
type ExtendReadClient = Pick<SupabaseClient, "from">;

function isMissingExtendColumn(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42703") return true;
  return /extend_max_days/.test(String(err.message ?? "")) && /does not exist|could not find|schema cache/i.test(String(err.message ?? ""));
}

export async function readFeedAdProductExtendMaxDays(sb: ExtendReadClient, productId: string): Promise<number | null> {
  const id = String(productId ?? "").trim();
  if (!id) return null;
  const { data, error } = await sb.from("feed_ad_products").select("id, extend_max_days").eq("id", id).maybeSingle();
  if (error) {
    if (isMissingExtendColumn(error)) return FEED_AD_EXTEND_MAX_DAYS_DEFAULT;
    throw new Error(error.message || "feed_ad_product_load_failed");
  }
  if (!data) return null;
  return feedAdExtendMaxDaysOf((data as { extend_max_days?: unknown }).extend_max_days);
}

/** 피드 배너 회원 신청 → 신청 상품의 연장 최대 일수 (신청·상품이 없으면 null) */
export async function readFeedAdRequestExtendMaxDays(sb: ExtendReadClient, requestId: string): Promise<number | null> {
  const key = String(requestId ?? "").trim();
  if (!key) return null;
  const { data: req, error } = await sb.from("feed_ad_requests").select("product_id").eq("id", key).maybeSingle();
  if (error) throw new Error(error.message || "feed_ad_request_load_failed");
  const productId = String((req as { product_id?: string | null } | null)?.product_id ?? "").trim();
  if (!productId) return null;
  return readFeedAdProductExtendMaxDays(sb, productId);
}

/* ───────── 피드 배너 관리자 무료 연장 — 누적 상한 (광고 설계 v4 G3 · 독립 감사 결함) ───────── */

const DAY_MS = 86_400_000;

/**
 * 무료 연장 누적 상한 (상위노출 `admin_promotion_extend_cap` 과 같은 방식):
 * 처음 종료일 = 시작 + 상품 일수(신청 행 `duration_days`) + 회원 유료 갱신 일수 합(`feed_ad_request_renewals`) + 일시중지 시간
 * → 상한 = 처음 종료일 + 상품 「연장 최대 일수」. 지금까지의 무료 연장은 종료일에 이미 들어 있어 누를 때마다 남은 날이 줄어든다.
 * 남은 날 = 상한 − max(지금 종료일, 지금) (일 단위 내림 · 0 미만이면 0).
 */
export type FeedAdFreeExtendCap = {
  campaignId: string;
  requestId: string;
  status: string;
  endAt: string;
  originalEndAt: string;
  capEndAt: string;
  /** 상품 연장 최대 일수 */
  maxDays: number;
  /** 지금 더 연장할 수 있는 날 */
  leftDays: number;
};

export function computeFeedAdFreeExtendCap(input: {
  startAt: string;
  endAt: string;
  durationDays: number;
  renewedDays: number;
  pausedSeconds: number;
  maxDays: number;
  nowMs: number;
}): { originalEndMs: number; capEndMs: number; leftDays: number } | null {
  const start = Date.parse(input.startAt);
  const end = Date.parse(input.endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const originalEndMs =
    start +
    (Math.max(0, Math.floor(input.durationDays)) + Math.max(0, Math.floor(input.renewedDays))) * DAY_MS +
    Math.max(0, Math.floor(input.pausedSeconds)) * 1000;
  const capEndMs = originalEndMs + Math.max(0, Math.floor(input.maxDays)) * DAY_MS;
  const base = Math.max(end, input.nowMs);
  return { originalEndMs, capEndMs, leftDays: Math.max(0, Math.floor((capEndMs - base) / DAY_MS)) };
}

type CapReadClient = Pick<SupabaseClient, "from">;

/**
 * 캠페인 → 무료 연장 상한 (상품을 모르는 운영 배너·시작/종료가 없는 캠페인 = null).
 * 조회 오류는 던진다(「상한 없음」으로 바꾸지 않는다). 상품 연장 최대 일수는 위 정본 읽기(`readFeedAdProductExtendMaxDays`).
 */
export async function readFeedAdFreeExtendCap(
  sb: CapReadClient,
  campaignId: string,
  nowMs: number = Date.now()
): Promise<FeedAdFreeExtendCap | null> {
  const id = String(campaignId ?? "").trim();
  if (!id) return null;
  const camp = await sb
    .from("feed_ad_campaigns")
    .select("id, status, start_at, end_at, request_id, paused_seconds_total")
    .eq("id", id)
    .maybeSingle();
  if (camp.error) throw new Error(camp.error.message || "feed_ad_campaign_load_failed");
  const c = camp.data as {
    id: string;
    status?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    request_id?: string | null;
    paused_seconds_total?: number | null;
  } | null;
  const requestId = String(c?.request_id ?? "").trim();
  if (!c || !requestId || !c.start_at || !c.end_at) return null;
  const req = await sb.from("feed_ad_requests").select("id, product_id, duration_days").eq("id", requestId).maybeSingle();
  if (req.error) throw new Error(req.error.message || "feed_ad_request_load_failed");
  const r = req.data as { product_id?: string | null; duration_days?: number | null } | null;
  if (!r) return null;
  const maxDays = (await readFeedAdProductExtendMaxDays(sb, String(r.product_id ?? ""))) ?? FEED_AD_EXTEND_MAX_DAYS_DEFAULT;
  const ren = await sb.from("feed_ad_request_renewals").select("days").eq("campaign_id", id);
  if (ren.error) throw new Error(ren.error.message || "feed_ad_renewals_load_failed");
  const renewedDays = ((ren.data ?? []) as Array<{ days?: number | null }>).reduce((a, x) => a + Math.max(0, Number(x.days) || 0), 0);
  const cap = computeFeedAdFreeExtendCap({
    startAt: c.start_at,
    endAt: c.end_at,
    durationDays: Number(r.duration_days) || 0,
    renewedDays,
    pausedSeconds: Number(c.paused_seconds_total) || 0,
    maxDays,
    nowMs,
  });
  if (!cap) return null;
  return {
    campaignId: id,
    requestId,
    status: String(c.status ?? "").toLowerCase(),
    endAt: c.end_at,
    originalEndAt: new Date(cap.originalEndMs).toISOString(),
    capEndAt: new Date(cap.capEndMs).toISOString(),
    maxDays,
    leftDays: cap.leftDays,
  };
}

/**
 * Feed banner Point product SSOT — DB AUTHORITY (`feed_ad_products`).
 *
 * Runtime Member catalog / create HOLD / renewal MUST read via Supabase
 * `feed_ad_products`. Admin PATCH is the sole price/period writer.
 *
 * Request rows snapshot `duration_days` + `point_cost` at create/renew —
 * Admin catalog edits do NOT rewrite past requests.
 *
 * `FEED_AD_PRODUCT_DEPLOY_SEED` is deploy/migration reference only — NOT a
 * second runtime price authority.
 */

import { isAdPointPriceOverCap } from "@/lib/admin/ads-commercial/ad-price-change-guard";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FeedAdDomain } from "@/lib/ads/feed-ad-placement";
import {
  FEED_AD_EXTEND_MAX_DAYS_LIMIT,
  FEED_AD_EXTEND_MAX_DAYS_MIN,
  feedAdExtendMaxDaysOf,
  readFeedAdRequestExtendMaxDays,
} from "@/lib/admin/ads-console/extend-limits";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type FeedAdProduct = {
  id: string;
  domain: FeedAdDomain;
  durationDays: number;
  pointCost: number;
  titleKo: string;
  titleEn: string;
  sortOrder: number;
  active: boolean;
  /** 동시 저장 확인용 (광고 감사 A-1) — 저장할 때 이 값이 바뀌었으면 409 */
  updatedAt: string | null;
  /** 라운지 상품 구분 (2026-11-30): all = 라운지 전체 배너 · topic = 라운지 주제 배너 · 거래는 null */
  communityScope: FeedAdCommunityProductScope | null;
  /** 연장 최대 일수 (`extend_max_days` · 20271201140000 · 칸이 없으면 기본 90) — 관리자 무료 연장 · 회원 갱신 상한 */
  extendMaxDays: number;
};

export type FeedAdCommunityProductScope = "all" | "topic";

/** 라운지 상품이 이 위치에 맞는지 — 전체 배너 = COMMUNITY_HOME · 주제 배너 = COMMUNITY_TOPIC (예전 행처럼 구분 없으면 둘 다 허용) */
export function feedAdProductMatchesPlacement(
  product: Pick<FeedAdProduct, "domain" | "communityScope">,
  placement: string
): boolean {
  if (product.domain !== "community" || !product.communityScope) return true;
  return product.communityScope === "all" ? placement === "COMMUNITY_HOME" : placement === "COMMUNITY_TOPIC";
}

/** Deploy seed reference (migration 20261024120000) — tests / docs only. */
export const FEED_AD_PRODUCT_DEPLOY_SEED = [
  { id: "feed_banner_trade_3", domain: "trade" as const, durationDays: 3, pointCost: 8000 },
  { id: "feed_banner_trade_7", domain: "trade" as const, durationDays: 7, pointCost: 15000 },
  { id: "feed_banner_community_3", domain: "community" as const, durationDays: 3, pointCost: 10000 },
  { id: "feed_banner_community_7", domain: "community" as const, durationDays: 7, pointCost: 20000 },
] as const;

export function mapFeedAdProductRow(row: Record<string, unknown>): FeedAdProduct | null {
  const id = String(row.id ?? "").trim();
  const domain = String(row.domain ?? "").trim();
  if (!id || (domain !== "trade" && domain !== "community")) return null;
  const durationDays = Number(row.duration_days);
  const pointCost = Number(row.point_cost);
  if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 90) return null;
  if (!Number.isFinite(pointCost) || pointCost < 1) return null;
  return {
    id,
    domain,
    durationDays: Math.floor(durationDays),
    pointCost: Math.floor(pointCost),
    titleKo: String(row.title_ko ?? "").trim() || id,
    titleEn: String(row.title_en ?? "").trim() || id,
    sortOrder: Number.isFinite(Number(row.sort_order)) ? Math.floor(Number(row.sort_order)) : 0,
    active: row.is_active !== false,
    updatedAt: typeof row.updated_at === "string" && row.updated_at ? row.updated_at : null,
    communityScope:
      row.community_scope === "all" || row.community_scope === "topic"
        ? (row.community_scope as FeedAdCommunityProductScope)
        : null,
    extendMaxDays: feedAdExtendMaxDaysOf(row.extend_max_days),
  };
}

/**
 * 피드 배너 회원 신청의 상품 연장 최대 일수 — 신청 행 `product_id` → 상품 `extend_max_days`.
 * 신청·상품을 못 찾으면 null(호출하는 쪽이 기본값을 쓴다) · 조회 오류는 던진다(「상한 없음」으로 바꾸지 않음).
 */
export async function getFeedAdExtendMaxDaysForRequest(sb: SupabaseClient, requestId: string): Promise<number | null> {
  // 정본 읽기는 extend-limits.ts 하나 (설계 v4 · 7-7) — 여기는 옛 이름을 유지하는 얇은 연결
  return readFeedAdRequestExtendMaxDays(sb, requestId);
}

export async function listFeedAdProducts(
  sb: SupabaseClient,
  opts?: { domain?: FeedAdDomain; activeOnly?: boolean }
): Promise<FeedAdProduct[]> {
  let q = sb.from("feed_ad_products").select("*").order("sort_order", { ascending: true });
  if (opts?.domain) q = q.eq("domain", opts.domain);
  if (opts?.activeOnly !== false) q = q.eq("is_active", true);
  const { data, error } = await q;
  if (error) {
    console.warn("[feed-ad-products] list", error.message);
    return [];
  }
  return (data ?? [])
    .map((r) => mapFeedAdProductRow(r as Record<string, unknown>))
    .filter((p): p is FeedAdProduct => p != null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/**
 * 광고 요금 안내 전용 (광고 감사 R-17) — 조회 오류를 빈 목록으로 바꾸지 않고 던진다.
 * (빈 목록이면 「배너 판매 안 함」처럼 정상 표가 나가 잘못 안내된다.)
 */
export async function listActiveFeedAdProductsOrThrow(
  sb: SupabaseClient,
  domain?: FeedAdDomain
): Promise<FeedAdProduct[]> {
  let q = sb.from("feed_ad_products").select("*").eq("is_active", true).order("sort_order", { ascending: true });
  /** R-54: 회원 신청·연장 화면 목록도 같은 엄격 조회(분야만 거름) */
  if (domain) q = q.eq("domain", domain);
  const { data, error } = await q;
  if (error) throw new Error(error.message || "feed_ad_products_load_failed");
  return (data ?? [])
    .map((r) => mapFeedAdProductRow(r as Record<string, unknown>))
    .filter((p): p is FeedAdProduct => p != null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/** Member/renew — active products only. */
export async function listActiveFeedAdProducts(
  sb: SupabaseClient,
  domain?: FeedAdDomain
): Promise<FeedAdProduct[]> {
  return listFeedAdProducts(sb, { domain, activeOnly: true });
}

/**
 * R-54: 결제 경로 엄격 조회 — 조회 오류는 던진다(「상품 없음」과 구분). 없거나 꺼진 상품 = null.
 */
export async function getFeedAdProductOrThrow(sb: SupabaseClient, id: string): Promise<FeedAdProduct | null> {
  const key = id.trim();
  if (!key) return null;
  const { data, error } = await sb.from("feed_ad_products").select("*").eq("id", key).maybeSingle();
  if (error) throw new Error(error.message || "feed_ad_product_load_failed");
  if (!data) return null;
  const mapped = mapFeedAdProductRow(data as Record<string, unknown>);
  if (!mapped || !mapped.active) return null;
  return mapped;
}

/** Purchase path — active product by id. */
export async function getFeedAdProduct(
  sb: SupabaseClient,
  id: string
): Promise<FeedAdProduct | null> {
  const key = id.trim();
  if (!key) return null;
  const { data, error } = await sb.from("feed_ad_products").select("*").eq("id", key).maybeSingle();
  if (error || !data) return null;
  const mapped = mapFeedAdProductRow(data as Record<string, unknown>);
  if (!mapped || !mapped.active) return null;
  return mapped;
}

export type FeedAdProductPatch = {
  durationDays?: number;
  pointCost?: number;
  titleKo?: string;
  titleEn?: string;
  isActive?: boolean;
  sortOrder?: number;
  /** 연장 최대 일수 1~365 (`extend_max_days`) */
  extendMaxDays?: number;
};

/**
 * `expectedUpdatedAt` — 화면이 읽은 `updated_at`. 그 사이 다른 관리자가 저장했으면
 * 덮어쓰지 않고 `stale_updated_at` (광고 감사 A-1).
 */
export async function updateFeedAdProduct(
  sb: SupabaseClient,
  id: string,
  patch: FeedAdProductPatch,
  expectedUpdatedAt: string
): Promise<{ ok: true; product: FeedAdProduct } | { ok: false; error: string }> {
  const key = id.trim();
  if (!key) return { ok: false, error: "missing_id" };
  const expected = expectedUpdatedAt.trim();
  if (!expected) return { ok: false, error: "expected_updated_at_required" };

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.durationDays != null) {
    const d = Math.floor(Number(patch.durationDays));
    if (!Number.isFinite(d) || d < 1 || d > 90) return { ok: false, error: "invalid_duration" };
    update.duration_days = d;
  }
  if (patch.pointCost != null) {
    const p = Math.floor(Number(patch.pointCost));
    if (!Number.isFinite(p) || p < 1) return { ok: false, error: "invalid_point_cost" };
    /** D-13: 금액 상한(1,000,000P) — 오타 방지 */
    if (isAdPointPriceOverCap(p)) return { ok: false, error: "price_over_cap" };
    update.point_cost = p;
  }
  if (patch.titleKo != null) update.title_ko = String(patch.titleKo).trim();
  if (patch.titleEn != null) update.title_en = String(patch.titleEn).trim();
  if (patch.isActive != null) update.is_active = Boolean(patch.isActive);
  if (patch.extendMaxDays != null) {
    const m = Math.floor(Number(patch.extendMaxDays));
    if (!Number.isFinite(m) || m < FEED_AD_EXTEND_MAX_DAYS_MIN || m > FEED_AD_EXTEND_MAX_DAYS_LIMIT) {
      return { ok: false, error: "invalid_extend_max_days" };
    }
    update.extend_max_days = m;
  }
  if (patch.sortOrder != null) {
    const s = Math.floor(Number(patch.sortOrder));
    if (!Number.isFinite(s)) return { ok: false, error: "invalid_sort_order" };
    update.sort_order = s;
  }

  const { data, error } = await sb
    .from("feed_ad_products")
    .update(update)
    .eq("id", key)
    .eq("updated_at", expected)
    .select("*")
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("save_failed", "[feed-ad-products]", error) };
  if (!data) {
    const { data: exists } = await sb.from("feed_ad_products").select("id").eq("id", key).maybeSingle();
    return { ok: false, error: exists ? "stale_updated_at" : "not_found" };
  }
  const product = mapFeedAdProductRow(data as Record<string, unknown>);
  if (!product) return { ok: false, error: "invalid_row" };
  return { ok: true, product };
}

/* ── 설계 v4 · 6-6 기간 추가·빼기 (상품·가격 카드) ─────────────────────────────── */

/** 새 기간의 정렬값 — 같은 카드(분야·구분) 안에서 일수 순서 자리에 끼운다 (고객 목록은 sort_order 순서) */
export function feedAdProductSortOrderFor(
  group: ReadonlyArray<{ durationDays: number; sortOrder: number }>,
  days: number
): number {
  const sorted = [...group].sort((a, b) => a.durationDays - b.durationDays || a.sortOrder - b.sortOrder);
  const prev = [...sorted].reverse().find((p) => p.durationDays < days) ?? null;
  const next = sorted.find((p) => p.durationDays > days) ?? null;
  if (!prev && !next) return 100;
  if (!prev) return next!.sortOrder - 5;
  if (!next) return prev.sortOrder + 5;
  const mid = Math.floor((prev.sortOrder + next.sortOrder) / 2);
  return mid > prev.sortOrder ? mid : prev.sortOrder;
}

/** 새 상품 id — 시드와 같은 모양(`feed_banner_community_all_3`) · 겹치면 뒤에 짧은 표식 */
export function feedAdProductIdFor(domain: FeedAdDomain, scope: FeedAdCommunityProductScope | null, days: number): string {
  return `feed_banner_${domain}${domain === "community" && scope === "all" ? "_all" : ""}_${days}`;
}

export type FeedAdProductCreateInput = {
  domain: FeedAdDomain;
  communityScope: FeedAdCommunityProductScope | null;
  durationDays: number;
  pointCost: number;
  isActive: boolean;
  extendMaxDays?: number | null;
  titleKo: string;
  titleEn: string;
};

/** 기간 추가 — 같은 카드에 같은 일수가 있으면 `duplicate_days` (덮어쓰지 않음) */
export async function createFeedAdProduct(
  sb: SupabaseClient,
  input: FeedAdProductCreateInput
): Promise<{ ok: true; product: FeedAdProduct } | { ok: false; error: string }> {
  const domain = input.domain;
  if (domain !== "trade" && domain !== "community") return { ok: false, error: "invalid_domain" };
  const scope = domain === "community" ? (input.communityScope === "all" ? "all" : "topic") : null;
  const days = Math.floor(Number(input.durationDays));
  if (!Number.isFinite(days) || days < 1 || days > 90) return { ok: false, error: "invalid_duration" };
  const cost = Math.floor(Number(input.pointCost));
  if (!Number.isFinite(cost) || cost < 1) return { ok: false, error: "invalid_point_cost" };
  if (isAdPointPriceOverCap(cost)) return { ok: false, error: "price_over_cap" };
  let extendMax: number | null = null;
  if (input.extendMaxDays != null) {
    const m = Math.floor(Number(input.extendMaxDays));
    if (!Number.isFinite(m) || m < FEED_AD_EXTEND_MAX_DAYS_MIN || m > FEED_AD_EXTEND_MAX_DAYS_LIMIT) {
      return { ok: false, error: "invalid_extend_max_days" };
    }
    extendMax = m;
  }

  const { data: rows, error: listErr } = await sb.from("feed_ad_products").select("*").eq("domain", domain);
  if (listErr) return { ok: false, error: dbErrorCode("feed_ad_products_load_failed", "[feed-ad-products]", listErr) };
  const group = (rows ?? [])
    .map((r) => mapFeedAdProductRow(r as Record<string, unknown>))
    .filter((p): p is FeedAdProduct => p != null)
    // 예전 구분 없는 정보공유 행은 주제 탭 카드로 본다 (상품·가격 화면과 같은 묶음)
    .filter((p) => domain !== "community" || (scope === "all" ? p.communityScope === "all" : p.communityScope !== "all"));
  if (group.some((p) => p.durationDays === days)) return { ok: false, error: "duplicate_days" };
  const allIds = new Set((rows ?? []).map((r) => String((r as { id?: unknown }).id ?? "")));
  let id = feedAdProductIdFor(domain, scope, days);
  if (allIds.has(id)) id = `${id}_${Date.now().toString(36)}`;

  const insert: Record<string, unknown> = {
    id,
    domain,
    duration_days: days,
    point_cost: cost,
    title_ko: input.titleKo,
    title_en: input.titleEn,
    is_active: Boolean(input.isActive),
    sort_order: feedAdProductSortOrderFor(group, days),
  };
  if (scope) insert.community_scope = scope;
  if (extendMax != null) insert.extend_max_days = extendMax;
  const { data, error } = await sb.from("feed_ad_products").insert(insert).select("*").maybeSingle();
  if (error || !data) return { ok: false, error: dbErrorCode("insert_failed", "[feed-ad-products]", error) };
  const product = mapFeedAdProductRow(data as Record<string, unknown>);
  if (!product) return { ok: false, error: "invalid_row" };
  return { ok: true, product };
}

/**
 * 기간 빼기 — 산 기록(회원 신청)이 있는 상품은 지우지 않는다(`in_use` · 판매 끄기로 안내).
 * `expectedUpdatedAt` 이 다르면 `stale_updated_at` (다른 관리자가 먼저 저장 · 덮어쓰지 않음).
 */
export async function deleteFeedAdProduct(
  sb: SupabaseClient,
  id: string,
  expectedUpdatedAt: string
): Promise<{ ok: true; before: FeedAdProduct } | { ok: false; error: string }> {
  const key = id.trim();
  const expected = expectedUpdatedAt.trim();
  if (!key) return { ok: false, error: "missing_id" };
  if (!expected) return { ok: false, error: "expected_updated_at_required" };
  const { data: row, error } = await sb.from("feed_ad_products").select("*").eq("id", key).maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("feed_ad_product_load_failed", "[feed-ad-products]", error) };
  if (!row) return { ok: false, error: "not_found" };
  const before = mapFeedAdProductRow(row as Record<string, unknown>);
  if (!before) return { ok: false, error: "invalid_row" };
  if (before.updatedAt !== expected) return { ok: false, error: "stale_updated_at" };
  const { count, error: refErr } = await sb
    .from("feed_ad_requests")
    .select("id", { count: "exact", head: true })
    .eq("product_id", key);
  if (refErr) return { ok: false, error: dbErrorCode("feed_ad_requests_load_failed", "[feed-ad-products]", refErr) };
  if ((count ?? 0) > 0) return { ok: false, error: "in_use" };
  const { data: gone, error: delErr } = await sb
    .from("feed_ad_products")
    .delete()
    .eq("id", key)
    .eq("updated_at", expected)
    .select("id");
  if (delErr) return { ok: false, error: delErr.code === "23503" ? "in_use" : dbErrorCode("delete_failed", "[feed-ad-products]", delErr) };
  if (!gone || gone.length === 0) return { ok: false, error: "stale_updated_at" };
  return { ok: true, before };
}

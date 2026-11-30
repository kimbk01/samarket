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
  };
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
  if (error) return { ok: false, error: error.message };
  if (!data) {
    const { data: exists } = await sb.from("feed_ad_products").select("id").eq("id", key).maybeSingle();
    return { ok: false, error: exists ? "stale_updated_at" : "not_found" };
  }
  const product = mapFeedAdProductRow(data as Record<string, unknown>);
  if (!product) return { ok: false, error: "invalid_row" };
  return { ok: true, product };
}

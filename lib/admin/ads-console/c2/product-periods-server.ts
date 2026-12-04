/**
 * 상품·가격 카드 「기간 추가」·「빼기」 — 기존 쓰기 함수가 없는 것만 (설계 v4 · 6-6 · 7-7).
 * - 피드 배너: `createFeedAdProduct` · `deleteFeedAdProduct` (lib/ads/feed-ad-products.ts)
 * - 매장 팝업: 아래 `createPopupAdPackage` · `deletePopupAdPackage`
 * - DIPICK: 추가 = 기존 `create_package`(배달 상품 쓰기) · 빼기 = 아래 `deleteDeliveryAdPackage`
 * 산 기록이 있는 기간은 지우지 않는다(`in_use`) — 판매 끄기로 안내. 처음 읽은 `updated_at` 과 다르면 `stale_updated_at`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { PLATFORM_POPUP_AD_PACKAGE_TABLE } from "@/lib/platform-popup/owner-request-loader";
import { DELIVERY_AD_PACKAGE_TABLE } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { isAdPhpPriceOverCap } from "@/lib/admin/ads-commercial/ad-price-change-guard";
import { dbErrorCode } from "@/lib/security/internal-error-code";

type Fail = { ok: false; error: string };

/** 팝업 상품 코드 — 시드와 같은 모양(`POPUP_7D`) */
export function popupAdPackageCodeFor(days: number): string {
  return `POPUP_${Math.floor(days)}D`;
}

export async function createPopupAdPackage(
  sb: SupabaseClient,
  input: { durationDays: number; priceMinor: number; isActive: boolean }
): Promise<{ ok: true; row: Record<string, unknown> } | Fail> {
  const days = Math.floor(Number(input.durationDays));
  if (!Number.isFinite(days) || days < 1 || days > 365) return { ok: false, error: "invalid_duration" };
  const price = Math.round(Number(input.priceMinor));
  if (!Number.isFinite(price) || price <= 0) return { ok: false, error: "invalid_price" };
  // 정수 PHP 만 (센타보 없음 · Owner 2026-12-02) — 표 CHECK 보다 먼저 같은 오류 코드로 거절
  if (price % 100 !== 0) return { ok: false, error: "amount_not_whole_php" };
  if (isAdPhpPriceOverCap(price)) return { ok: false, error: "price_over_cap" };
  const { data: rows, error: listErr } = await sb.from(PLATFORM_POPUP_AD_PACKAGE_TABLE).select("id, code, duration_days");
  if (listErr) return { ok: false, error: dbErrorCode("popup_packages_load_failed", "[product-periods-server]", listErr) };
  const list = (rows ?? []) as Array<{ code?: unknown; duration_days?: unknown }>;
  if (list.some((r) => Number(r.duration_days) === days)) return { ok: false, error: "duplicate_days" };
  let code = popupAdPackageCodeFor(days);
  if (list.some((r) => String(r.code ?? "") === code)) code = `${code}_${Date.now().toString(36).toUpperCase()}`;
  const { data, error } = await sb
    .from(PLATFORM_POPUP_AD_PACKAGE_TABLE)
    .insert({ code, name: code, price_minor: price, duration_days: days, is_active: Boolean(input.isActive), sort_order: days })
    .select("id, code, name, price_minor, duration_days, is_active, sort_order, updated_at")
    .maybeSingle();
  if (error || !data) return { ok: false, error: dbErrorCode("insert_failed", "[product-periods-server]", error) };
  return { ok: true, row: data as Record<string, unknown> };
}

async function deleteGuarded(
  sb: SupabaseClient,
  input: {
    table: string;
    id: string;
    expectedUpdatedAt: string;
    /** 산 기록 표 — 하나라도 있으면 지우지 않는다 */
    refs: ReadonlyArray<{ table: string; column: string }>;
  }
): Promise<{ ok: true; before: Record<string, unknown> } | Fail> {
  const id = input.id.trim();
  const expected = input.expectedUpdatedAt.trim();
  if (!id) return { ok: false, error: "missing_id" };
  if (!expected) return { ok: false, error: "expected_updated_at_required" };
  const { data: row, error } = await sb.from(input.table).select("*").eq("id", id).maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[product-periods-server]", error) };
  if (!row) return { ok: false, error: "not_found" };
  const before = row as Record<string, unknown>;
  if (String(before.updated_at ?? "") !== expected) return { ok: false, error: "stale_updated_at" };
  for (const ref of input.refs) {
    const { count, error: refErr } = await sb.from(ref.table).select("id", { count: "exact", head: true }).eq(ref.column, id);
    if (refErr) return { ok: false, error: dbErrorCode("refs_load_failed", "[product-periods-server]", refErr) };
    if ((count ?? 0) > 0) return { ok: false, error: "in_use" };
  }
  const { data: gone, error: delErr } = await sb.from(input.table).delete().eq("id", id).eq("updated_at", expected).select("id");
  if (delErr) return { ok: false, error: delErr.code === "23503" ? "in_use" : dbErrorCode("delete_failed", "[product-periods-server]", delErr) };
  if (!gone || gone.length === 0) return { ok: false, error: "stale_updated_at" };
  return { ok: true, before };
}

/** 팝업 기간 빼기 — 사장님 팝업 신청이 이 상품을 쓰고 있으면 `in_use` (FK 가 ON DELETE SET NULL 이라 지우면 신청 기록이 상품을 잃는다) */
export function deletePopupAdPackage(sb: SupabaseClient, id: string, expectedUpdatedAt: string) {
  return deleteGuarded(sb, {
    table: PLATFORM_POPUP_AD_PACKAGE_TABLE,
    id,
    expectedUpdatedAt,
    refs: [{ table: "platform_popup_owner_requests", column: "package_id" }],
  });
}

/** DIPICK 기간 빼기 — 매장 광고 결제 기록(`delivery_ad_campaign_commercial_snapshots.package_id`)이 있으면 `in_use` */
export function deleteDeliveryAdPackage(sb: SupabaseClient, id: string, expectedUpdatedAt: string) {
  return deleteGuarded(sb, {
    table: DELIVERY_AD_PACKAGE_TABLE,
    id,
    expectedUpdatedAt,
    refs: [{ table: "delivery_ad_campaign_commercial_snapshots", column: "package_id" }],
  });
}

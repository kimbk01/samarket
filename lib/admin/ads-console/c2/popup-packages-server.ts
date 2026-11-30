/**
 * 매장 팝업 상품(`platform_popup_ad_packages`, 마이그레이션 20261203140000) 읽기 — 상품·가격 화면 Cash 탭 전용 (읽기 전용).
 * 쓰기 = `PATCH /api/admin/ads-console/popup-packages` → RPC `admin_update_platform_popup_ad_package`
 *   (마이그레이션 20271201120000, 낙관적 잠금 updated_at · 감사 1행).
 * 조회 실패 = null (화면이 「확인 못 함」), 빈 목록과 구분한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { PLATFORM_POPUP_AD_PACKAGE_TABLE } from "@/lib/platform-popup/owner-request-loader";
import type { PopupPackageRow } from "@/lib/admin/ads-console/c2/products-model";

export async function loadPopupAdPackages(sb: SupabaseClient): Promise<PopupPackageRow[] | null> {
  const { data, error } = await sb
    .from(PLATFORM_POPUP_AD_PACKAGE_TABLE)
    .select("id, code, name, price_minor, duration_days, is_active, sort_order, updated_at")
    .order("sort_order", { ascending: true });
  if (error) return null;
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id ?? ""),
    code: String(r.code ?? ""),
    name: String(r.name ?? ""),
    priceMinor: Number(r.price_minor ?? 0),
    durationDays: Number(r.duration_days ?? 0),
    isActive: r.is_active !== false,
    sortOrder: Number(r.sort_order ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : null,
  }));
}

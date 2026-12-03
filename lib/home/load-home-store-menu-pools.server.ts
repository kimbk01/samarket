/**
 * 홈 「배달 매장」 매장별 메뉴 후보 — 단일 정의 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1 6번).
 * `/api/home/store-menus`(옛 화면 호환, 1주기 유지)와 `/api/home/stores-shelf` 가 같이 쓴다.
 *
 * - 매장 승인·공개 확인은 호출자 몫: store-menus 는 `stores` 를 따로 조회하고, stores-shelf 는 후보 판정 결과
 *   (`approval_status='approved'`·`is_visible=true` 조건으로 읽은 행)를 그대로 넘긴다.
 * - 메뉴: `isHomeStoreMenuVisible` (판매 중 · 검수/숨긴 구역 아님 · 사진 있음) — 어드민 메뉴 수와 같은 판정.
 * - 어드민이 매장별로 「직접 고르기」한 메뉴는 그 순서로 (id 로 따로 조회).
 * - DB: `store_products` 순위 1 ∥ 직접 고른 메뉴 0~1. 보는 사람 값이 없다 — 배달 가능 판정과 무관.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveBrowseFeaturedMenuImageUrl } from "@/lib/stores/browse-featured-items-types";
import { normalizeBrowseFeaturedDiscountPrice } from "@/lib/stores/browse-card-menu-strip";
import type { HomeStoresConfig } from "@/lib/home/home-layout-contract";
import { HOME_STORE_MENU_SELECT, isHomeStoreMenuVisible } from "@/lib/home/home-store-menu-visibility";
import type { HomeStoreMenuItem } from "@/lib/home/home-catalog-types";

/** 매장당 후보 메뉴 수 — 홈은 이 안에서 새로고침마다 돌아가며 3~6개를 보인다 */
export const HOME_MENU_POOL_PER_STORE = 12;
/** 매장당 조회 상한(정렬 앞쪽) — 직접 고른 메뉴는 따로 id 로 조회해 이 상한에 잘리지 않는다 */
const MENU_FETCH_PER_STORE = 40;

type Row = {
  id: string;
  store_id: string;
  title: string;
  price: number | string;
  discount_price: number | string | null;
  thumbnail_url: string | null;
  is_featured: boolean | null;
  is_owner_recommended: boolean | null;
  sort_order: number | null;
  admin_review_status?: unknown;
  store_menu_sections?: unknown;
};

/**
 * @param storeIds 승인·공개가 확인된 매장 id (순서 유지)
 * @returns 매장 id → 메뉴 후보(최대 12). 조회 실패면 `{ ok: false }`.
 */
export async function loadHomeStoreMenuPools(
  sb: SupabaseClient,
  storeIds: readonly string[],
  storesConfig: HomeStoresConfig
): Promise<{ ok: true; menus: Record<string, HomeStoreMenuItem[]> } | { ok: false; error: string }> {
  const ids = [...storeIds];
  if (ids.length === 0) return { ok: true, menus: {} };
  const allowed = new Set(ids);

  const manualByStore = new Map<string, string[]>();
  if (storesConfig.mode === "manual") {
    for (const p of storesConfig.picks) {
      if (allowed.has(p.storeId) && p.menuMode === "manual" && p.productIds.length > 0) {
        manualByStore.set(p.storeId, p.productIds);
      }
    }
  }
  const manualIds = [...manualByStore.values()].flat();

  const [rankedRes, manualRes] = await Promise.all([
    sb
      .from("store_products")
      .select(HOME_STORE_MENU_SELECT)
      .in("store_id", ids)
      .eq("product_status", "active")
      .order("is_featured", { ascending: false })
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true })
      .limit(ids.length * MENU_FETCH_PER_STORE),
    manualIds.length > 0
      ? sb.from("store_products").select(HOME_STORE_MENU_SELECT).in("id", manualIds).eq("product_status", "active")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (rankedRes.error || manualRes.error) {
    return { ok: false, error: String((rankedRes.error ?? manualRes.error)?.message ?? "load_failed") };
  }

  const byStore = new Map<string, Row[]>();
  for (const r of (rankedRes.data ?? []) as Row[]) {
    if (!isHomeStoreMenuVisible(r)) continue;
    const arr = byStore.get(r.store_id) ?? [];
    arr.push(r);
    byStore.set(r.store_id, arr);
  }
  const manualRows = new Map<string, Row>();
  for (const r of (manualRes.data ?? []) as Row[]) {
    if (isHomeStoreMenuVisible(r) && allowed.has(r.store_id)) manualRows.set(String(r.id), r);
  }

  const menus: Record<string, HomeStoreMenuItem[]> = {};
  for (const id of ids) {
    const manual = manualByStore.get(id);
    let rows: Row[];
    if (manual) {
      // 직접 고른 메뉴만, 고른 순서대로 (판매 중·사진 있는 것만)
      rows = manual.map((pid) => manualRows.get(pid)).filter((r): r is Row => Boolean(r) && r!.store_id === id);
    } else {
      // 대표(is_featured) → 사장님 추천 → 정렬 순서
      rows = [...(byStore.get(id) ?? [])].sort((a, b) => {
        const f = Number(!!b.is_featured) - Number(!!a.is_featured);
        if (f !== 0) return f;
        const rec = Number(!!b.is_owner_recommended) - Number(!!a.is_owner_recommended);
        if (rec !== 0) return rec;
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      });
    }
    menus[id] = rows.slice(0, HOME_MENU_POOL_PER_STORE).map((r) => ({
      id: String(r.id),
      title: r.title,
      price: Number(r.price),
      discountPrice: normalizeBrowseFeaturedDiscountPrice(r.price, r.discount_price),
      imageUrl: resolveBrowseFeaturedMenuImageUrl(r.thumbnail_url),
    }));
  }
  return { ok: true, menus };
}

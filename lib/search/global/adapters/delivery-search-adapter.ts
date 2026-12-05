import type {
  DeliverySearchMenu,
  DeliverySearchStore,
} from "@/components/delivery/search/DeliverySearchResults";
import type { SearchTopBannerSlide } from "@/lib/stores/load-store-search-top-banners";
import { isSearchableGlobalQuery } from "@/lib/search/global/semantics/is-searchable-query";
import {
  matchDeliveryMenuGlobalSearch,
  matchDeliveryStoreGlobalSearch,
} from "@/lib/search/global/semantics/domain-fields";

export type DeliverySearchAdapterResult =
  | {
      ok: true;
      stores: DeliverySearchStore[];
      menus: DeliverySearchMenu[];
      /** 검색 상단 광고 배너 (`/api/stores/search` 의 `searchTopBanner`) — 없으면 null (디픽 재감사 2026-12-06 D1) */
      searchTopBanner: SearchTopBannerSlide | null;
    }
  | { ok: false };

function parseSearchTopBanner(raw: unknown): SearchTopBannerSlide | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Partial<SearchTopBannerSlide>;
  if (typeof b.campaignId !== "string" || !b.campaignId) return null;
  if (typeof b.imageUrl !== "string" || !b.imageUrl.trim()) return null;
  if (typeof b.exposureToken !== "string" || !b.exposureToken) return null;
  return {
    ...(b as SearchTopBannerSlide),
    href: typeof b.href === "string" ? b.href : "",
    isSampleStore: b.isSampleStore === true,
  };
}

export async function searchDeliveryForGlobal(
  q: string,
  signal: AbortSignal
): Promise<DeliverySearchAdapterResult> {
  const keyword = q.trim().replace(/\s+/g, " ").slice(0, 60);
  if (!keyword || !isSearchableGlobalQuery(keyword)) return { ok: true, stores: [], menus: [], searchTopBanner: null };
  try {
    const res = await fetch(`/api/stores/search?q=${encodeURIComponent(keyword)}`, {
      cache: "no-store",
      credentials: "include",
      signal,
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as {
      ok?: boolean;
      stores?: DeliverySearchStore[];
      menus?: DeliverySearchMenu[];
      searchTopBanner?: unknown;
    };
    if (json.ok === false) return { ok: false };
    const stores = (Array.isArray(json.stores) ? json.stores : []).filter(
      (store) => matchDeliveryStoreGlobalSearch(store, keyword).matched
    );
    const banner = parseSearchTopBanner(json.searchTopBanner);
    return {
      ok: true,
      stores,
      menus: (Array.isArray(json.menus) ? json.menus : []).filter(
        (menu) => matchDeliveryMenuGlobalSearch(menu, keyword).matched
      ),
      // 재감사(2026-12-06): 서버는 화면 거르기 전 매장 중에서 배너를 고른다 — 화면 목록에 없는 매장 배너는 그리지 않는다.
      searchTopBanner: banner && stores.some((store) => store.id === banner.storeId) ? banner : null,
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    return { ok: false };
  }
}

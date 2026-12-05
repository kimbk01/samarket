// @vitest-environment jsdom
/**
 * S5 (2026-12-05) — 메뉴판 영어 화면: 배지·대표 카드 제목·바로가기 문구에 한국어를 내보내지 않는다.
 * 영어 문구가 없으면 배지·바로가기 문구는 숨김, 대표 카드 제목은 1단 메뉴 영어 이름.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliveryMenuPublic } from "@/lib/stores/delivery-menus/delivery-menu-types";

const state: { menus: DeliveryMenuPublic[] } = { menus: [] };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/stores",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, prefetch: _p, ...rest }: { children: ReactNode; href: string; prefetch?: boolean }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "en", t: (k: string) => k, safeT: (k: string) => k, tt: (s: string) => s };
  return { useI18n: () => value };
});
vi.mock("@/lib/stores/stores-home-taxonomy-client", () => ({
  STORES_HOME_TAXONOMY_EMPTY: { categories: [], topics: [] },
  readStoresHomeTaxonomyFromClientCacheAnyAge: () => ({
    categories: [{ id: "c1", slug: "food", name: "음식", name_en: "Food", image_url: null }],
    topics: [],
    menus: state.menus,
  }),
  resolveStoresHomeTaxonomyFromApi: (_j: unknown, prev: unknown) => prev,
}));
vi.mock("@/lib/stores/store-delivery-api-client", () => ({
  fetchStoresTaxonomyDeduped: () => new Promise(() => {}),
}));
vi.mock("@/lib/stores/stores-home-pull-refresh-store", () => ({ addStoresHomePullRefreshHandler: () => () => {} }));
vi.mock("@/lib/layout/use-main-hub-ptr-domain", () => ({ useMainHubPtrDomain: () => "stores" }));
vi.mock("@/contexts/RegionContext", () => ({ useRegionOptional: () => null }));
vi.mock("@/lib/stores/stores-browse-prewarm-coordinator", () => ({ scheduleStoresBrowseListPrewarm: () => {} }));
vi.mock("@/components/dibay/DeliveryMediaImage", () => ({ DeliveryMediaImage: () => <span /> }));
vi.mock("@/components/stores/home/DeliveryFeatureCardArt", () => ({ DeliveryFeatureCardArt: () => <span /> }));
vi.mock("@/components/layout/hub-skeleton-parts", () => ({ StoresHomeBoardPlaceholder: () => <div data-placeholder /> }));
vi.mock("@/lib/stores/stores-home-first-fold-memory", () => ({
  useStoredStoresHomeBoardHeight: () => 0,
  writeStoredStoresHomeBoardHeight: () => {},
}));

import { DeliveryHomeMenuBoard } from "@/components/stores/home/hub/DeliveryHomeMenuBoard";

function rootMenu(over: Partial<DeliveryMenuPublic> = {}): DeliveryMenuPublic {
  return {
    id: "r1",
    slug: "pickup",
    parentId: null,
    nameKo: "픽업",
    nameEn: "Pickup",
    iconUrl: null,
    sortOrder: 1,
    showOnHome: true,
    homeSortOrder: 1,
    showInPageTab: true,
    linkTarget: null,
    pickupOnly: true,
    badgeText: "신규",
    badgeTextEn: null,
    feature: { title: "가까운 매장에서 바로 픽업", titleEn: null, imageUrl: null, bg: null, linkTarget: null },
    storeCount: 0,
    shortcuts: [{ storeId: "s1", slug: "s-one", name: "Store One", imageUrl: null, caption: "인기", captionEn: null }],
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("S5 DeliveryHomeMenuBoard English screen", () => {
  it("English text missing → no Korean badge·feature title·caption; feature title = root English name", () => {
    state.menus = [rootMenu()];
    act(() => root.render(<DeliveryHomeMenuBoard />));
    const html = host.innerHTML;
    expect(html).toContain('data-delivery-home-board="menus"');
    expect(html).not.toContain("신규");
    expect(html).not.toContain("가까운 매장에서 바로 픽업");
    expect(html).not.toContain("인기");
    expect(host.querySelector("[data-delivery-home-feature]")?.textContent).toContain("Pickup");
  });

  it("English text present → shown", () => {
    state.menus = [
      rootMenu({
        badgeTextEn: "New",
        feature: { title: "가까운 매장에서 바로 픽업", titleEn: "Pick up nearby", imageUrl: null, bg: null, linkTarget: null },
        shortcuts: [{ storeId: "s1", slug: "s-one", name: "Store One", imageUrl: null, caption: "인기", captionEn: "Hot" }],
      }),
    ];
    act(() => root.render(<DeliveryHomeMenuBoard />));
    expect(host.querySelector("[data-delivery-home-feature]")?.textContent).toContain("Pick up nearby");
    expect(host.textContent).toContain("New");
    expect(host.textContent).toContain("Hot");
    expect(host.innerHTML).not.toContain("가까운 매장에서 바로 픽업");
  });
});

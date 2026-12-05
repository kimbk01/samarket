// @vitest-environment jsdom
/**
 * 디픽 감사 D19 (2026-12-06) — 「선반이 그릴 개수」는 한 함수.
 * 앱 칸(`StoresHomeCompositionSlotSection`)이 그리는 카드 수 = 어드민 미리보기 개수(`countAdminHomeShelfRenderedItems`)
 * = 노출 순서 판정(`homeShelfRenderableCount`). 예전 칸별 `slice(0, max)` 는 음수 max 에서 끝을 잘라 달랐다.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";
import type { MessageKey } from "@/lib/i18n/message-key";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/stores",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/dibay/delivery-store-menus-prewarm", () => ({ deliveryStoreMenusPrewarm: vi.fn() }));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    language: "ko",
    t: (k: MessageKey, vars?: Record<string, string | number>) => translate("ko", k, vars),
  }),
}));

import { StoresHomeCompositionSlotSection } from "@/components/stores/home/hub/StoresHomeCompositionSlotSection";
import { resolveHomeShelfForComposerSlot } from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { countAdminHomeShelfRenderedItems } from "@/lib/stores/product/stores-home-shelf-admin-preview";
import { homeShelfRenderableCount } from "@/lib/stores/composition/stores-composition-home-section-order";
import type { StoresHomeFeedComposition } from "@/lib/stores/stores-home-composer";
import type { StoresHomeFoodEntry } from "@/lib/stores/stores-home-feed-sections";

function food(i: number): StoresHomeFoodEntry {
  return {
    storeId: `s${i}`,
    storeSlug: `store-${i}`,
    storeName: `Store ${i}`,
    productId: `p${i}`,
    name: `Menu ${i}`,
    price: 100,
    imageUrl: null,
    etaLabel: null,
    rating: 0,
  };
}

function composition(n: number): StoresHomeFeedComposition {
  return {
    slot0Food: Array.from({ length: n }, (_, i) => food(i)),
    slot1Stores: [],
    slot2Food: [],
    newStoreFood: [],
    campaignFood: [],
    slot3Food: [],
    slot4Food: [],
    slot5Food: [],
    slot6NearbyStores: [],
    slot6RestStores: [],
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

function renderedCards(max: number | null, n: number): number {
  const base = resolveHomeShelfForComposerSlot("slot0Food")!;
  const shelf = { ...base, customerVisible: true, max };
  act(() =>
    root.render(
      <StoresHomeCompositionSlotSection
        slot="slot0Food"
        composition={composition(n)}
        hydratedByStoreId={new Map()}
        getPhase={() => "idle" as never}
        registerListItem={() => {}}
        shelfProduct={[shelf]}
      />
    )
  );
  const ids = new Set(
    Array.from(host.querySelectorAll("a[href]"))
      .map((a) => a.getAttribute("href") ?? "")
      .map((h) => /store-(\d+)/.exec(h)?.[1])
      .filter(Boolean)
  );
  return ids.size;
}

describe("D19 선반 그릴 개수 = 한 함수", () => {
  it.each([
    [null, 3],
    [2, 3],
    [5, 3],
    [0, 3],
    [-1, 3],
  ])("max=%s · 항목 %s → 앱 카드 수 = 어드민 개수 = 순서 판정 개수", (max, n) => {
    const comp = composition(n);
    const admin = countAdminHomeShelfRenderedItems(comp, { composerSlot: "slot0Food", max });
    const order = homeShelfRenderableCount("slot0Food", comp, { max });
    expect(renderedCards(max, n)).toBe(admin);
    expect(order).toBe(admin);
  });
});

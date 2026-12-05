/**
 * C8 — HOME section presentation order from resolved composition policy.
 */

import type { StoresCompositionSectionContract } from "@/lib/stores/composition/stores-composition-contract";
import {
  filterEnabledCompositionSections,
  sortSectionsByPresentationOrder,
} from "@/lib/stores/composition/stores-composition-invariants";
import {
  STORES_HOME_COMPOSITION_SLOT_KEYS,
  type StoresHomeCompositionSlotKey,
} from "@/lib/stores/composition/stores-composition-home-slots";
import type { StoresHomeFeedComposition } from "@/lib/stores/stores-home-composer";
import type { StoresHomeShelfResolvedConfig } from "@/lib/stores/product/stores-home-shelf-product-resolve";

function isHomeCompositionSlotKey(slot: string): slot is StoresHomeCompositionSlotKey {
  return (STORES_HOME_COMPOSITION_SLOT_KEYS as readonly string[]).includes(slot);
}

export function isHomeCompositionSlotVisible(
  slot: StoresHomeCompositionSlotKey,
  composition: StoresHomeFeedComposition
): boolean {
  const items = composition[slot];
  return Array.isArray(items) && items.length > 0;
}

function findShelfProduct(
  slot: StoresHomeCompositionSlotKey,
  shelfProduct: readonly StoresHomeShelfResolvedConfig[] | undefined
): StoresHomeShelfResolvedConfig | null {
  if (!shelfProduct?.length) return null;
  return shelfProduct.find((s) => s.composerSlot === slot) ?? null;
}

/**
 * S2 (2026-12-05) · D19 (2026-12-06) — 선반이 실제로 그릴 항목(최대 개수로 자른 뒤).
 * 앱 각 칸(`StoresHomeCompositionSlotSection`)·어드민 미리보기·노출 순서 판정이 모두 이 함수 하나만 쓴다.
 * 최대 개수가 음수면 0개 (예전 칸별 `slice(0, max)` 는 음수일 때 끝에서 잘라 개수가 달랐다).
 */
export function homeShelfRenderableItems<K extends StoresHomeCompositionSlotKey>(
  slot: K,
  composition: StoresHomeFeedComposition,
  shelf: Pick<StoresHomeShelfResolvedConfig, "max">
): StoresHomeFeedComposition[K] {
  const items = composition[slot];
  const list = (Array.isArray(items) ? items : []) as StoresHomeFeedComposition[K];
  if (shelf.max == null) return list;
  return list.slice(0, Math.max(0, shelf.max)) as StoresHomeFeedComposition[K];
}

/** 선반이 실제로 그릴 항목 수 — `homeShelfRenderableItems` 의 개수 */
export function homeShelfRenderableCount(
  slot: StoresHomeCompositionSlotKey,
  composition: StoresHomeFeedComposition,
  shelf: Pick<StoresHomeShelfResolvedConfig, "max">
): number {
  return homeShelfRenderableItems(slot, composition, shelf).length;
}

/**
 * Enabled policy rows sorted by `order`.
 * 어드민 선반 설정이 있는 슬롯: `customerVisible`(켜짐 + 기간 안 + 사용 가능 선반) **이고**
 * 그릴 항목이 1개 이상일 때만 남는다. 빈 선반은 숨기고 어드민에 「앱에 안 나옴(데이터 없음)」
 * 으로 표시한다 (Owner 승인 2026-12-05 C-2 — 10-29 H-01 「제목·빈 상태」 대체).
 * 선반 설정이 없는 슬롯: 기존대로 빈 조합이면 제외.
 */
export function resolveOrderedVisibleHomeCompositionSlots(
  policy: readonly StoresCompositionSectionContract[],
  composition: StoresHomeFeedComposition,
  shelfProduct?: readonly StoresHomeShelfResolvedConfig[]
): StoresHomeCompositionSlotKey[] {
  const ordered = sortSectionsByPresentationOrder(filterEnabledCompositionSections(policy));
  const slots: StoresHomeCompositionSlotKey[] = [];
  const rest: StoresHomeCompositionSlotKey[] = [];
  for (const row of ordered) {
    if (!isHomeCompositionSlotKey(row.slot)) continue;
    const shelf = findShelfProduct(row.slot, shelfProduct);
    if (shelf) {
      if (!shelf.customerVisible) continue;
      if (homeShelfRenderableCount(row.slot, composition, shelf) <= 0) continue;
    } else if (!isHomeCompositionSlotVisible(row.slot, composition)) {
      continue;
    }
    if (row.slot === "slot6RestStores") {
      rest.push(row.slot);
      continue;
    }
    slots.push(row.slot);
  }
  return [...slots, ...rest];
}

/** First N visible sections render eagerly (LCP); remainder deferred. */
export const STORES_HOME_EAGER_COMPOSITION_SECTION_COUNT = 2;

export function splitHomeCompositionSlotsForRender(
  orderedVisibleSlots: readonly StoresHomeCompositionSlotKey[]
): {
  eagerSlots: StoresHomeCompositionSlotKey[];
  deferredSlots: StoresHomeCompositionSlotKey[];
} {
  return {
    eagerSlots: orderedVisibleSlots.slice(0, STORES_HOME_EAGER_COMPOSITION_SECTION_COUNT),
    deferredSlots: orderedVisibleSlots.slice(STORES_HOME_EAGER_COMPOSITION_SECTION_COUNT),
  };
}

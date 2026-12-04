/**
 * DETAIL spec routing — category profile first, then legacy meta fallback.
 * Presentation authority is TradeCompositionDetailSection, not MetaBlock if-trees.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import {
  hasExchangeMeta,
  hasJobsMeta,
  hasRealEstateMeta,
  hasRentCarMeta,
  hasUsedCarMeta,
} from "@/lib/posts/post-variant";
import type { TradeBehaviorContext } from "./behavior-adapters";
import { resolveTradeCompositionProfileId } from "./composition-seeds";
import type { TradeCompositionProfileId } from "./types";

export const REAL_ESTATE_HERO_SKIP_FIELD_IDS = [
  "building_name",
  "price",
  "deposit",
  "monthly",
] as const;

/**
 * 거래 상세 정보 칸에서 뺄 줄 — 위 큰 금액·구분 칩과 같은 내용 (읽기 감사 2026-12-05 결함 5·8).
 * - 부동산: 위 금액 요약에 있는 줄 (`REAL_ESTATE_HERO_SKIP_FIELD_IDS`).
 * - 구인: 그대로 (구인 머리글이 금액을 따로 그림).
 * - 그 밖: 위 금액 줄이 보이면 「가격」(렌터카 일 요금·환전 금액 포함)을 뺀다. 단 중고차 「삽니다」의 가격 줄은 「예산(이하)」 뜻이 있어 둔다(감사 C5).
 * - 중고차: 「삽니다/팝니다」(car_trade) — 위 칩과 같은 내용.
 */
export function resolveTradeDetailSpecSkipFieldIds(input: {
  profileId: TradeCompositionProfileId;
  heroShowsPrice: boolean;
  meta: Record<string, unknown> | null | undefined;
}): readonly string[] | undefined {
  if (input.profileId === "real-estate") return REAL_ESTATE_HERO_SKIP_FIELD_IDS;
  if (input.profileId === "jobs") return undefined;
  const isUsedCar = input.profileId === "used-car";
  const usedCarBuy = isUsedCar && input.meta?.car_trade === "buy";
  /** 가격 칸에 저장되는 줄 — 렌터카 일 요금(daily_price)·환전 금액(amount)도 위 금액 줄과 같은 값 (`field-library` storage column price) */
  const heroPriceFieldIds =
    input.profileId === "rent-car" ? ["price", "daily_price"] : input.profileId === "exchange" ? ["price", "amount"] : ["price"];
  return [...(input.heroShowsPrice && !usedCarBuy ? heroPriceFieldIds : []), ...(isUsedCar ? ["car_trade"] : [])];
}

export function resolveDetailSpecProfileId(input: {
  icon_key?: string | null;
  slug?: string | null;
  meta?: Record<string, unknown>;
}): TradeCompositionProfileId {
  const fromCategory =
    resolveTradeCompositionProfileId({ icon_key: input.icon_key, slug: input.slug }) ?? "general";
  const meta = input.meta ?? {};
  /** R6: rent-car before used-car — shared vehicle meta must not steal rental detail */
  if (fromCategory === "rent-car" || hasRentCarMeta(meta)) return "rent-car";
  if (fromCategory === "used-car" || hasUsedCarMeta(meta)) return "used-car";
  if (fromCategory !== "general") return fromCategory;
  if (hasExchangeMeta(meta)) return "exchange";
  if (hasJobsMeta(meta)) return "jobs";
  if (hasRealEstateMeta(meta)) return "real-estate";
  return "general";
}

export function detailSpecSectionTitleKey(profileId: TradeCompositionProfileId): MessageKey {
  if (profileId === "used-car") return "trade_112";
  if (profileId === "exchange") return "trade_132";
  if (profileId === "real-estate") return "ui_post_real_estate_info";
  if (profileId === "rent-car") return "cat_skin_rent_car";
  /**
   * 읽기 감사 2026-12-05 결함 6: 카테고리 분류 이름(「일반」 등)·「상품 설명」(아래 설명 칸과 같은 이름)을
   * 정보 칸 제목으로 쓰지 않는다 — 특수 프로필 밖은 모두 「상품 정보」.
   */
  return "trade_detail_item_info_section";
}

export function behaviorContextFromDetailMeta(meta: Record<string, unknown>): TradeBehaviorContext {
  const carTrade = meta.car_trade === "buy" || meta.car_trade === "sell" ? meta.car_trade : null;
  return {
    carTrade,
    dealType: String(meta.deal_type ?? "").trim() || null,
    listingKind: String(meta.listing_kind ?? "").trim() || null,
    workCategory: String(meta.work_category ?? "").trim() || null,
    exchangeDirection: String(meta.exchange_direction ?? "").trim() || null,
  };
}

export function defaultDetailSkipFieldIds(
  profileId: TradeCompositionProfileId,
  meta: Record<string, unknown>
): string[] {
  if (profileId === "exchange") {
    const direction = String(meta.exchange_direction ?? "sell").trim();
    return direction === "sell" ? ["seller_prep"] : [];
  }
  return [];
}

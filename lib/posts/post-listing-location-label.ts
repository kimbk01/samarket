import { getLocationLabel, getLocationLabelIfValid } from "@/lib/products/form-options";
import { resolveCanonicalToLegacyProductAlias } from "@/lib/trade/location/national/legacy-product-alias-canonical";
import { getTradeNationalLguDisplayNameById } from "@/lib/trade/location/national/lgu-display-by-id";
import {
  getTradeLguCityDef,
  resolveTradeLguCityFromInternal,
} from "@/lib/trade/location/trade-lgu-city-rollup";

/** 물품 글 `posts.region`·`posts.city`(앱 지역 ID) → 목록·상세와 동일 한 줄 라벨 (local Area) */
function formatPostListingLocationLine(
  region: string | null | undefined,
  city: string | null | undefined
): string | null {
  const r = (region ?? "").trim();
  const c = (city ?? "").trim();
  if (!r && !c) return null;
  if (r && c) {
    const v = getLocationLabelIfValid(r, c);
    if (v) return v;
    const loose = getLocationLabel(r, c).trim();
    if (loose) return loose;
  }
  if (r) {
    const one = getLocationLabel(r, c).trim();
    return one || r;
  }
  return null;
}

/**
 * TRADE CARD / LIST PUBLIC CITY SSOT
 *
 * 1. posts.trade_lgu_id → City/Municipality displayName
 * 2. region/city → trade-lgu-city-rollup Product City
 * 3. safe local Area line only if rollup impossible
 * NEVER meta.trade_meet_spot (listing City ≠ meet spot)
 */
export function resolveTradeListingPublicCityLabel(input: {
  tradeLguId?: string | null;
  region?: string | null;
  city?: string | null;
}): string | null {
  const tid = (input.tradeLguId ?? "").trim();
  if (tid) {
    const legacyAlias = resolveCanonicalToLegacyProductAlias(tid);
    if (legacyAlias) {
      const def = getTradeLguCityDef(legacyAlias);
      if (def?.displayName?.trim()) return def.displayName.trim();
    }
    const national = getTradeNationalLguDisplayNameById(tid);
    if (national) return national;
  }

  const rollup = resolveTradeLguCityFromInternal(input.region, input.city);
  if (rollup?.displayName?.trim()) return rollup.displayName.trim();

  return formatPostListingLocationLine(input.region, input.city);
}

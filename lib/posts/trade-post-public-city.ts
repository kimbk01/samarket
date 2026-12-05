/**
 * 거래 글(posts) 공개 지역(시) — 주소 단일 정의 2단계 공개 단계 (docs/audit/address-ssot-design-2026-12-06.md §5 · §8 마켓 D5).
 *
 * 글 시 코드(`trade_lgu_id`) → `formatAddress(record, "public")` (「City of Bacoor」 → 「Bacoor City」).
 * 코드 없는 예전 글만 예전 앱 지역 id(region·city)로 찾은 시 이름을 저장 글자로 넘긴다. 거래 희망 장소는 쓰지 않는다.
 * Client-safe.
 */
import { addressRecordFromRegion, formatAddress } from "@/lib/addresses/address-format";
import { resolveTradeListingPublicCityLabel } from "@/lib/posts/post-listing-location-label";

export function formatTradePostPublicCity(input: {
  tradeLguId?: string | null;
  region?: string | null;
  city?: string | null;
}): string | null {
  const tradeLguId = String(input.tradeLguId ?? "").trim() || null;
  const region = String(input.region ?? "").trim();
  const city = String(input.city ?? "").trim();
  const legacyCity = region || city ? resolveTradeListingPublicCityLabel({ region, city }) : null;
  return formatAddress(addressRecordFromRegion({ cityLguId: tradeLguId, cityText: legacyCity }), "public");
}

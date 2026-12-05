/**
 * 매장 행 지역 칸 해석 — 매장 지역 칸 두 형식(오너 폼·Google)을 같은 칸(시/군 LGU·바랑가이·도로)으로 푼다.
 * 화면 문장은 만들지 않는다 — 표시는 `lib/addresses/address-format.ts` (`formatAddress`) 하나 (주소 단일 정의 2단계).
 * 쓰는 곳: 매장 위치 칸 저장(`computeStoreLocationColumns`)·예전 매장 행 시 보충(`storeAddressRecord`)·글 지역 이름(`addLocationCities`).
 * Client-safe (서버 전용 LGU 데이터 미사용).
 */
import { resolveTradeLguCityFromInternal } from "@/lib/trade/location/trade-lgu-city-rollup";
import { REGIONS } from "@/lib/products/form-options";
import { addressCityName } from "@/lib/addresses/address-format";

export type AddressDisplayParts = {
  /** 주소 나라 — 없으면 필리핀. 한국(KR)은 도로명 한 줄이 시도·시/군/구를 이미 담는다 */
  country?: "PH" | "KR" | null;
  /** 가게·장소 이름 (Ra Cafe) */
  placeName?: string | null;
  /** 도로·번지 (Sct. Tuason Street) */
  street?: string | null;
  /** 바랑가이 (Diliman) */
  barangay?: string | null;
  /** 시/군 LGU id (PSGC 또는 거래 rollup id) */
  cityLguId?: string | null;
  /** 시/군 이름 글자 — LGU id 로 이름을 못 찾을 때만 */
  cityText?: string | null;
  /** 세부(호수·층·건물 안) */
  detail?: string | null;
  /** 구조 칸이 비어 있는 예전 행 — Google 한 줄 주소 */
  fallbackLine?: string | null;
};

function clean(v: string | null | undefined): string {
  const t = (v ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const lower = t.toLowerCase();
  if (lower === "null" || lower === "undefined") return "";
  return t;
}

const PROVINCE_OR_COUNTRY_RE =
  /^(metro\s*manila|kalakhang\s*maynila|ncr|national\s*capital\s*region|philippines|필리핀|republic\s+of\s+the\s+philippines|대한민국|south\s*korea|korea)$/i;

function sameToken(a: string, b: string): boolean {
  const k = (s: string) =>
    s
      .toLowerCase()
      .replace(/^(barangay|brgy\.?)\s+/i, "")
      .replace(/^city of\s+/i, "")
      .replace(/\s+city$/i, "")
      .replace(/[^a-z0-9가-힣ㄱ-ㅎㅏ-ㅣñ]+/gi, "");
  const ka = k(a);
  const kb = k(b);
  return Boolean(ka) && ka === kb;
}

function isStreetLike(s: string): boolean {
  return (
    /\b(st\.?|street|ave\.?|avenue|rd\.?|road|blvd\.?|boulevard|drive|dr\.?|lane|ln\.?|highway|hwy\.?|extension|ext\.?)\b/i.test(s) ||
    /^\d+[a-z]?\s+\S+/i.test(s) ||
    /\+/.test(s)
  );
}

type StoreLocationRow = {
  /** 주소 SSOT 3단계 칸 — 있으면 이 값이 기준 */
  barangay?: string | null;
  canonical_lgu_id?: string | null;
  region?: string | null;
  city?: string | null;
  district?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  formatted_address?: string | null;
  detail_address?: string | null;
};

function taxonomyPair(regionRaw: string, cityRaw: string): { regionId: string; cityId: string; cityName: string } | null {
  const region = REGIONS.find((r) => r.id === regionRaw) ?? REGIONS.find((r) => r.name === regionRaw);
  if (!region) return null;
  const city = region.cities.find((c) => c.id === cityRaw) ?? region.cities.find((c) => c.name === cityRaw);
  if (!city) return null;
  return { regionId: region.id, cityId: city.id, cityName: city.name };
}

/** 매장 주소에서 바랑가이 — Google 형식 「…, <바랑가이>, <시>, …」의 시 바로 앞 칸 */
function barangayBeforeCity(line: string, city: string): string | null {
  const segs = line
    .split(/[,\n]/)
    .map((x) => clean(x))
    .filter(Boolean);
  const idx = segs.findIndex((s) => sameToken(s, city));
  if (idx <= 0) return null;
  const prev = segs[idx - 1]!;
  if (isStreetLike(prev) || PROVINCE_OR_COUNTRY_RE.test(prev)) return null;
  return prev;
}

/**
 * 매장 행 → 표시 칸.
 * 매장 지역 칸은 두 형식이 섞여 있다(운영 확인 2026-11-09):
 *  - 오너 폼: region=「Quezon City」·city=「Diliman」(앱 동네 목록 이름/ID)
 *  - Google: region=「Metro Manila」(도)·city=「Quezon City」(시/군)
 * 둘 다 같은 ①②③ 결과가 나오게 여기서만 해석한다. (3단계에서 매장에 바랑가이·LGU 칸을 두면 이 해석은 없어진다)
 */
export function addressDisplayPartsFromStoreRow(row: StoreLocationRow | null | undefined): AddressDisplayParts | null {
  if (!row) return null;
  const region = clean(row.region);
  const cityRaw = clean(row.city);
  const line1 = clean(row.address_line1);
  const formatted = clean(row.formatted_address);
  const detail = clean(row.address_line2) || clean(row.detail_address) || null;

  let cityLguId: string | null = null;
  let cityText: string | null = null;
  let barangay: string | null = null;

  const tax = region && cityRaw ? taxonomyPair(region, cityRaw) : null;
  if (tax) {
    const lgu = resolveTradeLguCityFromInternal(tax.regionId, tax.cityId);
    cityLguId = lgu?.id ?? null;
    cityText = lgu?.displayName ?? null;
    const area = tax.cityName.includes("–") ? tax.cityName.split("–").pop()!.trim() : tax.cityName;
    if (!cityText || !sameToken(area, cityText)) barangay = area;
  } else {
    cityText = cityRaw || null;
  }
  if (cityText) {
    const fromText = barangayBeforeCity(formatted, cityText) ?? barangayBeforeCity(`${line1}, ${cityText}`, cityText);
    if (fromText) barangay = fromText;
  }

  /** 저장된 위치 칸(3단계)이 있으면 그것이 기준 — 글자 해석은 예전 매장 행에만 */
  const storedLgu = clean(row.canonical_lgu_id);
  const storedBrgy = clean(row.barangay);
  if (storedLgu) {
    cityLguId = storedLgu;
    cityText = addressCityName({ cityLguId: storedLgu, cityText }) ?? cityText;
  }
  if (storedBrgy) barangay = storedBrgy;

  const street = line1
    .split(",")
    .map((x) => clean(x))
    .filter((x) => x && !(barangay && sameToken(x, barangay)) && !(cityText && sameToken(x, cityText)) && !PROVINCE_OR_COUNTRY_RE.test(x))
    .join(", ");

  return {
    placeName: null,
    street: street || null,
    barangay,
    cityLguId,
    cityText,
    detail,
    fallbackLine: formatted || null,
  };
}

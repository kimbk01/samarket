/**
 * 주소 문장 함수 하나 — 주소 단일 정의 2단계 (docs/audit/address-ssot-design-2026-12-06.md §2·§5)
 *
 * 모든 화면이 `formatAddress(record, level)` 하나로 주소를 그린다. record = 나라 공통 칸(§2).
 *
 * | 단계    | 필리핀                                         | 한국                                   |
 * |---------|------------------------------------------------|----------------------------------------|
 * | public  | Quezon City                                    | 서울 강남구                            |
 * | area    | San Antonio, Pasig City                        | 강남구 역삼동                          |
 * | title   | 건물 > 도로 > 단지 > 바랑가이 > 시             | 건물명 > 도로명+번호                   |
 * | full    | ① 제목 ② 나머지 주소 ③ 세부                    | ① 제목 ② 도로명 주소 ③ 세부 (동, 건물) |
 * | oneLine | 세부, 건물, 도로, 단지, 바랑가이, 시            | 도로명 주소, 세부 (동, 건물)           |
 *
 * 규칙 (짐작하지 않음)
 * - 필리핀은 작은 것 → 큰 것(PHLPost). 도·우편번호는 빼기. 한국은 큰 것 → 작은 것(도로명주소법 시행령 제6조), 우편번호 표시 안 함.
 * - 바랑가이는 **코드(PSGC 목록 대조)가 있을 때만** 보인다 — 예전 행의 구역 이름(「Ortigas Center」)을 바랑가이로 그리지 않는다.
 * - 「Barangay」 단어는 붙이지 않는다(숫자 바랑가이만 「Barangay 176」 공식 이름 그대로).
 * - 시 이름은 코드에서만(코드 없는 예전 행만 저장 글자).
 * - 주소 글자는 고유 이름이라 번역하지 않는다.
 * - 찾아오는 길·배달 요청은 여기서 다루지 않는다(배달 화면이 주소 아래 따로).
 *
 * Client-safe (서버 전용 데이터 미사용).
 */
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { resolveTradeListingPublicCityLabel } from "@/lib/posts/post-listing-location-label";
import { formatLguPublicDisplayName } from "@/lib/trade/location/national/lgu-public-display-name";
import { isKrRegionId, krRegionDisplayName, krRegionShortName } from "@/lib/addresses/kr/kr-sigungu";

export type AddressCountry = "PH" | "KR";

/** 나라 공통 칸 (§2) — 회원 주소·매장 주소·주문 사본·글 지역이 모두 이 모양으로 들어온다 */
export type AddressRecord = {
  country: AddressCountry;
  /** 큰 지역 — Province / 시·도 (표시에는 한국 한 줄에서만 씀) */
  province?: string | null;
  /** 시 코드 — PSGC 10자리 또는 `KR:` + 5자리 */
  cityLguId?: string | null;
  /** 시 이름 글자 — 코드가 없는 예전 행만 */
  cityText?: string | null;
  /** 동네 — 필리핀 바랑가이 공식 이름 / 한국 법정동·읍·면 */
  barangay?: string | null;
  /** 필리핀 바랑가이 PSGC 코드 — 없으면 바랑가이를 그리지 않는다 */
  barangayCode?: string | null;
  /** 단지 — Subdivision / Village */
  neighborhood?: string | null;
  /** 도로 — 필리핀 번지+도로 / 한국 도로명 주소(시도 시군구 도로명 건물번호) */
  street?: string | null;
  /** 건물·장소 이름 */
  placeName?: string | null;
  /** 세부 — Unit / Floor / 동·층·호 */
  unit?: string | null;
  /** 구조 칸이 비어 있는 예전 행만 — 한 줄 원문 */
  legacyLine?: string | null;
};

export type AddressLevel = "public" | "area" | "title" | "full" | "oneLine";

export type AddressFullLines = {
  /** ① 굵은 줄 */
  title: string | null;
  /** ② 나머지 주소 */
  address: string | null;
  /** ③ 세부(한국은 「세부 (동, 건물)」) */
  detail: string | null;
};

function clean(v: string | null | undefined): string {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const lower = t.toLowerCase();
  if (lower === "null" || lower === "undefined") return "";
  return t;
}

const PROVINCE_OR_COUNTRY_RE =
  /^(metro\s*manila|kalakhang\s*maynila|ncr|national\s*capital\s*region|philippines|필리핀|republic\s+of\s+the\s+philippines|대한민국|south\s*korea|korea)$/i;
const COUNTRY_EDGE_RE = /^(필리핀|philippines|the\s+philippines|republic\s+of\s+the\s+philippines|대한민국)\s+/i;
const COUNTRY_TAIL_RE = /\s+(필리핀|philippines|대한민국)$/i;
const POSTAL_ONLY_RE = /^\d{4,5}(\s+(metro\s*manila|kalakhang\s*maynila|ncr|national\s*capital\s*region))?$/i;

function key(s: string): string {
  return s
    .toLowerCase()
    .replace(/^(barangay|brgy\.?)\s+/i, "")
    .replace(/^city of\s+/i, "")
    .replace(/\s+city$/i, "")
    .replace(/[^a-z0-9가-힣ñ]+/gi, "");
}

function same(a: string, b: string): boolean {
  const ka = key(a);
  return Boolean(ka) && ka === key(b);
}

/** 시 이름 — 코드 우선(거래·모임과 같은 이름), 없으면 저장 글자 */
export function addressCityName(r: Pick<AddressRecord, "cityLguId" | "cityText">): string | null {
  const id = clean(r.cityLguId);
  if (isKrRegionId(id)) return krRegionDisplayName(id) ?? (clean(r.cityText) || null);
  if (id) {
    const byId = resolveTradeListingPublicCityLabel({ tradeLguId: id });
    if (byId) return formatLguPublicDisplayName(byId);
  }
  const text = clean(r.cityText);
  if (!text || PROVINCE_OR_COUNTRY_RE.test(text) || /^(barangay|brgy\.?)\b/i.test(text) || /^동네$/.test(text)) return null;
  return text;
}

function phBarangay(r: AddressRecord): string {
  /** 코드가 있으면 이름은 PSGC 공식 이름(서버가 목록에서 넣음) — 그대로 */
  return clean(r.barangayCode) ? clean(r.barangay) : "";
}

/** 한국 도로명 주소에서 시도·시군구를 뗀 「도로명 건물번호」 */
function krRoadOnly(street: string): string {
  const tokens = street.split(" ").filter(Boolean);
  const idx = tokens.findIndex((t) => /(로|길)$/.test(t) || /(로|길)\d/.test(t));
  return idx > 0 ? tokens.slice(idx).join(" ") : street;
}

function legacySegments(r: AddressRecord): string[] {
  return clean(r.legacyLine)
    .split(/[,\n]/)
    .map((x) => x.trim().replace(COUNTRY_EDGE_RE, "").replace(COUNTRY_TAIL_RE, "").trim())
    .filter((x) => x && !PROVINCE_OR_COUNTRY_RE.test(x) && !POSTAL_ONLY_RE.test(x));
}

function pushUnique(out: string[], raw: string | null | undefined, avoid: string[] = []): void {
  const t = clean(raw);
  if (!t) return;
  if (out.some((s) => same(s, t))) return;
  if (avoid.some((s) => s && same(s, t))) return;
  out.push(t);
}

/** 필리핀 — 작은 것 → 큰 것 칸 목록 (세부 제외) */
function phParts(r: AddressRecord): string[] {
  const unit = clean(r.unit);
  const city = addressCityName(r);
  const out: string[] = [];
  pushUnique(out, r.placeName, [unit]);
  /**
   * 도로 칸이 비어 있는 예전 행 — 건물·단지 칸만 있어도 도로는 한 줄 원문에만 있다(재감사 2026-12-06 중간 1).
   * 원문 조각을 쓰되 세부·시·코드 없는 바랑가이 이름은 뺀다(바랑가이는 코드가 있을 때만 그린다).
   */
  const uncodedBrgy = phBarangay(r) ? "" : clean(r.barangay);
  if (!clean(r.street) && clean(r.legacyLine)) {
    for (const s of legacySegments(r)) pushUnique(out, s, [unit, city ?? "", clean(r.cityText), uncodedBrgy]);
  } else {
    pushUnique(out, r.street, [unit]);
  }
  pushUnique(out, r.neighborhood, [unit]);
  pushUnique(out, phBarangay(r), [unit]);
  pushUnique(out, city);
  return out;
}

function krDongBuilding(r: AddressRecord): string {
  const inside = [clean(r.barangay), clean(r.placeName)].filter(Boolean);
  return inside.length ? `(${inside.join(", ")})` : "";
}

function krStreet(r: AddressRecord): string {
  return clean(r.street) || legacySegments(r).join(", ");
}

function formatPublic(r: AddressRecord): string | null {
  return addressCityName(r);
}

function formatArea(r: AddressRecord): string | null {
  if (r.country === "KR") {
    const sgg = krRegionShortName(r.cityLguId) ?? addressCityName(r);
    return [sgg, clean(r.barangay)].filter(Boolean).join(" ") || null;
  }
  const city = addressCityName(r);
  const brgy = phBarangay(r);
  const out: string[] = [];
  if (brgy && !(city && same(brgy, city))) out.push(brgy);
  if (city) out.push(city);
  return out.join(", ") || null;
}

function formatFull(r: AddressRecord): AddressFullLines {
  const unit = clean(r.unit) || null;
  if (r.country === "KR") {
    const street = krStreet(r);
    const title = clean(r.placeName) || (street ? krRoadOnly(street) : "") || addressCityName(r) || null;
    const dongBuilding = krDongBuilding(r);
    const detail = [unit, dongBuilding].filter(Boolean).join(" ") || null;
    return { title, address: street || null, detail };
  }
  const parts = phParts(r);
  const [title, ...rest] = parts;
  return { title: title ?? null, address: rest.join(", ") || null, detail: unit };
}

function formatOneLine(r: AddressRecord): string | null {
  const unit = clean(r.unit);
  if (r.country === "KR") {
    const street = krStreet(r);
    const head = [street, unit].filter(Boolean).join(", ");
    const tail = krDongBuilding(r);
    return [head, tail].filter(Boolean).join(" ") || addressCityName(r);
  }
  return [unit, ...phParts(r)].filter(Boolean).join(", ") || null;
}

export function formatAddress(r: AddressRecord | null | undefined, level: "full"): AddressFullLines;
export function formatAddress(r: AddressRecord | null | undefined, level: Exclude<AddressLevel, "full">): string | null;
export function formatAddress(
  r: AddressRecord | null | undefined,
  level: AddressLevel,
): string | null | AddressFullLines {
  if (level === "full") return r ? formatFull(r) : { title: null, address: null, detail: null };
  if (!r) return null;
  switch (level) {
    case "public":
      return formatPublic(r);
    case "area":
      return formatArea(r);
    case "title":
      return formatFull(r).title;
    case "oneLine":
      return formatOneLine(r);
  }
}

/** 전체 단계를 줄 목록으로(빈 줄 제외) — 복사·확인 창 */
export function formatAddressFullText(r: AddressRecord | null | undefined): string {
  const f = formatAddress(r, "full");
  return [f.title, f.address, f.detail].filter(Boolean).join("\n");
}

/* ───────── 입력 어댑터 — 저장 모양 → record ───────── */

function countryOf(v: string | null | undefined): AddressCountry {
  return clean(v).toUpperCase() === "KR" ? "KR" : "PH";
}

/** 저장된 building_name 이 실제 장소 이름일 때만 (도로와 같거나 나라·지역이면 제외) */
function storedPlaceName(buildingName: string | null | undefined, street: string | null | undefined): string | null {
  const b = clean(buildingName);
  if (!b) return null;
  const s = clean(street);
  if (s && same(b, s)) return null;
  if (/^(unnamed road|philippines|필리핀|metro manila)$/i.test(b)) return null;
  return b;
}

/** 회원 주소 → record */
export function addressRecordFromUser(
  a: Pick<
    UserAddressDTO,
    | "countryCode"
    | "province"
    | "canonicalLguId"
    | "cityMunicipality"
    | "barangay"
    | "neighborhoodName"
    | "streetAddress"
    | "buildingName"
    | "unitFloorRoom"
    | "detailAddress"
    | "formattedAddress"
    | "fullAddress"
    | "roadAddress"
  > & { barangayCode?: string | null; locationCityMunicipality?: string | null } | null | undefined,
): AddressRecord | null {
  if (!a) return null;
  return {
    country: countryOf(a.countryCode),
    province: clean(a.province) || null,
    cityLguId: clean(a.canonicalLguId) || null,
    cityText: clean(a.cityMunicipality) || clean(a.locationCityMunicipality) || null,
    barangay: clean(a.barangay) || null,
    barangayCode: clean(a.barangayCode) || null,
    neighborhood: countryOf(a.countryCode) === "KR" ? null : clean(a.neighborhoodName) || null,
    street: clean(a.streetAddress) || null,
    placeName: storedPlaceName(a.buildingName, a.streetAddress),
    unit: clean(a.unitFloorRoom) || clean(a.detailAddress) || null,
    legacyLine: clean(a.formattedAddress) || clean(a.fullAddress) || clean(a.roadAddress) || null,
  };
}

/** 매장 행 → record (매장 정보 칸: 저장 위치 칸이 기준, 구조 칸이 없으면 한 줄 원문) */
export function addressRecordFromStore(
  row: {
    country_code?: string | null;
    canonical_lgu_id?: string | null;
    barangay?: string | null;
    barangay_code?: string | null;
    city?: string | null;
    region?: string | null;
    address_line1?: string | null;
    address_line2?: string | null;
    detail_address?: string | null;
    formatted_address?: string | null;
    building_name?: string | null;
  } | null | undefined,
): AddressRecord | null {
  if (!row) return null;
  const lgu = clean(row.canonical_lgu_id) || null;
  const cityText = lgu ? null : clean(row.city) || null;
  const barangay = clean(row.barangay) || null;
  const street = clean(row.address_line1)
    .split(",")
    .map((x) => clean(x))
    .filter(
      (x) =>
        x &&
        !(barangay && same(x, barangay)) &&
        !(cityText && same(x, cityText)) &&
        !(lgu && same(x, addressCityName({ cityLguId: lgu }) ?? "")) &&
        !PROVINCE_OR_COUNTRY_RE.test(x) &&
        !POSTAL_ONLY_RE.test(x),
    )
    .join(", ");
  return {
    country: countryOf(row.country_code),
    cityLguId: lgu,
    cityText,
    barangay,
    barangayCode: clean(row.barangay_code) || null,
    street: street || null,
    placeName: clean(row.building_name) || null,
    unit: clean(row.address_line2) || clean(row.detail_address) || null,
    legacyLine: street ? null : clean(row.formatted_address) || null,
  };
}

/** 주문 배달 주소 사본 → record (칸별 사본이 있으면 그것, 없으면 예전 한 줄) */
export function addressRecordFromOrder(
  o: {
    delivery_country_code?: string | null;
    delivery_lgu_id?: string | null;
    delivery_city_name?: string | null;
    delivery_barangay?: string | null;
    delivery_barangay_code?: string | null;
    delivery_street?: string | null;
    delivery_place_name?: string | null;
    delivery_detail_address?: string | null;
    delivery_address_detail?: string | null;
    delivery_address_summary?: string | null;
  } | null | undefined,
): AddressRecord | null {
  if (!o) return null;
  const street = clean(o.delivery_street) || null;
  return {
    /** 운영 주문 표에는 나라 칸이 없다 — 시 코드(`KR:` 시군구)로 판정 */
    country: clean(o.delivery_country_code) ? countryOf(o.delivery_country_code) : isKrRegionId(clean(o.delivery_lgu_id)) ? "KR" : "PH",
    cityLguId: clean(o.delivery_lgu_id) || null,
    cityText: clean(o.delivery_city_name) || null,
    barangay: clean(o.delivery_barangay) || null,
    barangayCode: clean(o.delivery_barangay_code) || null,
    street,
    placeName: clean(o.delivery_place_name) || null,
    /** 화면이 쓰던 세부 = 결제 칸(`delivery_address_detail`, 호수 우선) — 예전 주문의 `delivery_detail_address` 는 회원 주소 세부 원문 */
    unit: clean(o.delivery_address_detail) || clean(o.delivery_detail_address) || null,
    legacyLine: street ? null : clean(o.delivery_address_summary) || null,
  };
}

/** 글·모임·프로필 지역 → record (공개 단계 전용: 시 코드, 없으면 저장 글자) */
export function addressRecordFromRegion(r: {
  cityLguId?: string | null;
  cityText?: string | null;
}): AddressRecord {
  const id = clean(r.cityLguId) || null;
  return { country: isKrRegionId(id) ? "KR" : "PH", cityLguId: id, cityText: clean(r.cityText) || null };
}

/**
 * Google Place Details `address_components` → `user_addresses` PH 필드 매핑 (감사 요약).
 *
 * | Google `types` (우선순) | DB 컬럼 | 비고 |
 * |-------------------------|---------|------|
 * | `sublocality_level_2` | `barangay` 후보 | 서버가 PSGC 목록과 대조해 1곳일 때만 확정 (level_1 = 구역 이름, 쓰지 않음) |
 * | `locality`, `administrative_area_level_2` (보조) | `city_municipality` | locality 우선 |
 * | `administrative_area_level_1` | `province` | NCR·Metro Manila 등 |
 * | `route` + `street_number` | `street_address` (한 줄) | 번지+도로 |
 * | `premise`, `point_of_interest`, `establishment` | 보조 헤드라인 | `name`과 함께 landmark 후보 |
 * | `formatted_address` (원문) | `formatted_address` | 저장용 스냅샷 — UI 표시는 `ph-address-display` |
 * | Place `name` | `building_name` / 헤드라인 | 콘도·몰·단지명 |
 * | 사용자 입력 | `detail_address`, `landmark`, `delivery_note` | Place에서 오지 않음 |
 */

export type PhGooglePlaceParsed = {
  barangay: string | null;
  cityMunicipality: string | null;
  province: string | null;
  neighborhood: string | null;
  /** street_number + route */
  routeLine: string | null;
  /** POI / 건물 / 단지 상단명 */
  buildingOrPlaceHeadline: string | null;
};

function pickLongName(
  components: google.maps.GeocoderAddressComponent[] | undefined,
  type: string
): string | null {
  if (!components?.length) return null;
  for (const c of components) {
    if (c.types?.includes(type) && c.long_name?.trim()) {
      return c.long_name.trim();
    }
  }
  return null;
}

function pickFirstOfTypes(
  components: google.maps.GeocoderAddressComponent[] | undefined,
  types: readonly string[]
): string | null {
  for (const t of types) {
    const v = pickLongName(components, t);
    if (v) return v;
  }
  return null;
}

/**
 * 레거시 `PlacesService#getDetails` 의 `PlaceResult` 에서 필리핀형 구조 필드를 추출한다.
 */
/** 필리핀 지역(Region) 이름 — Google aal1. Metro Manila 는 도처럼 그대로 쓴다. */
const PH_REGION_RE =
  /^(ilocos( region)?|cagayan valley|central luzon|calabarzon|mimaropa|bicol( region)?|western visayas|central visayas|eastern visayas|zamboanga peninsula|northern mindanao|davao( region)?|soccsksargen|caraga|cordillera administrative region|car|bangsamoro.*|barmm|negros island region|region [ivx0-9]+[ab]?)$/i;
const PH_NCR_RE = /^(metro\s*manila|ncr|national\s*capital\s*region|kalakhang\s*maynila)$/i;

export function parsePhFromGooglePlaceResult(
  place: google.maps.places.PlaceResult | null | undefined
): PhGooglePlaceParsed {
  const ac = place?.address_components;
  /**
   * 필리핀 Google 구성: aal1 = 지역(Region, 예: Calabarzon·Central Luzon·Metro Manila), aal2 = 도(Province, 예: Cavite).
   * 도 칸에는 실제 도(aal2)를 넣는다 — 지역 이름이 들어가면 같은 이름 시/군을 LGU 로 확정하지 못한다(2026-11-09 감사: Bacoor·Tagaytay 등).
   * aal2 가 없거나 「…District」면 aal1(예: Metro Manila).
   */
  const aal1 = pickLongName(ac, "administrative_area_level_1");
  const aal2 = pickLongName(ac, "administrative_area_level_2");
  const aal2IsProvince = Boolean(aal2?.trim()) && !/\bdistrict\b/i.test(aal2 ?? "") && !PH_NCR_RE.test(aal2 ?? "");
  const province = aal2IsProvince && aal1 && PH_REGION_RE.test(aal1) ? aal2 : aal1;
  /** 시/군 = locality, 없으면 aal3(시/군). aal2(도)는 시/군으로 쓰지 않는다(도 이름이 시/군 칸에 들어가던 결함). */
  const cityMunicipality = pickLongName(ac, "locality") || pickLongName(ac, "administrative_area_level_3");
  /**
   * 바랑가이 = sublocality_level_2 만 (주소 단일 정의 0단계 실측 2026-12-06).
   * 필리핀 구글 level_1 은 Ortigas Center·Diliman·Cubao·Clark Freeport·Talomo 같은 구역 이름이라 바랑가이로 쓰지 않는다
   * (예전: level_1 을 먼저 집어 바랑가이 칸에 구역 이름이 저장됨 — 감사 P1). 확정은 서버가 PSGC 목록과 대조해서만.
   */
  const barangay = pickLongName(ac, "sublocality_level_2");
  const neighborhood = pickLongName(ac, "neighborhood");

  const streetNumber = pickLongName(ac, "street_number");
  const route = pickLongName(ac, "route");
  const routeLine = [streetNumber, route].filter(Boolean).join(" ").trim() || route || null;

  const premise = pickFirstOfTypes(ac, ["premise", "point_of_interest", "establishment"] as const);
  const name = (place?.name ?? "").trim() || null;
  const buildingOrPlaceHeadline = name || premise || null;

  let city = cityMunicipality?.trim() || null;
  // Never promote province / NCR / barangay into city_municipality.
  if (city && /^(metro\s*manila|ncr|national\s*capital\s*region|philippines)$/i.test(city)) {
    city = null;
  }
  if (city && barangay && city.toLowerCase() === barangay.toLowerCase()) {
    city = null;
  }
  if (city && /^(barangay|brgy\.?)\b/i.test(city)) {
    city = null;
  }

  return {
    barangay,
    cityMunicipality: city,
    province: province?.trim() || null,
    neighborhood: neighborhood?.trim() || null,
    routeLine: routeLine?.trim() || null,
    buildingOrPlaceHeadline: buildingOrPlaceHeadline?.trim() || null,
  };
}

/**
 * 바랑가이·Manila 구역 후보 — 서버(`normalizeAddressWrite`)가 PSGC 목록과 대조한다.
 * 여러 결과(핀 역지오코딩 앞 결과들)를 넣으면 모든 level_2 를 모은다 — 서버는 가리키는 곳이 1곳일 때만 확정.
 */
export function phLocalityCandidatesFromComponents(
  componentLists: ReadonlyArray<readonly google.maps.GeocoderAddressComponent[] | null | undefined>,
): { barangayCandidates: string[]; areaCandidates: string[] } {
  const brgy = new Set<string>();
  const area = new Set<string>();
  for (const list of componentLists) {
    for (const c of list ?? []) {
      const name = (c.long_name ?? "").replace(/\s+/g, " ").trim();
      if (!name) continue;
      if (c.types?.includes("sublocality_level_2")) brgy.add(name);
      if (c.types?.includes("sublocality_level_1")) area.add(name);
    }
  }
  return { barangayCandidates: [...brgy].slice(0, 8), areaCandidates: [...area].slice(0, 8) };
}

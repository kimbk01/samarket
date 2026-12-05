import { addressDisplayPartsFromStoreRow } from "@/lib/addresses/address-display-levels";
import { addressCityName, addressRecordFromStore, formatAddress, type AddressRecord } from "@/lib/addresses/address-format";

type StoreLocationParts = {
  /** 주소 SSOT 3단계 칸 — 있으면 기준 */
  barangay?: string | null;
  /** 주소 단일 정의 2단계 — PSGC 바랑가이 코드(있을 때만 바랑가이를 그림) */
  barangay_code?: string | null;
  country_code?: string | null;
  building_name?: string | null;
  canonical_lgu_id?: string | null;
  district?: string | null;
  city?: string | null;
  region?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  formatted_address?: string | null;
  detail_address?: string | null;
};

/**
 * 매장 행 → 주소 record (주소 단일 정의 2단계 · 설계 §2 「매장도 같은 칸」).
 * `addressRecordFromStore` 그대로 쓰되, 시 코드(`canonical_lgu_id`)가 없는 예전 매장 행만
 * 지역 칸 두 형식(오너 폼 region=시·city=동네 / Google region=도·city=시)에서 **시(코드 또는 이름)만** 보충한다.
 * 바랑가이는 코드가 없으므로 그리지 않는다(지역 단계 = 시만).
 */
export function storeAddressRecord(parts: StoreLocationParts | null | undefined): AddressRecord | null {
  if (!parts) return null;
  const record = addressRecordFromStore(parts);
  if (!record || record.cityLguId) return record;
  const legacy = addressDisplayPartsFromStoreRow(parts);
  if (!legacy) return record;
  /** 예전 해석의 시 id 는 PSGC(숫자)·`KR:` 일 때만 코드로 — 앱 동네 목록 slug(「quezon-city」)는 시 이름 글자로만 */
  const legacyLgu = (legacy.cityLguId ?? "").trim();
  const lguIsCode = /^\d{9,10}$/.test(legacyLgu) || legacyLgu.startsWith("KR:");
  const cityLguId = lguIsCode ? legacyLgu : null;
  const cityText = legacy.cityText ?? record.cityText ?? null;
  /** 예전 형식(region=시) 행은 도로 문장 안에 시 조각이 남아 있다 — 시를 따로 붙이므로 도로에서 뺀다(재감사 2026-12-06 낮음 2) */
  const cityName = addressCityName({ cityLguId, cityText }) ?? "";
  const norm = (x: string) => x.toLowerCase().replace(/^city of\s+/, "").replace(/\s+city$/, "").replace(/[^a-z0-9ñ]+/g, "");
  const street = (record.street ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && !(cityName && norm(x) === norm(cityName)) && !(cityText && norm(x) === norm(cityText)))
    .join(", ");
  return { ...record, cityLguId, cityText, street: street || null };
}

/**
 * 사장님 매장 주소 입력칸 초기값 — 주소 칸 정의(§2) 그대로: 도로 = record.street, 세부 = record.unit.
 * (표시 문장이 아니라 입력칸 값이라 문장 함수를 거치지 않는다 — 시·바랑가이는 위치 선택 칸이 따로 가진다)
 */
export function storeAddressEditFields(parts: StoreLocationParts | null | undefined): { street: string; detail: string } {
  const record = addressRecordFromStore(parts);
  return { street: record?.street ?? "", detail: record?.unit ?? "" };
}

/**
 * 매장 픽업·주문 영수증 주소 줄 — 전체 단계 3줄(① 제목 ② 나머지 주소 ③ 세부), 빈 줄 제외.
 * 주문 응답의 `store_pickup_address_lines`(문자열 배열) 계약을 그대로 유지한다.
 */
export function storeFullAddressLines(parts: StoreLocationParts | null | undefined): string[] {
  const f = formatAddress(storeAddressRecord(parts), "full");
  return [f.title, f.address, f.detail].filter((x): x is string => Boolean(x));
}

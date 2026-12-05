/**
 * 주소 저장 서버 단일 정리 — 주소 단일 정의 1단계 (docs/audit/address-ssot-design-2026-12-06.md §3-2·§4)
 *
 * 회원 저장(POST/PATCH /api/me/addresses)·관리자 회원 만들기·매장 연결 주소가 모두 `createUserAddress` /
 * `updateUserAddress` 를 지나고, 그 안에서 이 함수 하나로 나라·세부·바랑가이·정밀도·우편번호를 정한다.
 *
 * 짐작하지 않는다
 * - 바랑가이: 사용자가 고른 코드(그 시 목록에 있어야 함) 또는 구글 level_2 후보가 목록에서 정확히 1곳일 때만.
 *   그 밖에는 바랑가이 글자·코드를 비운다(예전처럼 구역 이름 「Ortigas Center」를 바랑가이로 저장하지 않음).
 * - 매장 연결 행(labelType=shop)은 매장 행의 바랑가이 글자를 후보로 쓴다(사장님이 입력한 칸).
 */
import type { UserAddressPrecision, UserAddressWritePayload } from "@/lib/addresses/user-address-types";
import { isKoreaLatLng } from "@/lib/addresses/kr/kr-sigungu";
import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import {
  MANILA_LGU_ID,
  findManilaSubmunicipality,
  findPhBarangayInCity,
  matchManilaSubmunicipality,
  matchPhBarangay,
} from "@/lib/addresses/ph-barangay-registry.server";

export const ADDRESS_WRITE_ERRORS = {
  country_unsupported: "country_unsupported",
  country_location_mismatch: "country_location_mismatch",
  unit_invalid: "unit_invalid",
  barangay_invalid: "barangay_invalid",
} as const;

/** 필리핀 영역(대략 경계 상자) — 나라와 좌표가 어긋난 저장만 막는다 */
export function isPhilippinesLatLng(lat: number, lng: number): boolean {
  return lat >= 4.5 && lat <= 21.5 && lng >= 116 && lng <= 127;
}

/** 한글 자음·모음만(「ㄷㄷ」「ㅇㅇ」)으로 된 세부 주소 — 운영 10건. 숫자만(「2222」)은 실제 호수일 수 있어 받는다 */
export function isJamoOnlyUnit(value: string): boolean {
  const s = value.replace(/\s+/g, "");
  return s.length > 0 && /^[ㄱ-ㆎ]+$/.test(s);
}

function clean(v: string | null | undefined): string {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

function cleanList(v: readonly (string | null | undefined)[] | undefined): string[] {
  return (v ?? []).map((x) => clean(x)).filter(Boolean);
}

/**
 * 정밀도 — 건물(건물·장소 이름 있음, 이름이 있으면 장소 id 도 있어야 저장됨) / 도로 / 지역(시·지방만).
 * 장소 id 만으로는 건물로 보지 않는다(「Pasig City」 같은 시 자체 장소도 id 가 있음 — 시안 ④).
 */
export function judgeAddressPrecision(p: {
  buildingName?: string | null;
  streetAddress?: string | null;
}): UserAddressPrecision {
  if (clean(p.buildingName)) return "premise";
  if (clean(p.streetAddress)) return "street";
  return "area";
}

export type NormalizeAddressWriteInput = {
  /** 저장될 값 전체(수정이면 기존 행 + 이번 입력) */
  full: UserAddressWritePayload;
  /** 이번 요청에 실제로 온 값 */
  incoming: Partial<UserAddressWritePayload>;
  /** 서버가 정한 시 코드 */
  lguId: string | null;
  /** 위치(핀·장소·도로)가 바뀌는 저장인지 — 수정에서 이름·대표만 바꾸면 false */
  locationChanged: boolean;
  /** 핀(좌표)·나라가 바뀌었는지 — 없으면 locationChanged 와 같음. false 면 바랑가이는 입력이 있을 때만 다시 정한다 */
  pinMoved?: boolean;
};

/**
 * 반환값은 저장에 덮어쓸 칸만. 오류는 Error(code) 로 던진다.
 */
export function normalizeAddressWrite(input: NormalizeAddressWriteInput): Partial<UserAddressWritePayload> {
  const { full, incoming, lguId, locationChanged } = input;
  const pinMoved = input.pinMoved ?? locationChanged;
  const out: Partial<UserAddressWritePayload> = {};

  const country = clean(full.countryCode || "PH").toUpperCase();
  if (country !== "PH" && country !== "KR") throw new Error(ADDRESS_WRITE_ERRORS.country_unsupported);
  out.countryCode = country;
  out.countryName = country === "KR" ? "South Korea" : "Philippines";

  const lat = full.latitude;
  const lng = full.longitude;
  if (locationChanged && lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
    const inside = country === "KR" ? isKoreaLatLng(lat, lng) : isPhilippinesLatLng(lat, lng);
    if (!inside) throw new Error(ADDRESS_WRITE_ERRORS.country_location_mismatch);
  }

  /** 세부 주소는 한 값 — unit_floor_room 과 detail_address 를 같게 (읽는 곳 정리 뒤 detail_address 삭제) */
  if (incoming.unitFloorRoom !== undefined || incoming.detailAddress !== undefined) {
    const unit = clean(incoming.unitFloorRoom ?? incoming.detailAddress);
    if (unit && isJamoOnlyUnit(unit)) throw new Error(ADDRESS_WRITE_ERRORS.unit_invalid);
    out.unitFloorRoom = unit || null;
    out.detailAddress = unit || null;
  }

  const barangayInput =
    incoming.barangayCode !== undefined ||
    incoming.barangayCandidates !== undefined ||
    incoming.areaCandidates !== undefined ||
    incoming.submunicipalityCode !== undefined;

  if (country === "KR") {
    out.barangayCode = null;
    out.submunicipalityCode = null;
    /** 한국 주소는 배달에 쓰지 않는다 (설계 §3-2 8번) */
    out.useForDelivery = false;
    if (locationChanged || incoming.postalCode !== undefined) {
      const postal = clean(full.postalCode).replace(/\D/g, "");
      out.postalCode = /^\d{5}$/.test(postal) ? postal : null;
    }
  } else {
    out.postalCode = null;
    if (pinMoved || barangayInput) {
      Object.assign(out, resolvePhBarangayFields({ full, incoming, lguId }));
    }
  }

  /**
   * 한 줄 사본 (설계 §3-2-7) — 구글 원문 대신 문장 함수 한 줄을 세 열에 같은 값으로.
   * 위치·세부·바랑가이가 바뀌는 저장에서만 다시 만든다(이름·대표만 바꾸면 그대로).
   */
  if (locationChanged || out.unitFloorRoom !== undefined || out.barangayCode !== undefined) {
    const merged = { ...full, ...out };
    const line = formatAddress(
      addressRecordFromUser({
        countryCode: merged.countryCode ?? "PH",
        province: merged.province ?? null,
        canonicalLguId: lguId,
        cityMunicipality: merged.cityMunicipality ?? null,
        barangay: merged.barangay ?? null,
        barangayCode: merged.barangayCode ?? null,
        neighborhoodName: merged.neighborhoodName ?? null,
        streetAddress: merged.streetAddress ?? null,
        buildingName: merged.buildingName ?? null,
        unitFloorRoom: merged.unitFloorRoom ?? null,
        detailAddress: merged.detailAddress ?? null,
        formattedAddress: full.formattedAddress ?? null,
        fullAddress: full.fullAddress ?? null,
        roadAddress: full.roadAddress ?? null,
      }),
      "oneLine",
    );
    if (line) {
      out.formattedAddress = line;
      out.roadAddress = line;
      out.fullAddress = line;
    }
  }

  if (locationChanged) {
    out.precision = judgeAddressPrecision({
      buildingName: full.buildingName,
      streetAddress: full.streetAddress,
    });
  }
  return out;
}

function resolvePhBarangayFields(args: {
  full: UserAddressWritePayload;
  incoming: Partial<UserAddressWritePayload>;
  lguId: string | null;
}): Partial<UserAddressWritePayload> {
  const { full, incoming, lguId } = args;
  const empty = { barangay: null, barangayCode: null, submunicipalityCode: null } as const;
  const chosen = clean(incoming.barangayCode);
  const isManila = lguId === MANILA_LGU_ID;

  if (chosen) {
    const b = findPhBarangayInCity(lguId, chosen);
    if (!b) throw new Error(ADDRESS_WRITE_ERRORS.barangay_invalid);
    return { barangay: b.name, barangayCode: b.code, submunicipalityCode: b.submunicipalityCode };
  }

  const candidates =
    incoming.barangayCandidates !== undefined
      ? cleanList(incoming.barangayCandidates)
      : full.labelType === "shop"
        ? cleanList([full.barangay])
        : [];
  const match = matchPhBarangay(lguId, candidates);
  if (match.kind === "matched") {
    return {
      barangay: match.barangay.name,
      barangayCode: match.barangay.code,
      submunicipalityCode: match.barangay.submunicipalityCode,
    };
  }

  if (!isManila) return { ...empty };
  const subChosen = findManilaSubmunicipality(incoming.submunicipalityCode);
  const sub = subChosen ?? matchManilaSubmunicipality(cleanList(incoming.areaCandidates));
  return { ...empty, submunicipalityCode: sub?.code ?? null };
}

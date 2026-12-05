import { describe, expect, it } from "vitest";
import { addressRecordFromUser, formatAddress, formatAddressFullText } from "@/lib/addresses/address-format";
import { addressRecordFromDraft } from "@/lib/addresses/address-record-from-draft";
import type { CanonicalAddressDraft } from "@/lib/addresses/canonical-address-draft";
import { formatTradeMeetSpotDisplayLine } from "@/lib/map/resolve-trade-meet-spot-display-line";

function draft(over: Partial<CanonicalAddressDraft>): CanonicalAddressDraft {
  return {
    latitude: 14.58,
    longitude: 121.06,
    placeId: null,
    placeName: null,
    placeTypes: [],
    streetNumber: null,
    route: null,
    streetAddress: null,
    barangay: null,
    cityMunicipality: null,
    province: null,
    postalCode: null,
    neighborhoodName: null,
    formattedAddress: null,
    identitySource: "address_only",
    samePlaceAsPreferred: false,
    ...over,
  };
}

describe("주소 단일 정의 2단계 — 작성 중 주소 → record (지도 확인·저장 요약)", () => {
  const condo = draft({
    placeName: "Aic Grande Tower",
    streetAddress: "35 Garnet Rd",
    barangay: "San Antonio",
    cityMunicipality: "Pasig City",
    province: "Metro Manila",
    formattedAddress: "35 Garnet Rd, Ortigas Center, Pasig, 1605 Metro Manila, Philippines",
  });

  it("확정 코드가 없으면 바랑가이를 그리지 않음 — 제목 + 주소", () => {
    const f = formatAddress(addressRecordFromDraft(condo), "full");
    expect(f).toEqual({ title: "Aic Grande Tower", address: "35 Garnet Rd, Pasig City", detail: null });
  });

  it("확정 코드가 있으면 바랑가이 포함, 세부는 세 번째 줄", () => {
    const f = formatAddress(addressRecordFromDraft(condo, { barangayCode: "1381200000x", unit: "Unit 1204" }), "full");
    expect(f).toEqual({
      title: "Aic Grande Tower",
      address: "35 Garnet Rd, San Antonio, Pasig City",
      detail: "Unit 1204",
    });
  });

  it("빈 작성 주소는 null", () => {
    expect(addressRecordFromDraft(null)).toBeNull();
  });
});

describe("주소록 행 — 한국 주소는 한국 순서 (세부 (동, 건물))", () => {
  it("제목 → 도로명 주소 → 「12층 1201호 (역삼동, 강남파이낸스센터)」", () => {
    const record = addressRecordFromUser({
      countryCode: "KR",
      province: "서울특별시",
      canonicalLguId: null,
      cityMunicipality: "강남구",
      barangay: "역삼동",
      neighborhoodName: null,
      streetAddress: "서울특별시 강남구 테헤란로 152",
      buildingName: "강남파이낸스센터",
      unitFloorRoom: "12층 1201호",
      detailAddress: null,
      formattedAddress: null,
      fullAddress: null,
      roadAddress: null,
    });
    expect(formatAddress(record, "full")).toEqual({
      title: "강남파이낸스센터",
      address: "서울특별시 강남구 테헤란로 152",
      detail: "12층 1201호 (역삼동, 강남파이낸스센터)",
    });
  });
});

describe("거래 약속 장소 문장 — 같은 record 칸 → 전체 단계 줄(줄바꿈 한 문자열, 저장 모양 그대로)", () => {
  const comp = (long_name: string, types: string[]) => ({ long_name, short_name: long_name, types });
  const components = [
    comp("35", ["street_number"]),
    comp("Garnet Road", ["route"]),
    comp("Ortigas Center", ["sublocality_level_1", "sublocality"]),
    comp("Pasig", ["locality"]),
    comp("Metro Manila", ["administrative_area_level_1"]),
    { long_name: "Philippines", short_name: "PH", types: ["country"] },
  ] as google.maps.GeocoderAddressComponent[];

  it("상호가 있으면 제목, 다음 줄 도로·시 (구역 이름은 바랑가이로 그리지 않음)", () => {
    expect(formatTradeMeetSpotDisplayLine({ components, placeName: "Ra Cafe" })).toBe("Ra Cafe\n35 Garnet Road, Pasig");
  });

  it("상호가 없거나 지명이면 도로가 제목", () => {
    expect(formatTradeMeetSpotDisplayLine({ components, placeName: "Pasig" })).toBe("35 Garnet Road\nPasig");
    expect(formatTradeMeetSpotDisplayLine({ components })).toBe(
      formatAddressFullText({ country: "PH", street: "35 Garnet Road", cityText: "Pasig" }),
    );
  });
});

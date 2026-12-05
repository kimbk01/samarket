/**
 * 주소 단일 정의 1단계 (docs/audit/address-ssot-design-2026-12-06.md §3-2·§4-1)
 * 바랑가이 목록 대조·서버 저장 정리·구글 칸 해석(level_2 만)
 */
import { describe, expect, it } from "vitest";
import {
  MANILA_LGU_ID,
  findPhBarangayInCity,
  listManilaSubmunicipalities,
  listPhBarangays,
  matchManilaSubmunicipality,
  matchPhBarangay,
  normalizePhBarangayName,
  phBarangayDatasetVersion,
} from "@/lib/addresses/ph-barangay-registry.server";
import {
  ADDRESS_WRITE_ERRORS,
  isJamoOnlyUnit,
  judgeAddressPrecision,
  normalizeAddressWrite,
} from "@/lib/addresses/normalize-address-write.server";
import {
  parsePhFromGooglePlaceResult,
  phLocalityCandidatesFromComponents,
} from "@/lib/addresses/ph-google-place-address-components";
import { isDeliveryReadyAddress } from "@/lib/addresses/barangay-options-types";
import type { UserAddressWritePayload } from "@/lib/addresses/user-address-types";

/** PSGC 2025-2Q 시 코드 (data/trade-national-lgu 와 같은 판) */
const PASIG = "1381200000";
const DAVAO = "1102400000";
const CALOOCAN = "1380100000";

function comp(long: string, types: string[]) {
  return { long_name: long, short_name: long, types };
}

function base(over: Partial<UserAddressWritePayload> = {}): UserAddressWritePayload {
  return {
    labelType: "home",
    nickname: "x",
    recipientName: null,
    phoneNumber: null,
    countryCode: "PH",
    countryName: "Philippines",
    province: "Metro Manila",
    cityMunicipality: "Pasig",
    barangay: null,
    streetAddress: "Meralco Ave",
    buildingName: null,
    unitFloorRoom: null,
    landmark: null,
    latitude: 14.586,
    longitude: 121.061,
    placeId: null,
    formattedAddress: "Meralco Ave, Pasig, Metro Manila, Philippines",
    roadAddress: null,
    detailAddress: null,
    deliveryNote: null,
    fullAddress: null,
    neighborhoodName: null,
    appRegionId: null,
    appCityId: null,
    useForLife: true,
    useForTrade: true,
    useForDelivery: true,
    ...over,
  } as UserAddressWritePayload;
}

describe("바랑가이 목록 (PSGC 2025-2Q)", () => {
  it("판·전체 개수", () => {
    expect(phBarangayDatasetVersion()).toBe("PSGC-2025-2Q");
    expect(listPhBarangays(PASIG).length).toBe(30);
    expect(listManilaSubmunicipalities()).toHaveLength(14);
  });

  it("표기만 맞춘다 — Brgy./Barangay 떼기, 대소문자, ñ, Pob.", () => {
    expect(normalizePhBarangayName("Brgy. San Antonio")).toBe("san antonio");
    expect(normalizePhBarangayName("Barangay 176")).toBe("176");
    expect(normalizePhBarangayName("Santo Niño")).toBe("santo nino");
    expect(normalizePhBarangayName("Pob. (Bgy. 1)")).toBe(normalizePhBarangayName("Poblacion (Bgy. 1)"));
  });

  it("구역 이름(Ortigas Center)은 바랑가이로 확정하지 않는다", () => {
    expect(matchPhBarangay(PASIG, ["Ortigas Center"]).kind).toBe("none");
    const hit = matchPhBarangay(PASIG, ["San Antonio"]);
    expect(hit.kind).toBe("matched");
  });

  it("Davao 「Talomo」 — 구역·바랑가이 같은 이름: level_2 로 온 값만 후보라 level_1 은 대조에 안 들어감", () => {
    expect(matchPhBarangay(DAVAO, []).kind).toBe("none");
  });

  it("여러 곳으로 나뉜 바랑가이(Caloocan 176-A~F)는 「176」 으로 확정하지 않는다", () => {
    const m = matchPhBarangay(CALOOCAN, ["Barangay 176"]);
    expect(m.kind).not.toBe("matched");
  });

  it("다른 시 코드의 바랑가이는 고를 수 없다", () => {
    const pasigFirst = listPhBarangays(PASIG)[0]!;
    expect(findPhBarangayInCity(PASIG, pasigFirst.code)).not.toBeNull();
    expect(findPhBarangayInCity(DAVAO, pasigFirst.code)).toBeNull();
  });

  it("Manila — 구역 대조, Tondo 별칭", () => {
    expect(matchManilaSubmunicipality(["Malate"])?.code).toBe("1380610000");
    expect(matchManilaSubmunicipality(["Tondo"])?.code).toBe("1380601000");
    expect(matchManilaSubmunicipality(["Ermita", "Malate"])).toBeNull();
    const manila = listPhBarangays(MANILA_LGU_ID);
    expect(manila.filter((b) => b.submunicipalityCode === "1380610000")).toHaveLength(57);
  });
});

describe("normalizeAddressWrite — 서버 단일 정리", () => {
  it("나라는 PH·KR 만", () => {
    expect(() =>
      normalizeAddressWrite({ full: base({ countryCode: "JP" }), incoming: {}, lguId: PASIG, locationChanged: true }),
    ).toThrow(ADDRESS_WRITE_ERRORS.country_unsupported);
  });

  it("나라와 좌표가 어긋나면 거절", () => {
    expect(() =>
      normalizeAddressWrite({
        full: base({ latitude: 37.5, longitude: 127.0 }),
        incoming: {},
        lguId: PASIG,
        locationChanged: true,
      }),
    ).toThrow(ADDRESS_WRITE_ERRORS.country_location_mismatch);
  });

  it("자음·모음만 세부는 거절, 숫자만은 받는다 · 두 열 같은 값", () => {
    expect(isJamoOnlyUnit("ㄷㄷ")).toBe(true);
    expect(isJamoOnlyUnit("2222")).toBe(false);
    expect(() =>
      normalizeAddressWrite({ full: base(), incoming: { unitFloorRoom: "ㅇㅇ" }, lguId: PASIG, locationChanged: false }),
    ).toThrow(ADDRESS_WRITE_ERRORS.unit_invalid);
    const out = normalizeAddressWrite({ full: base(), incoming: { unitFloorRoom: " 12F 1201 " }, lguId: PASIG, locationChanged: false });
    expect(out.unitFloorRoom).toBe("12F 1201");
    expect(out.detailAddress).toBe("12F 1201");
  });

  it("고른 바랑가이 코드는 그 시 목록에 있어야 한다", () => {
    const code = listPhBarangays(PASIG)[0]!.code;
    const ok = normalizeAddressWrite({ full: base(), incoming: { barangayCode: code }, lguId: PASIG, locationChanged: true });
    expect(ok.barangayCode).toBe(code);
    expect(ok.barangay).toBe(listPhBarangays(PASIG)[0]!.name);
    expect(() =>
      normalizeAddressWrite({ full: base(), incoming: { barangayCode: "9999999999" }, lguId: PASIG, locationChanged: true }),
    ).toThrow(ADDRESS_WRITE_ERRORS.barangay_invalid);
  });

  it("예전 앱이 보낸 구역 이름 바랑가이 글자는 지운다(후보 없음)", () => {
    const out = normalizeAddressWrite({
      full: base({ barangay: "Ortigas Center" }),
      incoming: { barangay: "Ortigas Center" },
      lguId: PASIG,
      locationChanged: true,
    });
    expect(out.barangay).toBeNull();
    expect(out.barangayCode).toBeNull();
  });

  it("위치가 그대로인 수정(세부만)은 바랑가이를 건드리지 않는다", () => {
    const out = normalizeAddressWrite({ full: base({ barangay: "San Antonio" }), incoming: { unitFloorRoom: "1201" }, lguId: PASIG, locationChanged: false });
    expect("barangay" in out).toBe(false);
    expect("precision" in out).toBe(false);
  });

  it("「이 건물이 아니에요」(장소만 지움, 핀 그대로) — 정밀도만 다시, 바랑가이 유지", () => {
    const out = normalizeAddressWrite({
      full: base({ barangay: "Ugong", buildingName: null, placeId: null }),
      incoming: { buildingName: null, placeId: null },
      lguId: PASIG,
      locationChanged: true,
      pinMoved: false,
    });
    expect("barangay" in out).toBe(false);
    expect(out.precision).toBe("street");
  });

  it("한 줄 사본 — 문장 함수 한 줄을 세 열에 같은 값 (설계 §3-2-7)", () => {
    const out = normalizeAddressWrite({
      full: base({ buildingName: "Aic Grande Tower", streetAddress: "35 Garnet Rd", unitFloorRoom: "Unit 1204", barangayCandidates: ["San Antonio"] }),
      incoming: { unitFloorRoom: "Unit 1204", barangayCandidates: ["San Antonio"] },
      lguId: PASIG,
      locationChanged: true,
    });
    expect(out.formattedAddress).toBe("Unit 1204, Aic Grande Tower, 35 Garnet Rd, San Antonio, Pasig City");
    expect(out.roadAddress).toBe(out.formattedAddress);
    expect(out.fullAddress).toBe(out.formattedAddress);
  });

  it("이름·대표만 바꾸는 수정은 한 줄 사본을 건드리지 않는다", () => {
    const out = normalizeAddressWrite({ full: base(), incoming: { nickname: "x" }, lguId: PASIG, locationChanged: false });
    expect("formattedAddress" in out).toBe(false);
  });

  it("매장 행은 매장 바랑가이 글자를 후보로", () => {
    const out = normalizeAddressWrite({
      full: base({ labelType: "shop", barangay: "San Antonio" }),
      incoming: {},
      lguId: PASIG,
      locationChanged: true,
    });
    expect(out.barangayCode).toBeTruthy();
  });

  it("정밀도 — 건물 이름 / 도로 / 지역 (장소 id 만으로는 건물 아님)", () => {
    expect(judgeAddressPrecision({ buildingName: "Tower", streetAddress: null })).toBe("premise");
    expect(judgeAddressPrecision({ buildingName: null, streetAddress: "Meralco Ave" })).toBe("street");
    expect(judgeAddressPrecision({ buildingName: null, streetAddress: null })).toBe("area");
  });

  it("한국 — 배달 끔·우편번호 5자리·바랑가이 없음", () => {
    const out = normalizeAddressWrite({
      full: base({ countryCode: "KR", latitude: 37.5, longitude: 127.03, postalCode: "06236" }),
      incoming: {},
      lguId: "KR:11680",
      locationChanged: true,
    });
    expect(out.useForDelivery).toBe(false);
    expect(out.postalCode).toBe("06236");
    expect(out.barangayCode).toBeNull();
    expect(out.countryName).toBe("South Korea");
  });
});

describe("구글 칸 해석 — 바랑가이는 sublocality_level_2 만", () => {
  it("level_1(구역)만 오면 바랑가이 비움", () => {
    const parsed = parsePhFromGooglePlaceResult({
      address_components: [
        comp("Ortigas Center", ["sublocality_level_1", "sublocality", "political"]),
        comp("Pasig", ["locality", "political"]),
        comp("Metro Manila", ["administrative_area_level_1", "political"]),
      ],
    } as google.maps.places.PlaceResult);
    expect(parsed.barangay ?? null).toBeNull();
  });

  it("후보 — level_2 는 바랑가이 후보, level_1 은 구역 후보", () => {
    const c = phLocalityCandidatesFromComponents([
      [comp("Talomo", ["sublocality_level_1", "sublocality", "political"]), comp("Matina Crossing", ["sublocality_level_2", "sublocality", "political"])],
      [comp("Matina Crossing", ["sublocality_level_2", "sublocality", "political"])],
    ]);
    expect(c.barangayCandidates).toEqual(["Matina Crossing"]);
    expect(c.areaCandidates).toEqual(["Talomo"]);
  });
});

describe("배달에 쓸 수 있는 주소", () => {
  it("필리핀 + 도로 이상 + 바랑가이 코드 + 세부", () => {
    expect(isDeliveryReadyAddress({ countryCode: "PH", precision: "street", barangayCode: "1", unitFloorRoom: "1201" })).toBe(true);
    expect(isDeliveryReadyAddress({ countryCode: "PH", precision: "area", barangayCode: "1", unitFloorRoom: "1201" })).toBe(false);
    expect(isDeliveryReadyAddress({ countryCode: "PH", precision: "street", barangayCode: null, unitFloorRoom: "1201" })).toBe(false);
    expect(isDeliveryReadyAddress({ countryCode: "KR", precision: "premise", barangayCode: "1", unitFloorRoom: "1" })).toBe(false);
  });
});

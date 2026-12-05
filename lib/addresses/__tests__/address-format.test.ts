/**
 * 주소 문장 함수 — 주소 단일 정의 2단계 (설계 §5·§12: 필리핀 6종 × 5단계, 한국 4종 × 5단계)
 */
import { describe, expect, it } from "vitest";
import {
  addressRecordFromOrder,
  addressRecordFromStore,
  addressRecordFromUser,
  formatAddress,
  type AddressRecord,
} from "@/lib/addresses/address-format";

const PASIG = "1381200000";
const QC = "1381300000";
const CALOOCAN = "1380100000";

const ph = (r: Partial<AddressRecord>): AddressRecord => ({ country: "PH", ...r });
const kr = (r: Partial<AddressRecord>): AddressRecord => ({ country: "KR", ...r });

function all(r: AddressRecord) {
  return {
    public: formatAddress(r, "public"),
    area: formatAddress(r, "area"),
    title: formatAddress(r, "title"),
    full: formatAddress(r, "full"),
    oneLine: formatAddress(r, "oneLine"),
  };
}

describe("필리핀 6종 × 5단계", () => {
  it("콘도 + 세부", () => {
    const out = all(
      ph({
        cityLguId: PASIG,
        barangay: "San Antonio",
        barangayCode: "1381200023",
        street: "35 Garnet Rd",
        placeName: "Aic Grande Tower",
        unit: "Unit 1204",
      }),
    );
    expect(out.public).toBe("Pasig City");
    expect(out.area).toBe("San Antonio, Pasig City");
    expect(out.title).toBe("Aic Grande Tower");
    expect(out.full).toEqual({ title: "Aic Grande Tower", address: "35 Garnet Rd, San Antonio, Pasig City", detail: "Unit 1204" });
    expect(out.oneLine).toBe("Unit 1204, Aic Grande Tower, 35 Garnet Rd, San Antonio, Pasig City");
  });

  it("도로만", () => {
    const out = all(ph({ cityLguId: PASIG, street: "Meralco Ave", barangay: "Ugong", barangayCode: "1381200028" }));
    expect(out.title).toBe("Meralco Ave");
    expect(out.full.address).toBe("Ugong, Pasig City");
    expect(out.full.detail).toBeNull();
  });

  it("단지", () => {
    const out = all(ph({ cityLguId: QC, neighborhood: "Greenview Subdivision", barangay: "Pasong Tamo", barangayCode: "1381300099" }));
    expect(out.title).toBe("Greenview Subdivision");
    expect(out.oneLine).toBe("Greenview Subdivision, Pasong Tamo, Quezon City");
  });

  it("숫자 바랑가이 — 공식 이름 그대로", () => {
    const out = all(ph({ cityLguId: CALOOCAN, barangay: "Barangay 176-A", barangayCode: "1380100999", street: "Bagong Silang" }));
    expect(out.area).toBe("Barangay 176-A, Caloocan City");
  });

  it("시만", () => {
    const out = all(ph({ cityLguId: PASIG }));
    expect(out.public).toBe("Pasig City");
    expect(out.area).toBe("Pasig City");
    expect(out.title).toBe("Pasig City");
    expect(out.full).toEqual({ title: "Pasig City", address: null, detail: null });
    expect(out.oneLine).toBe("Pasig City");
  });

  it("바랑가이 미확정(코드 없음) — 구역 이름을 바랑가이로 그리지 않는다", () => {
    const out = all(ph({ cityLguId: PASIG, barangay: "Ortigas Center", street: "ADB Ave" }));
    expect(out.area).toBe("Pasig City");
    expect(out.oneLine).toBe("ADB Ave, Pasig City");
  });
});

describe("한국 4종 × 5단계", () => {
  it("서울 공동주택(건물·동)", () => {
    const out = all(
      kr({
        cityLguId: "KR:11680",
        province: "서울특별시",
        barangay: "역삼동",
        street: "서울특별시 강남구 테헤란로 152",
        placeName: "강남파이낸스센터",
        unit: "12층 1201호",
      }),
    );
    expect(out.public).toBe("서울 강남구");
    expect(out.area).toBe("강남구 역삼동");
    expect(out.title).toBe("강남파이낸스센터");
    expect(out.full).toEqual({
      title: "강남파이낸스센터",
      address: "서울특별시 강남구 테헤란로 152",
      detail: "12층 1201호 (역삼동, 강남파이낸스센터)",
    });
    expect(out.oneLine).toBe("서울특별시 강남구 테헤란로 152, 12층 1201호 (역삼동, 강남파이낸스센터)");
  });

  it("건물명 없음 — 제목은 도로명+번호", () => {
    const out = all(kr({ cityLguId: "KR:11680", street: "서울특별시 강남구 테헤란로 152", barangay: "역삼동" }));
    expect(out.title).toBe("테헤란로 152");
    expect(out.oneLine).toBe("서울특별시 강남구 테헤란로 152 (역삼동)");
  });

  it("지방 읍면", () => {
    const out = all(kr({ cityLguId: "KR:41820", street: "경기도 가평군 가평읍 가화로 155", barangay: "가평읍" }));
    expect(out.area).toBe("가평군 가평읍");
    expect(out.title).toBe("가화로 155");
  });

  it("세종(시군구 없음)", () => {
    const out = all(kr({ cityLguId: "KR:36110", street: "세종특별자치시 한누리대로 2130" }));
    expect(out.public).toBe("세종시");
    expect(out.title).toBe("한누리대로 2130");
  });
});

describe("어댑터", () => {
  it("회원 주소 — 예전 행(구조 칸 없음)은 한 줄 원문에서 나라·도·우편번호를 뗀다", () => {
    const r = addressRecordFromUser({
      countryCode: "PH",
      province: "Metro Manila",
      canonicalLguId: PASIG,
      cityMunicipality: "Pasig",
      barangay: null,
      neighborhoodName: null,
      streetAddress: null,
      buildingName: null,
      unitFloorRoom: null,
      detailAddress: null,
      formattedAddress: "Kapitolyo, Pasig, 1603 Metro Manila, Philippines",
      fullAddress: null,
      roadAddress: null,
    });
    expect(formatAddress(r, "oneLine")).toBe("Kapitolyo, Pasig City");
  });

  it("매장 행 — 바랑가이 코드 없으면 지역 단계는 시만", () => {
    const r = addressRecordFromStore({ canonical_lgu_id: PASIG, barangay: "Kapitolyo", address_line1: "12 United St, Kapitolyo, Pasig" });
    expect(formatAddress(r, "area")).toBe("Pasig City");
    expect(formatAddress(r, "full").title).toBe("12 United St");
  });

  it("주문 사본 — 칸별", () => {
    const r = addressRecordFromOrder({
      delivery_lgu_id: PASIG,
      delivery_barangay: "San Antonio",
      delivery_barangay_code: "1381200023",
      delivery_street: "35 Garnet Rd",
      delivery_place_name: "Aic Grande Tower",
      delivery_detail_address: "Unit 1204",
    });
    expect(formatAddress(r, "oneLine")).toBe("Unit 1204, Aic Grande Tower, 35 Garnet Rd, San Antonio, Pasig City");
  });
});

describe("재감사 2026-12-06", () => {
  it("도로 칸 없는 예전 행(건물만) — 도로는 한 줄 원문에서 살린다, 코드 없는 구역 이름은 뺀다", () => {
    const r = addressRecordFromUser({
      countryCode: "PH",
      province: "Metro Manila",
      canonicalLguId: "1380500000",
      cityMunicipality: "Mandaluyong",
      neighborhoodName: null,
      barangay: "Ortigas Center",
      barangayCode: null,
      streetAddress: null,
      buildingName: "SM Megamall",
      unitFloorRoom: null,
      detailAddress: null,
      formattedAddress: "SM Megamall, EDSA, Ortigas Center, Mandaluyong, Metro Manila",
      fullAddress: null,
      roadAddress: null,
    });
    expect(formatAddress(r, "oneLine")).toBe("SM Megamall, EDSA, Mandaluyong City");
  });

  it("예전 주문 세부 = 결제 칸(delivery_address_detail) 우선", () => {
    const r = addressRecordFromOrder({
      delivery_lgu_id: PASIG,
      delivery_address_summary: "Aic Grande Tower, Pasig",
      delivery_address_detail: "Unit 1204",
      delivery_detail_address: "near gate",
    });
    expect(formatAddress(r, "full").detail).toBe("Unit 1204");
  });

  it("주문 나라 — 시 코드가 KR: 이면 한국 순서", () => {
    const r = addressRecordFromOrder({ delivery_lgu_id: "KR:11680", delivery_street: "서울특별시 강남구 테헤란로 152" });
    expect(r?.country).toBe("KR");
  });
});


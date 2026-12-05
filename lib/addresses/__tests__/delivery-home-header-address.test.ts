import { describe, expect, it } from "vitest";
import {
  buildDeliveryHomeHeaderAddressLine,
  normalizeDeliveryHomeHeaderDisplayLine,
  pickDeliveryHomeHeaderAddress,
  resolveDeliveryHomeHeaderDisplayLine,
} from "@/lib/addresses/delivery-home-header-address";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";

function addr(partial: Partial<UserAddressDTO> & { id: string }): UserAddressDTO {
  return {
    id: partial.id,
    userId: "u1",
    labelType: "home",
    linkedStoreId: null,
    nickname: null,
    recipientName: null,
    phoneNumber: null,
    countryCode: "PH",
    countryName: "Philippines",
    province: partial.province === undefined ? "Metro Manila" : partial.province,
    cityMunicipality: partial.cityMunicipality === undefined ? "Manila" : partial.cityMunicipality,
    barangay: partial.barangay ?? null,
    barangayCode: partial.barangayCode ?? null,
    district: partial.district ?? null,
    streetAddress: partial.streetAddress ?? null,
    buildingName: partial.buildingName ?? null,
    unitFloorRoom: partial.unitFloorRoom ?? null,
    landmark: null,
    latitude: null,
    longitude: null,
    placeId: partial.placeId ?? null,
    formattedAddress: partial.formattedAddress ?? null,
    roadAddress: partial.roadAddress ?? null,
    detailAddress: partial.detailAddress ?? null,
    deliveryNote: null,
    fullAddress: partial.fullAddress ?? null,
    neighborhoodName: partial.neighborhoodName ?? null,
    appRegionId: null,
    appCityId: null,
    useForLife: true,
    useForTrade: false,
    useForDelivery: true,
    isDefaultMaster: true,
    isDefaultLife: false,
    isDefaultTrade: false,
    isDefaultDelivery: false,
    isActive: true,
    sortOrder: 0,
    lastUsedAt: null,
    createdAt: "",
    updatedAt: "",
  };
}

describe("buildDeliveryHomeHeaderAddressLine", () => {
  it("prefers neighborhood + user detail (not Google road)", () => {
    const line = buildDeliveryHomeHeaderAddressLine(
      addr({
        id: "a1",
        neighborhoodName: "Malate",
        streetAddress: "2847-2 Mabini St",
        roadAddress: "123 Long Google Formatted Ave, Manila, Philippines",
      })
    );
    expect(line).toBe("Malate 2847-2 Mabini St");
    expect(line).not.toContain("Google");
  });

  it("ignores Google formattedAddress when user detail exists", () => {
    const line = buildDeliveryHomeHeaderAddressLine(
      addr({
        id: "a2",
        barangay: "복대동",
        buildingName: "2847-2",
        formattedAddress: "Some Google Place, Quezon City, Metro Manila, Philippines",
        fullAddress: "Some Google Place, Quezon City, Metro Manila, Philippines",
      })
    );
    expect(line).toBe("복대동 2847-2");
  });

  it("does not fall back to Google-only roadAddress", () => {
    const line = buildDeliveryHomeHeaderAddressLine(
      addr({
        id: "a3",
        roadAddress: "123 Google Road, Manila",
        formattedAddress: "123 Google Road, Manila, Philippines",
      })
    );
    expect(line).toBeNull();
  });

  it("returns null when no address id", () => {
    expect(buildDeliveryHomeHeaderAddressLine(null)).toBeNull();
    expect(buildDeliveryHomeHeaderAddressLine(addr({ id: "" }))).toBeNull();
  });

  it("joins multiple user detail fields", () => {
    const line = buildDeliveryHomeHeaderAddressLine(
      addr({
        id: "a4",
        neighborhoodName: "Malate",
        buildingName: "Green Residences",
        unitFloorRoom: "Unit 12B",
      })
    );
    expect(line).toContain("Malate");
    expect(line).toContain("Green Residences");
    expect(line).toContain("Unit 12B");
  });
});

describe("normalizeDeliveryHomeHeaderDisplayLine", () => {
  it("treats card placeholder em dash as empty", () => {
    expect(normalizeDeliveryHomeHeaderDisplayLine("—")).toBeNull();
    expect(normalizeDeliveryHomeHeaderDisplayLine("Malate 12B")).toBe("Malate 12B");
  });
});
describe("resolveDeliveryHomeHeaderDisplayLine", () => {
  /**
   * Owner 2026-11-09: 배달 헤더 = 지역 단계 「바랑가이, 시」 (이전 TITLE 장소 이름 대체).
   * 주소 단일 정의 2단계 (설계 §8 배달 머리말): 바랑가이는 PSGC 코드가 있을 때만 — 「Diliman」은 구역 이름(코드 없음) → 시만.
   */
  it("지역 단계 — 바랑가이 코드 없는 구역 이름(Diliman)은 빼고 시만 · 장소 이름·세부·도로 없음", () => {
    const row = addr({
      id: "office1",
      labelType: "office",
      barangay: "Diliman",
      cityMunicipality: "Quezon City",
      detailAddress: "wwwww",
      unitFloorRoom: "3/F Room",
      buildingName: "UP EEEI Smart Systems Laboratory",
      streetAddress: "310 P. Velasquez Street",
      neighborhoodName: "Diliman",
      formattedAddress:
        "UP EEEI Smart Systems Laboratory, 3/F Room, 310 P. Velasquez Street, Diliman, Quezon City, Metro Manila, Philippines",
    });
    const line = resolveDeliveryHomeHeaderDisplayLine(row);
    expect(line).toBe("Quezon City");
    expect(line).not.toContain("wwwww");
    expect(line).not.toContain("UP EEEI");
  });

  it("바랑가이 코드가 있으면 「바랑가이, 시」 — 동네(단지) 이름은 쓰지 않음", () => {
    const line = resolveDeliveryHomeHeaderDisplayLine(
      addr({
        id: "a5",
        buildingName: null,
        barangay: "San Antonio",
        barangayCode: "1380300023",
        cityMunicipality: "Makati City",
        canonicalLguId: "1380300000",
        neighborhoodName: "Ermita",
        detailAddress: "1003 - COD",
      }),
    );
    expect(line).toBe("San Antonio, Makati City");
  });

  it("바랑가이 글자만 있고 코드가 없으면 시만 (예전 행)", () => {
    const line = resolveDeliveryHomeHeaderDisplayLine(
      addr({ id: "a5b", buildingName: null, barangay: "Malate", neighborhoodName: "Ermita", detailAddress: "1003 - COD" }),
    );
    expect(line).toBe("Manila");
  });

  it("바랑가이 없으면 시/군만", () => {
    const line = resolveDeliveryHomeHeaderDisplayLine(
      addr({ id: "a6", buildingName: "Mabini Street", streetAddress: "Mabini Street", neighborhoodName: null }),
    );
    expect(line).toBe("Manila");
  });

  it("지역 칸이 하나도 없는 예전 행만 TITLE", () => {
    const line = resolveDeliveryHomeHeaderDisplayLine(
      addr({ id: "a7", cityMunicipality: null, province: null, buildingName: "Mabini Street", streetAddress: "Mabini Street" }),
    );
    expect(line).toBe("Mabini Street");
  });
});

describe("pickDeliveryHomeHeaderAddress", () => {
  it("prefers master over delivery", () => {
    const delivery = addr({ id: "d1", neighborhoodName: "A", buildingName: "1" });
    const master = addr({ id: "m1", neighborhoodName: "B", buildingName: "2" });
    expect(pickDeliveryHomeHeaderAddress({ delivery, master, life: null, trade: null })?.id).toBe("m1");
  });

  it("does not fall back to delivery/trade/life when master is missing", () => {
    const trade = addr({ id: "t1", neighborhoodName: "Trade", buildingName: "1" });
    const life = addr({ id: "l1", neighborhoodName: "Life", buildingName: "2" });
    const delivery = addr({ id: "d1", neighborhoodName: "Delivery", buildingName: "2" });
    expect(pickDeliveryHomeHeaderAddress({ delivery, master: null, trade, life })).toBeNull();
    expect(pickDeliveryHomeHeaderAddress({ delivery: null, master: null, trade, life })).toBeNull();
    expect(pickDeliveryHomeHeaderAddress({ delivery, master: null, trade: null, life })).toBeNull();
  });
});

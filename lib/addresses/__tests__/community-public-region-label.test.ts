import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COMMUNITY_PUBLIC_REGION_FALLBACK,
  publicRegionLabelLeaksPrivateDetail,
  sanitizePublicRegionLabel,
} from "@/lib/addresses/community-public-region-label";
import { buildPublicAllowListAddressLine } from "@/lib/addresses/public-address-allow-list";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import {
  communityPostPublicRegionLabel,
  communityPostRegionLguIdOf,
} from "@/lib/community/community-post-public-region";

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
    province: "Metro Manila",
    cityMunicipality: partial.cityMunicipality ?? "Quezon City",
    barangay: "Diliman",
    district: null,
    streetAddress: partial.streetAddress ?? null,
    buildingName: partial.buildingName ?? null,
    unitFloorRoom: partial.unitFloorRoom ?? null,
    landmark: null,
    latitude: null,
    longitude: null,
    placeId: null,
    formattedAddress: partial.formattedAddress ?? "Commonwealth Avenue, Quezon City",
    roadAddress: null,
    detailAddress: partial.detailAddress ?? null,
    deliveryNote: null,
    fullAddress: null,
    neighborhoodName: "Diliman",
    appRegionId: "ncr",
    appCityId: partial.appCityId ?? "quezon",
    useForLife: true,
    useForTrade: true,
    useForDelivery: true,
    isDefaultMaster: true,
    isDefaultLife: true,
    isDefaultTrade: true,
    isDefaultDelivery: true,
    isActive: true,
    sortOrder: 0,
    lastUsedAt: null,
    createdAt: "",
    updatedAt: "",
  };
}

describe("community public region CITY-ONLY (CUT 1)", () => {
  it("rejects unit/room/floor/동호 injection", () => {
    expect(publicRegionLabelLeaksPrivateDetail("101동 1203호")).toBe(true);
    expect(publicRegionLabelLeaksPrivateDetail("Unit 1203")).toBe(true);
    expect(sanitizePublicRegionLabel("Unit 8, Malate")).toBeNull();
    expect(sanitizePublicRegionLabel("Malate")).toBe("Malate");
    expect(COMMUNITY_PUBLIC_REGION_FALLBACK).toBe("동네");
  });

  it("writer source is public City — not TITLE/building", () => {
    const row = addr({
      id: "m1",
      buildingName: "Commonwealth Tower",
      detailAddress: "Unit 1203",
      unitFloorRoom: "Unit 1203",
    });
    expect(buildPublicAllowListAddressLine(row)).toBe("Quezon City");
    expect(sanitizePublicRegionLabel(buildPublicAllowListAddressLine(row))).toBe("Quezon City");
  });

  it("community POST writers ignore client region_label and use server resolver", () => {
    const posts = readFileSync(join(process.cwd(), "app/api/community/posts/route.ts"), "utf8");
    const hood = readFileSync(join(process.cwd(), "app/api/community/neighborhood-posts/route.ts"), "utf8");
    const writer = readFileSync(join(process.cwd(), "lib/community/community-post-public-region.ts"), "utf8");
    expect(posts).toContain("resolveCommunityPostRegionForUser");
    expect(posts).toContain("region_lgu_id");
    expect(posts).not.toMatch(/body\.region_label/);
    expect(hood).toContain("resolveCommunityPostRegionForUser");
    expect(hood).not.toMatch(/region_label: locationName/);
    /** 주소 단일 정의 2단계 — 공개 단계 함수 하나 */
    expect(writer).toContain('formatAddress(addressRecordFromUser(master), "public")');
  });

  it("trade/service POST rejects private-detail region injection", () => {
    const create = readFileSync(join(process.cwd(), "app/api/posts/create/route.ts"), "utf8");
    expect(create).toContain("publicRegionLabelLeaksPrivateDetail");
    expect(create).toContain("region_label_invalid");
  });

  it("exploration header resolver uses PUBLIC City not TITLE", () => {
    const resolvers = readFileSync(
      join(process.cwd(), "lib/addresses/address-defaults-snapshot-resolvers.ts"),
      "utf8",
    );
    expect(resolvers).toContain('formatAddress(addressRecordFromUser(master), "public")');
  });
});

describe("라운지 글 공개 지역 — 주소 단일 정의 2단계 (글 시 코드 → 공개 단계)", () => {
  it("시 코드가 있으면 저장 글자보다 우선 (KR 코드)", () => {
    expect(communityPostPublicRegionLabel({ regionLguId: "KR:11680", regionLabel: "동네" })).toBe("서울 강남구");
  });
  it("코드 없는 예전 글 — 「필리핀」·「동네」는 장소가 아니라 저장 호환값", () => {
    expect(communityPostPublicRegionLabel({ regionLabel: "필리핀" })).toBe(COMMUNITY_PUBLIC_REGION_FALLBACK);
    expect(communityPostPublicRegionLabel({ regionLabel: "Philippines" })).toBe(COMMUNITY_PUBLIC_REGION_FALLBACK);
    expect(communityPostPublicRegionLabel({ regionLabel: "동네" })).toBe(COMMUNITY_PUBLIC_REGION_FALLBACK);
    expect(communityPostPublicRegionLabel({ regionLabel: "Pasig City" })).toBe("Pasig City");
  });
  it("행의 region_lgu_id 읽기", () => {
    expect(communityPostRegionLguIdOf({ region_lgu_id: " 1381300000 " })).toBe("1381300000");
    expect(communityPostRegionLguIdOf({ region_lgu_id: null })).toBeNull();
    expect(communityPostRegionLguIdOf(null)).toBeNull();
  });
});

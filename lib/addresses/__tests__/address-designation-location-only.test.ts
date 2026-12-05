import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getUserAddressDesignationPlainText } from "@/components/addresses/UserAddressDesignationTitle";
import { translate } from "@/lib/i18n/messages";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";

function row(over: Partial<UserAddressDTO>): UserAddressDTO {
  return {
    id: "a1",
    labelType: "other",
    nickname: "__sam_loc:a1",
    countryCode: "PH",
    cityMunicipality: "San Juan City",
    barangay: "Greenhills",
    buildingName: "Greenhills Shopping Center",
    ...over,
  } as UserAddressDTO;
}

const internalKo = translate("ko", "addr_ui_location_only_plain");
const internalEn = translate("en", "addr_ui_location_only_plain");

/** 실기 2026-12-06 Samsung: 이름 없는 주소의 메뉴 제목이 「지정 이름 없음, 위치만 표시」로 나옴 (결제 배지도 같은 함수) */
describe("이름을 정하지 않은 주소의 고객용 글", () => {
  it("배지·읽어주기 글은 종류 이름 — 내부 안내 문구 아님", () => {
    const text = getUserAddressDesignationPlainText(row({}));
    expect(text).not.toBe(internalKo);
    expect(text).not.toBe(internalEn);
    expect([translate("ko", "addr_ui_kind_other"), translate("en", "addr_ui_kind_other")]).toContain(text);
  });

  it("이름을 정한 주소는 그대로", () => {
    expect(getUserAddressDesignationPlainText(row({ nickname: "우리집" }))).toBe("우리집");
  });

  it("주소록 메뉴 제목은 이름 없는 주소에 주소 제목 줄을 쓴다 (구조 확인)", () => {
    const src = readFileSync("components/addresses/AddressRowCard.tsx", "utf8");
    expect(src).toMatch(/isLocationOnlyAddressNickname\(row\.nickname\)[\s\S]*formatAddress\(addressRecordFromUser\(row\), "title"\)/);
    expect(src).toContain("title={sheetTitle}");
  });
});

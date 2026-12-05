/** 재감사 2026-12-06 낮음 2 — 시 코드 없는 예전 형식 매장(region=시, city=바랑가이)은 시가 두 번 나오지 않는다 */
import { describe, expect, it } from "vitest";
import { formatAddress } from "@/lib/addresses/address-format";
import { storeAddressRecord } from "@/lib/stores/store-location-label";

describe("storeAddressRecord — 예전 형식 시 중복", () => {
  it("도로 문장 안의 시 조각을 빼고 시를 한 번만", () => {
    const r = storeAddressRecord({ region: "Quezon City", city: "Diliman", address_line1: "12 X St, Diliman, Quezon City" });
    const line = formatAddress(r, "oneLine") ?? "";
    expect(line.match(/Quezon City/g)?.length).toBe(1);
    expect(line.startsWith("12 X St")).toBe(true);
  });
});

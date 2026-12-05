import { describe, expect, it } from "vitest";
import { formatTradePostPublicCity } from "@/lib/posts/trade-post-public-city";

/** 주소 단일 정의 2단계 — 거래 글 공개 지역(시) = formatAddress public (D5) */
describe("formatTradePostPublicCity", () => {
  it("시 코드 → 「Bacoor City」 (「City of Bacoor」 아님)", () => {
    expect(formatTradePostPublicCity({ tradeLguId: "0402103000" })).toBe("Bacoor City");
  });
  it("한국 시 코드 → 「서울 강남구」", () => {
    expect(formatTradePostPublicCity({ tradeLguId: "KR:11680" })).toBe("서울 강남구");
  });
  it("아무 값도 없으면 null", () => {
    expect(formatTradePostPublicCity({})).toBeNull();
  });
});

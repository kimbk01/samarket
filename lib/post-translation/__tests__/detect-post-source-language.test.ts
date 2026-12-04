import { describe, expect, it } from "vitest";
import {
  detectPostSourceLanguage,
  postTranslationDetectionText,
  shouldOfferPostTranslation,
} from "@/lib/post-translation/detect-post-source-language";

describe("detectPostSourceLanguage", () => {
  it("한국어 글 → ko", () => {
    expect(detectPostSourceLanguage("아이폰 15 팝니다. 상태 좋아요")).toBe(
      "ko"
    );
  });

  it("영어 글 → en", () => {
    expect(
      detectPostSourceLanguage(
        "Selling my iPhone 15, good condition. Price is negotiable."
      )
    ).toBe("en");
  });

  it("한국어 문장에 영어 단어가 섞이면 → ko", () => {
    expect(
      detectPostSourceLanguage(
        "BGC 근처 condo 2BR 월세 문의 주세요 (fully furnished)"
      )
    ).toBe("ko");
  });

  it("영어 글 속 한글 이름 1~3글자 → en", () => {
    expect(
      detectPostSourceLanguage(
        "Homemade 김치 for sale, fresh every weekend. Message me for orders"
      )
    ).toBe("en");
  });

  it("따갈로그어·타글리시 → other", () => {
    expect(
      detectPostSourceLanguage(
        "Benta ko na po ang iPhone ko, maganda pa ang kondisyon. Pwede ba COD sa Makati?"
      )
    ).toBe("other");
  });

  it("영어 글에 따갈로그 단어 1개 → en (2개 이상·영어보다 많을 때만 other)", () => {
    expect(
      detectPostSourceLanguage(
        "Brand new rice cooker for sale, salamat and thank you for your interest"
      )
    ).toBe("en");
  });

  it("일본어·중국어 등 다른 글자 → other", () => {
    expect(detectPostSourceLanguage("中古の自転車を売ります")).toBe("other");
  });

  it("주소·이메일은 세지 않는다", () => {
    expect(
      detectPostSourceLanguage(
        "https://example-shop.ph/products/very-long-english-slug 연락 주세요"
      )
    ).toBe("ko");
    expect(detectPostSourceLanguage("문의 someone.longname@mail.com")).toBe(
      "ko"
    );
  });

  it("이모지·숫자뿐이면 null (버튼 없음)", () => {
    expect(detectPostSourceLanguage("🔥🔥 ₱1,500 💯")).toBeNull();
    expect(detectPostSourceLanguage("")).toBeNull();
    expect(detectPostSourceLanguage(null)).toBeNull();
  });
});

describe("shouldOfferPostTranslation", () => {
  it("원래 언어 ≠ 화면 언어일 때만", () => {
    expect(shouldOfferPostTranslation("en", "ko")).toBe(true);
    expect(shouldOfferPostTranslation("ko", "en")).toBe(true);
    expect(shouldOfferPostTranslation("other", "ko")).toBe(true);
    expect(shouldOfferPostTranslation("other", "en")).toBe(true);
    expect(shouldOfferPostTranslation("ko", "ko")).toBe(false);
    expect(shouldOfferPostTranslation("en", "en")).toBe(false);
    expect(shouldOfferPostTranslation(null, "ko")).toBe(false);
    expect(shouldOfferPostTranslation("en", "ja")).toBe(false);
  });

  it("앱이 붙인 글(중고차 방향 머리말·[추가 안내] 머리글·출처 줄)은 판정에서 뺀다", () => {
    const text = postTranslationDetectionText(
      "팝니다 · Honda City 2019",
      "Low mileage\n\n[추가 안내]\nNew tires"
    );
    expect(text).toBe("Honda City 2019\nLow mileage\n\nNew tires");
    expect(detectPostSourceLanguage(text)).toBe("en");
    expect(
      postTranslationDetectionText(
        "News",
        "Body\n출처: Rappler https://rappler.com/a"
      )
    ).toBe("News\nBody");
  });

  it("판정 글 = 제목 + 본문", () => {
    expect(postTranslationDetectionText("t", "c")).toBe("t\nc");
    expect(postTranslationDetectionText(null, undefined)).toBe("\n");
  });
});

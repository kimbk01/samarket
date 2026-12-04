import { describe, expect, it } from "vitest";
import type { PostWithMeta } from "@/lib/posts/schema";
import {
  DIBAY_BRAND_ALTERNATE_NAMES,
  buildCommunityPostJsonLd,
  buildMarketPostJsonLd,
  buildSiteJsonLd,
  serializeJsonLd,
} from "@/lib/seo/seo-structured-data";
import {
  buildTradePostJsonLd,
  buildTradePostSearchDescription,
  buildTradePostSearchTitleOrPlain,
} from "@/lib/seo/trade-post-structured-data";
import { seoLandingMessages } from "@/lib/i18n/catalog/seo-landing";

const ORIGIN = "https://dibay.app";

describe("검색 구조화 정보 — 사이트 이름 (2026-12-04)", () => {
  it("WebSite·Organization 에 한글 이름 「디바이」가 다른 이름으로 들어 있다", () => {
    const [site, org] = buildSiteJsonLd({
      origin: ORIGIN,
      logoUrl: `${ORIGIN}/icon.png`,
      description: "d",
      sameAs: ["https://play.google.com/store/apps/details?id=x"],
    });
    expect(site["@type"]).toBe("WebSite");
    expect(site.url).toBe(`${ORIGIN}/`);
    expect(site.alternateName).toContain("디바이");
    expect(org["@type"]).toBe("Organization");
    expect(org.alternateName).toEqual([...DIBAY_BRAND_ALTERNATE_NAMES]);
    expect(org.sameAs).toHaveLength(1);
  });

  it("직렬화는 `<` 를 이스케이프해 script 가 끊기지 않는다", () => {
    const out = serializeJsonLd({ a: "</script><b>" });
    expect(out).not.toContain("</script>");
    expect(JSON.parse(out).a).toBe("</script><b>");
  });
});

describe("라운지 글 구조화 정보", () => {
  const base = {
    url: `${ORIGIN}/community/posts/p1`,
    headline: "세부 호핑 후기",
    text: "본문",
    authorName: "kim",
    datePublished: "2026-12-01T00:00:00Z",
    dateModified: null,
    image: null,
    commentCount: 3,
    likeCount: 2,
    inLanguage: "ko" as const,
  };

  it("회원 글 = DiscussionForumPosting + 댓글·좋아요 수", () => {
    const ld = buildCommunityPostJsonLd({ ...base, isMemberPost: true });
    expect(ld["@type"]).toBe("DiscussionForumPosting");
    expect(JSON.stringify(ld.interactionStatistic)).toContain("CommentAction");
    expect(ld.dateModified).toBeUndefined();
  });

  it("운영·가져온 글 = Article (포럼 마크업은 회원 글에만)", () => {
    const ld = buildCommunityPostJsonLd({ ...base, isMemberPost: false });
    expect(ld["@type"]).toBe("Article");
    expect(ld.interactionStatistic).toBeUndefined();
  });
});

describe("마켓 글 구조화 정보·검색 제목", () => {
  const item = {
    id: "post-1",
    type: "trade",
    title: "냉장고 팝니다",
    content: "거의 새것\n\n직거래만",
    price: 5000,
    is_free_share: false,
    is_price_offer: false,
    status: "active",
    trade_type: "product",
    region: null,
    city: null,
    trade_lgu_id: null,
    images: ["https://cdn.example.com/a.jpg"],
    thumbnail_url: null,
    meta: null,
  } as unknown as PostWithMeta;

  it("판매 중 = Product + 중고 Offer(InStock), 주소는 dibay.app", () => {
    const ld = buildTradePostJsonLd(item);
    expect(ld?.["@type"]).toBe("Product");
    expect(ld?.url).toBe(`${ORIGIN}/post/post-1`);
    const offer = ld?.offers as Record<string, unknown>;
    expect(offer.price).toBe("5000");
    expect(offer.priceCurrency).toBe("PHP");
    expect(offer.itemCondition).toBe("https://schema.org/UsedCondition");
    expect(offer.availability).toBe("https://schema.org/InStock");
    expect(ld?.description).toBe("거의 새것 직거래만");
  });

  it("판매 완료 = SoldOut, 예약 중 = LimitedAvailability, 나눔 = 가격 0", () => {
    const sold = buildTradePostJsonLd({ ...item, status: "sold" } as PostWithMeta);
    expect((sold?.offers as Record<string, unknown>).availability).toBe("https://schema.org/SoldOut");
    const reserved = buildTradePostJsonLd({ ...item, status: "reserved" } as PostWithMeta);
    expect((reserved?.offers as Record<string, unknown>).availability).toBe("https://schema.org/LimitedAvailability");
    const free = buildTradePostJsonLd({ ...item, is_free_share: true, price: null } as PostWithMeta);
    expect((free?.offers as Record<string, unknown>).price).toBe("0");
  });

  it("가격 없는 글·숨김·일자리·부동산·렌터카 글은 구조화 정보 없음 (구글 Product = offers 필수)", () => {
    expect(buildTradePostJsonLd({ ...item, price: null } as PostWithMeta)).toBeNull();
    expect(buildTradePostJsonLd({ ...item, status: "hidden" } as PostWithMeta)).toBeNull();
    expect(buildTradePostJsonLd({ ...item, trade_type: "job" } as PostWithMeta)).toBeNull();
    expect(buildTradePostJsonLd({ ...item, meta: { deal_type: "rent", deposit: 1 } } as PostWithMeta)).toBeNull();
    expect(buildTradePostJsonLd({ ...item, meta: { daily_price: 2500 } } as PostWithMeta)).toBeNull();
    const direct = buildMarketPostJsonLd({
      url: "u",
      name: "n",
      description: "",
      image: null,
      price: 10,
      currency: "PHP",
      availability: "in_stock",
      areaName: "",
    });
    expect(direct.description).toBeUndefined();
    expect((direct.offers as Record<string, unknown>).availability).toBe("https://schema.org/InStock");
  });

  it("부동산 글 검색 제목에는 「중고거래」 꼬리말을 붙이지 않는다", () => {
    expect(buildTradePostSearchTitleOrPlain({ ...item, meta: { deal_type: "rent" } } as PostWithMeta, "방 1개 월세")).toBe(
      "방 1개 월세"
    );
  });

  it("중고 물건 글 검색 제목은 꼬리말 · 검색 설명에 본문 앞부분", () => {
    expect(buildTradePostSearchTitleOrPlain(item, "냉장고 팝니다")).toBe(
      `냉장고 팝니다 | ${seoLandingMessages.ko.seo_market_post_title_suffix}`
    );
    expect(buildTradePostSearchDescription("₱5,000", item.content)).toBe("₱5,000 — 거의 새것 직거래만");
    expect(buildTradePostSearchDescription("", null)).toBe("");
  });
});

describe("시험 타입검사 오염 방지", () => {
  it("구조화 정보·검색 제목 순수 모듈은 next 를 import 하지 않는다 (NODE_ENV 필수 전역 타입이 시험으로 새지 않게)", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["lib/seo/seo-structured-data.ts", "lib/seo/trade-post-structured-data.ts", "lib/seo/seo-post-search.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/from\s+["']next(\/|["'])/);
    }
  });
});

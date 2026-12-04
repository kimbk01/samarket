import { describe, expect, it } from "vitest";
import { resolveGuestSurface } from "@/lib/auth/guest-access-contract";
import { seoLandingMessages } from "@/lib/i18n/catalog/seo-landing";
import {
  SEO_LANDING_LANGUAGES,
  SEO_LANDING_PAGES,
  SEO_LANDING_SLUGS,
  isSeoLandingPath,
  seoLandingAlternates,
  seoLandingPath,
} from "@/lib/seo/seo-landing-pages";
import { SEO_ROBOTS_DISALLOW, buildSeoRobots, buildSeoSitemap } from "@/lib/seo/seo-site-index";
import {
  buildCommunityPostSearchCanonicalUrl,
  buildCommunityPostSearchTitle,
  buildMarketPostSearchTitle,
  buildPlainTextExcerpt,
} from "@/lib/seo/seo-post-search";

const ORIGIN = "https://samarket.vercel.app";
const PAGE_KEY_SUFFIXES = ["title", "desc", "h1", "intro", "point1", "point2", "point3", "web_cta"] as const;

describe("구글 키워드 안내 화면 (Owner 2026-12-03)", () => {
  it("화면마다 ko·en 문구 키가 모두 있다", () => {
    for (const slug of SEO_LANDING_SLUGS) {
      const def = SEO_LANDING_PAGES[slug];
      for (const suffix of PAGE_KEY_SUFFIXES) {
        const key = `${def.keyPrefix}_${suffix}`;
        expect(seoLandingMessages.ko, key).toHaveProperty(key);
        expect(seoLandingMessages.en, key).toHaveProperty(key);
      }
    }
  });

  it("ko·en 키 목록이 같다", () => {
    expect(Object.keys(seoLandingMessages.ko).sort()).toEqual(Object.keys(seoLandingMessages.en).sort());
  });

  it("한국어 제목에 목표 검색어가 들어 있다 (키워드 플래너 2026-12-04 대한민국)", () => {
    const ko = seoLandingMessages.ko;
    expect(ko.seo_community_title).toContain("필리핀 교민 커뮤니티");
    expect(ko.seo_community_title).toContain("필리핀 한인 커뮤니티");
    expect(ko.seo_info_title).toContain("필리핀 정보");
    for (const word of ["환율", "날씨", "시차", "이트래블"]) expect(ko.seo_info_title).toContain(word);
    expect(ko.seo_messenger_title).toContain("메신저");
    expect(ko.seo_market_title).toContain("필리핀 중고거래");
    expect(ko.seo_travel_title).toContain("세부 여행");
    expect(ko.seo_golf_title).toContain("필리핀 골프");
    expect(ko.seo_food_title).toContain("필리핀 맛집");
    expect(ko.seo_food_title).toContain("마닐라 맛집");
    expect(ko.seo_page_home_title).toContain("디바이");
    expect(ko.seo_angeles_title).toContain("앙헬레스");
  });

  it("Owner 지시 검색어(교민방·필리핀 정보·메신저·한국식당)는 본문에 남아 있다", () => {
    const ko = seoLandingMessages.ko;
    expect(ko.seo_community_intro).toContain("교민방");
    expect(ko.seo_info_h1).toContain("필리핀 정보");
    expect(ko.seo_messenger_h1).toContain("메신저");
    expect(ko.seo_food_desc).toContain("필리핀 한국식당");
  });

  it("한국어 키워드 화면 제목에는 모두 「디바이」가 들어 있다 (한국 검색 월 100~1천)", () => {
    for (const slug of SEO_LANDING_SLUGS) {
      const key = `${SEO_LANDING_PAGES[slug].keyPrefix}_title` as keyof typeof seoLandingMessages.ko;
      expect(seoLandingMessages.ko[key], key).toContain("디바이");
    }
  });

  it("기본 정보(사실) 칸은 정의한 개수만큼 ko·en 키가 있다", () => {
    let withFacts = 0;
    for (const slug of SEO_LANDING_SLUGS) {
      const def = SEO_LANDING_PAGES[slug];
      if (!def.facts) continue;
      withFacts += 1;
      for (let i = 1; i <= def.facts; i += 1) {
        const key = `${def.keyPrefix}_fact${i}`;
        expect(seoLandingMessages.ko, key).toHaveProperty(key);
        expect(seoLandingMessages.en, key).toHaveProperty(key);
      }
      expect(seoLandingMessages.ko, `${def.keyPrefix}_fact${def.facts + 1}`).not.toHaveProperty(
        `${def.keyPrefix}_fact${def.facts + 1}`
      );
    }
    expect(withFacts).toBeGreaterThan(0);
  });

  it("영어 화면에 필리핀 사람 검색어가 들어 있다 (키워드 플래너 2026-12-03 필리핀)", () => {
    expect(seoLandingMessages.en.seo_market_desc.toLowerCase()).toContain("buy and sell");
    expect(seoLandingMessages.en.seo_market_desc.toLowerCase()).toContain("second hand cars");
    expect(seoLandingMessages.en.seo_messenger_title.toLowerCase()).toContain("free video call");
    expect(seoLandingMessages.en.seo_messenger_desc.toLowerCase()).toContain("free calling app");
    expect(seoLandingMessages.en.seo_food_desc.toLowerCase()).toContain("samgyupsal");
    expect(seoLandingMessages.en.seo_angeles_title).toContain("Angeles City");
    expect(seoLandingMessages.en.seo_angeles_desc).toContain("Clark, Pampanga");
  });

  it("다른 회사 상표는 문구에 넣지 않는다 (당근·필고·Carousell·Facebook Marketplace)", () => {
    const all = JSON.stringify(seoLandingMessages).toLowerCase();
    for (const brand of ["당근", "필고", "carousell", "facebook marketplace", "밤문화", "국제결혼"]) {
      expect(all).not.toContain(brand);
    }
  });

  it("등록된 주소만 키워드 화면이다", () => {
    expect(isSeoLandingPath("/ko/philippines-korean-community")).toBe(true);
    expect(isSeoLandingPath("/en/philippines-messenger")).toBe(true);
    expect(isSeoLandingPath("/ko/philippines-jobs")).toBe(false);
    expect(isSeoLandingPath("/jp/philippines-info")).toBe(false);
    expect(isSeoLandingPath("/ko/philippines-info/extra")).toBe(false);
  });

  it("비회원도 키워드 화면을 연다 (로그인으로 보내지 않음)", () => {
    for (const slug of SEO_LANDING_SLUGS) {
      for (const lang of SEO_LANDING_LANGUAGES) {
        expect(resolveGuestSurface(seoLandingPath(lang, slug))).toBe("public");
      }
    }
    expect(resolveGuestSurface("/ko/unknown-page")).toBeNull();
  });

  it("언어별 주소를 서로 잇고 기본은 한국어", () => {
    const alt = seoLandingAlternates(ORIGIN, "philippines-info");
    expect(alt.ko).toBe(`${ORIGIN}/ko/philippines-info`);
    expect(alt.en).toBe(`${ORIGIN}/en/philippines-info`);
    expect(alt["x-default"]).toBe(alt.ko);
  });
});

describe("robots.txt·사이트맵", () => {
  it("로봇 안내는 회원 전용 경로를 막고 사이트맵을 알린다", () => {
    const r = buildSeoRobots(ORIGIN);
    expect(r.sitemap).toBe(`${ORIGIN}/sitemap.xml`);
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rule.allow).toBe("/");
    for (const p of ["/admin", "/api/", "/chat", "/community-messenger/rooms/", "/mypage"]) {
      expect(SEO_ROBOTS_DISALLOW).toContain(p);
    }
    for (const open of ["/philife", "/market", "/community/posts/", "/post/", "/ko/", "/download"]) {
      expect(SEO_ROBOTS_DISALLOW.some((d) => open.startsWith(d))).toBe(false);
    }
  });

  it("사이트맵 = 공개 화면 + 키워드 화면(화면 수 × 2언어) + 글 (중복 없음)", () => {
    const map = buildSeoSitemap(ORIGIN, {
      lounge: [
        { href: "/community/posts/a", updatedAt: "2026-12-01T00:00:00Z" },
        { href: "/community/posts/a", updatedAt: "2026-12-01T00:00:00Z" },
      ],
      market: [{ href: "/post/b", updatedAt: null }],
    });
    const urls = map.map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain(`${ORIGIN}/`);
    expect(urls).toContain(`${ORIGIN}/ko/philippines-korean-community`);
    expect(urls).toContain(`${ORIGIN}/en/philippines-used-market`);
    expect(urls.filter((u) => /\/(ko|en)\/[a-z-]+$/.test(u))).toHaveLength(SEO_LANDING_SLUGS.length * 2);
    expect(urls).toContain(`${ORIGIN}/community/posts/a`);
    expect(urls).toContain(`${ORIGIN}/post/b`);
    /** 샘플 매장만 있는 동안 매장 목록은 사이트맵에서 뺀다 (2026-12-04 실제 매장 0) */
    expect(urls).not.toContain(`${ORIGIN}/stores`);
  });
});

describe("라운지 글 검색 제목", () => {
  it("한글 글은 한국어 꼬리말, 영어 글은 영어 꼬리말", () => {
    expect(buildCommunityPostSearchTitle("마닐라 맛집 추천")).toBe(
      `마닐라 맛집 추천 | ${seoLandingMessages.ko.seo_post_title_suffix}`
    );
    expect(buildCommunityPostSearchTitle("Best food in Manila")).toBe(
      `Best food in Manila | ${seoLandingMessages.en.seo_post_title_suffix}`
    );
  });
});

describe("마켓 글 검색 제목·본문 요약 (2026-12-04)", () => {
  it("한글 글은 「필리핀 중고거래 · 디바이」, 영어 글은 영어 꼬리말", () => {
    expect(buildMarketPostSearchTitle("냉장고 팝니다")).toBe(
      `냉장고 팝니다 | ${seoLandingMessages.ko.seo_market_post_title_suffix}`
    );
    expect(seoLandingMessages.ko.seo_market_post_title_suffix).toContain("디바이");
    expect(buildMarketPostSearchTitle("Ref for sale")).toBe(
      `Ref for sale | ${seoLandingMessages.en.seo_market_post_title_suffix}`
    );
  });

  it("요약은 공백을 하나로 접고 상한을 넘으면 말줄임", () => {
    expect(buildPlainTextExcerpt("  a\n\n b  c ", 50)).toBe("a b c");
    const long = buildPlainTextExcerpt("가".repeat(200), 120);
    expect(long.length).toBe(120);
    expect(long.endsWith("…")).toBe(true);
    expect(buildPlainTextExcerpt(null, 10)).toBe("");
  });
});

describe("라운지 글 검색 정규 주소 (독립 감사 2026-12-03)", () => {
  it("canonical 은 UTM 없는 글 주소 = 사이트맵 주소", () => {
    const url = buildCommunityPostSearchCanonicalUrl(ORIGIN, "11111111-2222-3333-4444-555555555555");
    expect(url).toBe(`${ORIGIN}/community/posts/11111111-2222-3333-4444-555555555555`);
    expect(url).not.toContain("utm_");
  });
});

describe("검색 대표 주소 dibay.app (도메인 연결 1단계 · Owner 2026-12-03)", () => {
  it("대표 주소는 dibay.app, 앱·공유용 옛 운영 주소와 다르다", async () => {
    const { DIBAY_PUBLIC_WEB_ORIGIN } = await import("@/lib/seo/public-web-origin");
    const { DIBAY_PRODUCTION_SITE_ORIGIN } = await import("@/lib/platform/capacitor-server-url");
    expect(DIBAY_PUBLIC_WEB_ORIGIN).toBe("https://dibay.app");
    expect(DIBAY_PRODUCTION_SITE_ORIGIN).toBe("https://samarket.vercel.app");
  });

  it("dibay.app 에서도 공유 칸이 보인다 (운영 판정)", async () => {
    const { isProductionShareContext } = await import("@/lib/share/share-url");
    expect(isProductionShareContext("https://dibay.app")).toBe(true);
    expect(isProductionShareContext("https://samarket.vercel.app")).toBe(true);
    expect(isProductionShareContext("https://dibay-git-x.vercel.app")).toBe(false);
  });

  it("사이트맵·robots 를 dibay.app 으로 만들면 모든 주소가 dibay.app", () => {
    const origin = "https://dibay.app";
    expect(buildSeoRobots(origin).sitemap).toBe("https://dibay.app/sitemap.xml");
    const map = buildSeoSitemap(origin, { lounge: [{ href: "/community/posts/a", updatedAt: null }], market: [] });
    expect(map.every((e) => e.url.startsWith("https://dibay.app/"))).toBe(true);
  });
});

describe("문구 = 운영 사실 (운영 DB 2026-12-04 확인)", () => {
  it("실제 매장 0곳(보이는 105곳 전부 샘플) — 맛집 화면은 배달·주문·매장을 약속하지 않는다", () => {
    const keys = ["title", "desc", "h1", "intro", "point1", "point2", "point3", "web_cta"] as const;
    for (const k of keys) {
      const key = `seo_food_${k}` as const;
      expect(seoLandingMessages.ko[key], key).not.toMatch(/배달|주문|매장/);
      expect(seoLandingMessages.en[key], key).not.toMatch(/deliver|order|store/i);
    }
  });

  it("맛집 화면 웹 이동은 매장 목록이 아니라 라운지", () => {
    expect(SEO_LANDING_PAGES["philippines-korean-food"].webPath).not.toContain("/stores");
  });

  it("오토바이 분류는 없으므로 약속하지 않는다", () => {
    expect(JSON.stringify(seoLandingMessages).toLowerCase()).not.toContain("motorcycle");
  });
});

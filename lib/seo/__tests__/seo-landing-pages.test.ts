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
import { buildCommunityPostSearchTitle } from "@/lib/community/share/community-post-metadata";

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

  it("한국어 제목에 목표 검색어가 들어 있다", () => {
    expect(seoLandingMessages.ko.seo_community_title).toContain("필리핀 교민");
    expect(seoLandingMessages.ko.seo_community_title).toContain("교민방");
    expect(seoLandingMessages.ko.seo_info_title).toContain("필리핀 정보");
    expect(seoLandingMessages.ko.seo_messenger_title).toContain("메신저");
    expect(seoLandingMessages.ko.seo_market_title).toContain("필리핀 중고거래");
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

  it("사이트맵 = 공개 화면 + 키워드 화면 8개 + 글 (중복 없음)", () => {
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
    expect(urls.filter((u) => /\/(ko|en)\/philippines-/.test(u))).toHaveLength(8);
    expect(urls).toContain(`${ORIGIN}/community/posts/a`);
    expect(urls).toContain(`${ORIGIN}/post/b`);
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

describe("라운지 글 검색 정규 주소 (독립 감사 2026-12-03)", () => {
  it("canonical 은 UTM 없는 글 주소 = 사이트맵 주소, OG url 은 공유용 UTM 유지", async () => {
    const { buildCommunityPostPageMetadata } = await import("@/lib/community/share/community-post-metadata");
    const post = {
      id: "11111111-2222-3333-4444-555555555555",
      title: "마닐라 맛집",
      category_label: "맛집",
      content: "본문",
      summary: "",
      images: [],
      author_name: "a",
    } as unknown as Parameters<typeof buildCommunityPostPageMetadata>[0];
    const meta = buildCommunityPostPageMetadata(post);
    const canonical = String(meta.alternates?.canonical);
    expect(canonical.endsWith("/community/posts/11111111-2222-3333-4444-555555555555")).toBe(true);
    expect(canonical).not.toContain("utm_");
    expect(String((meta.openGraph as { url?: string }).url)).toContain("utm_source");
  });
});

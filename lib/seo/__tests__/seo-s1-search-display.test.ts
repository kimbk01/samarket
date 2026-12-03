import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";
import { SEO_ROUTE_LANG_HEADER, seoLandingRouteLanguage } from "@/lib/seo/seo-landing-pages";
import { seoLandingMessages } from "@/lib/i18n/catalog/seo-landing";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const UUID = "0c5ecd94-8167-4020-9b61-83c02e1dd093";

/** 검색 감사 S1 (Owner 「S1부터 구현」 2026-12-03) */
describe("S1 검색 표시 정리", () => {
  it("F1-b: 라운지 글 정규 주소 머리말 = /philife 글과 같음 (빈 제목 → 「내용을 불러올 수 없습니다」 방지)", () => {
    const a = resolveMainTier1Subpage(`/community/posts/${UUID}`);
    const b = resolveMainTier1Subpage(`/philife/${UUID}`);
    expect(a?.titleText).toBe("tier1_community");
    expect(a?.titleText).toBe(b?.titleText);
    expect(a?.backHref).toBe("/philife");
  });

  it("F5: 키워드 화면 주소 언어만 넘기고, 다른 주소는 null", () => {
    expect(seoLandingRouteLanguage("/ko/philippines-korean-community")).toBe("ko");
    expect(seoLandingRouteLanguage("/en/angeles-clark")).toBe("en");
    expect(seoLandingRouteLanguage("/ko/unknown")).toBeNull();
    expect(seoLandingRouteLanguage("/philife")).toBeNull();
    const layout = read("app/layout.tsx");
    expect(layout).toContain("hdr.get(SEO_ROUTE_LANG_HEADER)");
    expect(layout).toContain("<html lang={htmlLang}");
    // 앱 언어 설정(initialLanguage)은 그대로 Provider 에
    expect(layout).toContain("<AppLanguageProvider initialLanguage={initialLanguage}>");
    expect(read("proxy.ts")).toContain("requestHeaders.set(SEO_ROUTE_LANG_HEADER, seoRouteLang);");
    expect(SEO_ROUTE_LANG_HEADER).toBe("x-dibay-route-lang");
  });

  it("F3: og:url = canonical(dibay.app) — 글·마켓 글·다운로드 (공유 버튼 링크는 공유 시트가 따로)", () => {
    const post = read("lib/community/share/community-post-metadata.ts");
    expect(post).toContain("const url = buildCommunityPostSearchCanonicalUrl(DIBAY_PUBLIC_WEB_ORIGIN, post.id);");
    expect(post).toContain("alternates: { canonical: url }");
    const trade = read("lib/share/trade-post-metadata.ts");
    expect(trade).toContain("url: canonical,");
    expect(trade).toContain("alternates: { canonical }");
    expect(trade).toContain('buildShareUrl({ kind: "market", postId: item.id })');
    const dl = read("app/(main)/download/page.tsx");
    expect(dl).toContain("const url = `${DIBAY_PUBLIC_WEB_ORIGIN}${DIBAY_APP_LANDING_PATH}`;");
    expect(dl).toContain("alternates: { canonical: url }");
  });

  it("F4: /stores·/home·/download 제목·대표 주소, 목록 화면 공유 미리보기", () => {
    expect(read("app/(main)/stores/page.tsx")).toContain("alternates: { canonical: `${DIBAY_PUBLIC_WEB_ORIGIN}/stores` }");
    expect(read("app/(main)/home/page.tsx")).toContain('buildSeoListPageMetadata("seo_page_home_title", HOME_SURFACE_PATHS[0])');
    expect(read("lib/seo/seo-page-metadata.ts")).toContain("openGraph: { type: \"website\", siteName: APP_PRODUCT_DISPLAY_NAME, title, description, url }");
    for (const k of ["seo_page_download_title", "seo_page_stores_title"] as const) {
      expect(seoLandingMessages.ko[k].length).toBeGreaterThan(0);
      expect(seoLandingMessages.en[k].length).toBeGreaterThan(0);
    }
  });
});

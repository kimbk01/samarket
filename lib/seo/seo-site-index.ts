import type { MetadataRoute } from "next";
import {
  SEO_LANDING_LANGUAGES,
  SEO_LANDING_SLUGS,
  seoLandingAlternates,
  seoLandingPath,
} from "@/lib/seo/seo-landing-pages";

/**
 * 검색 로봇 안내(robots.txt)·사이트맵 정의 (Owner 2026-12-03 · 설계 `docs/marketing/google-seo-plan-2026-12-03.md` §2 1단계).
 * 순수 함수 — `app/robots.ts`·`app/sitemap.ts` 는 이 함수만 부른다(단위 시험 대상).
 */

/** 로봇에게 막는 경로 — 회원 전용·관리자·API·로그인 흐름(공개 글이 아니어서 색인할 이유가 없음) */
export const SEO_ROBOTS_DISALLOW: readonly string[] = [
  "/admin",
  "/api/",
  "/auth/",
  "/login",
  "/signup",
  "/chat",
  "/chats",
  "/community-messenger/rooms/",
  "/community-messenger/calls/",
  "/my",
  "/mypage",
  "/write",
  "/orders",
  "/settings",
  "/notifications",
  "/stores/owner",
  "/dev/",
  "/debug",
  "/account/",
];

export function buildSeoRobots(origin: string): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: [...SEO_ROBOTS_DISALLOW] }],
    sitemap: `${origin}/sitemap.xml`,
  };
}

/** 항상 들어가는 공개 화면 (홈·라운지·마켓·매장·다운로드) */
export const SEO_SITEMAP_STATIC_PATHS: readonly string[] = ["/", "/philife", "/market", "/stores", "/download"];

export type SeoSitemapPost = { href: string; updatedAt: string | null };

function toDate(iso: string | null): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function buildSeoSitemap(
  origin: string,
  posts: { lounge: readonly SeoSitemapPost[]; market: readonly SeoSitemapPost[] }
): MetadataRoute.Sitemap {
  const out: MetadataRoute.Sitemap = [];
  for (const path of SEO_SITEMAP_STATIC_PATHS) {
    out.push({ url: `${origin}${path}`, changeFrequency: "daily", priority: path === "/" ? 1 : 0.8 });
  }
  for (const slug of SEO_LANDING_SLUGS) {
    for (const lang of SEO_LANDING_LANGUAGES) {
      out.push({
        url: `${origin}${seoLandingPath(lang, slug)}`,
        changeFrequency: "daily",
        priority: 0.9,
        alternates: { languages: seoLandingAlternates(origin, slug) },
      });
    }
  }
  const seen = new Set(out.map((e) => e.url));
  for (const p of [...posts.lounge, ...posts.market]) {
    const url = `${origin}${p.href}`;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, lastModified: toDate(p.updatedAt), changeFrequency: "weekly", priority: 0.6 });
  }
  return out;
}

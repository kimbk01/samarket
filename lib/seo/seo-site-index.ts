import { COMMUNITY_HOME_SURFACE_PATHS, HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import {
  SEO_LANDING_LANGUAGES,
  SEO_LANDING_SLUGS,
  seoLandingAlternates,
  seoLandingPath,
} from "@/lib/seo/seo-landing-pages";

/**
 * 검색 로봇 안내(robots.txt)·사이트맵 정의 (Owner 2026-12-03 · 설계 `docs/marketing/google-seo-plan-2026-12-03.md` §2 1단계).
 * 순수 함수 — `app/robots.ts`·`app/sitemap.ts` 는 이 함수만 부른다(단위 시험 대상).
 * `next` 타입을 불러오지 않는다 — 시험 코드가 이 파일을 불러올 때 Next 전역 타입(ProcessEnv)이 시험 전체에 섞이지 않게
 * (CI static 2026-12-03). 반환 모양은 Next robots·sitemap 타입과 같다(`app/robots.ts`·`app/sitemap.ts` 에서 타입 검사).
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

export type SeoRobots = {
  rules: { userAgent: string; allow: string; disallow: string[] }[];
  sitemap: string;
};

export type SeoSitemapEntry = {
  url: string;
  lastModified?: Date;
  changeFrequency: "daily" | "weekly";
  priority: number;
  alternates?: { languages: Record<string, string> };
};

export function buildSeoRobots(origin: string): SeoRobots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: [...SEO_ROBOTS_DISALLOW] }],
    sitemap: `${origin}/sitemap.xml`,
  };
}

/**
 * 항상 들어가는 공개 화면 (홈·라운지·마켓·다운로드) — 첫 항목(홈)만 우선순위 1.
 * `/stores` 는 뺐다: 2026-12-04 운영 보이는 매장 105곳 전부 샘플(실제 매장 0) — 실제 매장이 생기면 다시 넣는다.
 */
export const SEO_SITEMAP_STATIC_PATHS: readonly string[] = [
  HOME_SURFACE_PATHS[0],
  COMMUNITY_HOME_SURFACE_PATHS[0],
  "/market",
  "/download",
];

export type SeoSitemapPost = { href: string; updatedAt: string | null };

function toDate(iso: string | null): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function buildSeoSitemap(
  origin: string,
  posts: { lounge: readonly SeoSitemapPost[]; market: readonly SeoSitemapPost[] }
): SeoSitemapEntry[] {
  const out: SeoSitemapEntry[] = [];
  SEO_SITEMAP_STATIC_PATHS.forEach((path, index) => {
    out.push({ url: `${origin}${path}`, changeFrequency: "daily", priority: index === 0 ? 1 : 0.8 });
  });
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

import "server-only";

import { unstable_cache } from "next/cache";
import { listNeighborhoodFeed } from "@/lib/neighborhood/queries";
import { resolveDefaultTradeHomePostsSeedForServerComponent } from "@/lib/posts/home-posts-route-core";
import type { SeoLandingFeed, SeoLandingLanguage } from "@/lib/seo/seo-landing-pages";

/**
 * 키워드 안내 화면·사이트맵이 보여 줄 실제 공개 글 (설계 `docs/marketing/google-seo-plan-2026-12-03.md` §2).
 *
 * - 라운지 글 = `listNeighborhoodFeed`(비회원 피드와 같은 공개·숨김·차단·주제 거름) 결과만.
 * - 마켓 글 = `/market` 비회원 기본 시드(`resolveDefaultTradeHomePostsSeedForServerComponent`, 서버 메모리 캐시)와 같은 목록.
 * - 운영 Supabase 호출 예산: 라운지 조회는 공유 캐시 10분(검색 로봇이 자주 와도 10분에 1번).
 */

export type SeoLandingPostItem = {
  id: string;
  title: string;
  /** 주제·지역 등 작은 라벨 (없으면 빈 문자열) */
  label: string;
  href: string;
  /** 사이트맵 `lastModified` */
  updatedAt: string | null;
};

const SEO_LOUNGE_CACHE_SECONDS = 600;
const SEO_LANDING_ITEM_LIMIT = 12;

type LoungeRow = { id: string; title: string; category_label: string; category_name_en?: string | null; published_at?: string; created_at: string };

const loadLoungeRowsCached = unstable_cache(
  async (topicSlug: string | null, limit: number, offset: number): Promise<LoungeRow[]> => {
    const page = await listNeighborhoodFeed({
      allLocations: true,
      category: topicSlug,
      limit,
      offset,
      feedSort: "latest",
      viewerUserId: null,
    });
    return page.posts
      .filter((p) => !p.is_notice && p.title.trim().length > 0)
      .map((p) => ({
        id: p.id,
        title: p.title.trim(),
        category_label: p.category_label ?? "",
        category_name_en: p.category_name_en ?? null,
        published_at: p.published_at,
        created_at: p.created_at,
      }));
  },
  ["seo-landing:lounge:v1"],
  { revalidate: SEO_LOUNGE_CACHE_SECONDS }
);

function loungeItem(row: LoungeRow, lang: SeoLandingLanguage): SeoLandingPostItem {
  const label = lang === "en" ? row.category_name_en?.trim() || row.category_label : row.category_label;
  return {
    id: row.id,
    title: row.title,
    label,
    href: `/community/posts/${row.id}`,
    updatedAt: row.published_at ?? row.created_at ?? null,
  };
}

async function loadLoungeLatest(lang: SeoLandingLanguage, limit: number): Promise<SeoLandingPostItem[]> {
  const rows = await loadLoungeRowsCached(null, limit, 0);
  return rows.map((r) => loungeItem(r, lang));
}

async function loadLoungeTopics(lang: SeoLandingLanguage, topicSlugs: readonly string[]): Promise<SeoLandingPostItem[]> {
  const perTopic = Math.max(3, Math.ceil(SEO_LANDING_ITEM_LIMIT / Math.max(1, topicSlugs.length)));
  const lists = await Promise.all(topicSlugs.map((slug) => loadLoungeRowsCached(slug, perTopic, 0).catch(() => [])));
  const seen = new Set<string>();
  const merged: LoungeRow[] = [];
  for (const list of lists) {
    for (const row of list) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
  }
  merged.sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at));
  return merged.slice(0, SEO_LANDING_ITEM_LIMIT).map((r) => loungeItem(r, lang));
}

async function loadMarketLatest(): Promise<SeoLandingPostItem[]> {
  const seed = await resolveDefaultTradeHomePostsSeedForServerComponent({ precomputedViewerUserId: null });
  return seed.posts
    .filter((p) => p.title?.trim())
    .slice(0, SEO_LANDING_ITEM_LIMIT)
    .map((p) => ({
      id: p.id,
      title: p.title.trim(),
      label: (p.city ?? p.region ?? "").trim(),
      href: `/post/${p.id}`,
      updatedAt: p.updated_at ?? p.created_at ?? null,
    }));
}

/** 키워드 화면 본문 글 목록 — 실패하면 빈 목록(화면 소개·다운로드 안내는 그대로 나간다) */
export async function loadSeoLandingPosts(feed: SeoLandingFeed, lang: SeoLandingLanguage): Promise<SeoLandingPostItem[]> {
  try {
    switch (feed.kind) {
      case "lounge_latest":
        return await loadLoungeLatest(lang, SEO_LANDING_ITEM_LIMIT);
      case "lounge_topics":
        return await loadLoungeTopics(lang, feed.topicSlugs);
      case "market_latest":
        return await loadMarketLatest();
      case "none":
        return [];
    }
  } catch {
    return [];
  }
}

/** 사이트맵용 라운지 최신 공개 글 — 40개씩(`listNeighborhoodFeed` 한 페이지 상한) 최대 5쪽 = 200 */
export async function loadSeoSitemapLoungePosts(): Promise<SeoLandingPostItem[]> {
  const out: SeoLandingPostItem[] = [];
  try {
    for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
      const rows = await loadLoungeRowsCached(null, 40, pageIndex * 40);
      out.push(...rows.map((r) => loungeItem(r, "ko")));
      if (rows.length < 40) break;
    }
  } catch {
    /* 이미 모은 글만 */
  }
  return out;
}

/** 사이트맵용 마켓 최신 공개 글 */
export async function loadSeoSitemapMarketPosts(): Promise<SeoLandingPostItem[]> {
  try {
    return await loadMarketLatest();
  } catch {
    return [];
  }
}

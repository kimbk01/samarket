import "server-only";

import { unstable_cache } from "next/cache";
import { listNeighborhoodFeed } from "@/lib/neighborhood/queries";
import { loadPhilifeHiddenTopicSlugsShared } from "@/lib/neighborhood/philife-feed-shared-config-cache.server";
import { resolveDefaultTradeHomePostsSeedForServerComponent } from "@/lib/posts/home-posts-route-core";
import type { SeoLandingFeed, SeoLandingLanguage } from "@/lib/seo/seo-landing-pages";
import { resolveTradePostListingLocationLine } from "@/lib/posts/post-listing-location-label";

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

type LoungePage = { rows: LoungeRow[]; hasMore: boolean; nextOffset: number };

const loadLoungeRowsCached = unstable_cache(
  async (topicSlug: string | null, limit: number, offset: number): Promise<LoungePage> => {
    const page = await listNeighborhoodFeed({
      allLocations: true,
      category: topicSlug,
      limit,
      offset,
      feedSort: "latest",
      viewerUserId: null,
    });
    const rows = page.posts
      .filter((p) => !p.is_notice && p.title.trim().length > 0)
      .map((p) => ({
        id: p.id,
        title: p.title.trim(),
        category_label: p.category_label ?? "",
        category_name_en: p.category_name_en ?? null,
        published_at: p.published_at,
        created_at: p.created_at,
      }));
    return { rows, hasMore: page.hasMore, nextOffset: offset + page.pagingOffsetAdvance };
  },
  ["seo-landing:lounge:v2"],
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
  const { rows } = await loadLoungeRowsCached(null, limit, 0);
  return rows.map((r) => loungeItem(r, lang));
}

async function loadLoungeTopics(lang: SeoLandingLanguage, requestedSlugs: readonly string[]): Promise<SeoLandingPostItem[]> {
  /** 관리자가 숨기거나 끈 주제는 빼고 읽는다 — 주제를 지정한 피드 조회는 숨김 주제를 거르지 않는다(독립 감사 2026-12-03) */
  const hidden = new Set(await loadPhilifeHiddenTopicSlugsShared().catch(() => [] as string[]));
  const topicSlugs = requestedSlugs.filter((slug) => !hidden.has(slug.toLowerCase()));
  if (topicSlugs.length === 0) return [];
  const perTopic = Math.max(3, Math.ceil(SEO_LANDING_ITEM_LIMIT / Math.max(1, topicSlugs.length)));
  const lists = await Promise.all(topicSlugs.map((slug) => loadLoungeRowsCached(slug, perTopic, 0).then((p) => p.rows).catch(() => [] as LoungeRow[])));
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

/**
 * 마켓 비회원 기본 목록(서버 메모리 캐시) — `limit` 없으면 시드 전체(사이트맵).
 * 라벨 = 목록 화면과 같은 동네 줄(2026-12-04: 원본 `city`·`region` 코드 「q1」「m2」가 그대로 보였다).
 */
async function loadMarketLatest(limit?: number): Promise<SeoLandingPostItem[]> {
  const seed = await resolveDefaultTradeHomePostsSeedForServerComponent({ precomputedViewerUserId: null });
  const posts = seed.posts.filter((p) => p.title?.trim());
  return (limit == null ? posts : posts.slice(0, limit)).map((p) => {
    const meta =
      p.meta && typeof p.meta === "object" && !Array.isArray(p.meta) ? (p.meta as Record<string, unknown>) : null;
    return {
      id: p.id,
      title: p.title.trim(),
      label: (resolveTradePostListingLocationLine(meta, p.region, p.city, p.trade_lgu_id) || "").trim(),
      href: `/post/${p.id}`,
      updatedAt: p.updated_at ?? p.created_at ?? null,
    };
  });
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
        return await loadMarketLatest(SEO_LANDING_ITEM_LIMIT);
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
    let offset = 0;
    for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
      const page = await loadLoungeRowsCached(null, 40, offset);
      out.push(...page.rows.map((r) => loungeItem(r, "ko")));
      /** 거른 뒤 개수가 아니라 조회 결과의 다음 쪽 여부로 멈춘다(독립 감사 2026-12-03) */
      if (!page.hasMore || page.nextOffset <= offset) break;
      offset = page.nextOffset;
    }
  } catch {
    /* 이미 모은 글만 */
  }
  return out;
}

/** 사이트맵용 마켓 공개 글 — 비회원 기본 목록 전체(12개 상한 없음) */
export async function loadSeoSitemapMarketPosts(): Promise<SeoLandingPostItem[]> {
  try {
    return await loadMarketLatest();
  } catch {
    return [];
  }
}

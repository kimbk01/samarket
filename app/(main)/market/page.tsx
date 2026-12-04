import { TradeListPageMountProbe } from "@/components/home/TradeListPageMountProbe";
import { MarketContent } from "./MarketContent";
import type { Metadata } from "next";
import { SERVER_CONTENT_ATTR } from "@/lib/startup/server-content-guard";
import { cookies, headers } from "next/headers";
import type { GetPostsForHomeResult } from "@/lib/posts/getPostsForHome";
import { resolveDefaultTradeHomePostsSeedForServerComponent } from "@/lib/posts/home-posts-route-core";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";
import {
  GUEST_DOCUMENT_REQUEST_HEADER,
  isGuestListSeedPath,
  readGuestDocumentFlag,
  searchParamsRecordToUrlSearchParams,
} from "@/lib/seo/guest-list-seed-request";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_market_title", "/market");
}

type MarketPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * 손님 문서 시드 (Owner 「M 마켓 진행」 2026-12-03 · `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md` §4).
 * 로그인 쿠키 없는 요청(문서·앱 안 이동 모두 — 구글 렌더 증거 설계 F1)으로 연 기본 `/market`(유입 쿼리만 허용)만 비회원 기본 목록(최신·전국)을 기다린다.
 * 화면은 기존 「동네 확정 전 미리 보기」로만 보인다 — 위치 미정 요청 막기(거래 위치 하드락)·클라이언트 목록 캐시는 그대로.
 * 읽기 실패(`queryFailed`)·빈 목록 → null → 지금처럼.
 */
async function resolveGuestDocumentSeed(
  searchParams: Record<string, string | string[] | undefined>
): Promise<GetPostsForHomeResult | null> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const guestDocument = readGuestDocumentFlag({
    flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),
    cookieNames: jar.getAll().map((c) => c.name),
  });
  if (!guestDocument) return null;
  if (!isGuestListSeedPath("/market", searchParamsRecordToUrlSearchParams(searchParams))) return null;
  try {
    const seed = await resolveDefaultTradeHomePostsSeedForServerComponent({ precomputedViewerUserId: null });
    if (seed.queryFailed || seed.posts.length === 0) return null;
    return { posts: seed.posts, hasMore: seed.hasMore, nextCursor: seed.nextCursor ?? null, favoriteMap: {} };
  } catch {
    return null;
  }
}

/**
 * `/market` — RSC `await` 로 Suspense 를 걸면 탭 전환마다 다른 모양의 fallback 이 끼어든다
 * (예전 `CommunityFeedSkeleton` · 지금 대기 그림은 하단 탭 뼈대와 같은 사진 격자 1종 — 계약 개정 2026-12-04).
 * → 회원은 기다리지 않는다: 본문은 즉시 `MarketContent` + 클라 `peekCachedPostsForHome`.
 * 손님(로그인 쿠키 없음)만 위 시드를 기다린다 — 비용 +0.05~0.15초(운영 실측).
 */
export default async function MarketPage({ searchParams }: MarketPageProps) {
  const guestDocumentSeed = await resolveGuestDocumentSeed(await searchParams);
  return (
    <>
      <TradeListPageMountProbe />
      {/** 서버 목록을 실제로 그렸을 때만 본문 표시(구글 렌더 증거 설계 F2) */}
      {guestDocumentSeed ? <span hidden {...{ [SERVER_CONTENT_ATTR]: "" }} /> : null}
      <MarketContent clientFeedInstantBoot guestDocumentSeed={guestDocumentSeed} />
    </>
  );
}

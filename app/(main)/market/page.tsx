import { TradeListPageMountProbe } from "@/components/home/TradeListPageMountProbe";
import { MarketContent } from "./MarketContent";
import type { Metadata } from "next";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_market_title", "/market");
}

/**
 * `/market` — RSC `await` 로 Suspense 를 걸면 탭 전환마다 fallback 이
 * `CommunityFeedSkeleton`(MainFeedRouteLoading) 으로 440ms 슬라이드에 끼어든다.
 * 본문은 즉시 `MarketContent` + 클라 `peekCachedPostsForHome` 만 사용하고,
 * 시드가 필요하면 `HomeProductList` 가 백그라운드에서 한 번만 채운다.
 */
export default function MarketPage() {
  return (
    <>
      <TradeListPageMountProbe />
      <MarketContent clientFeedInstantBoot />
    </>
  );
}

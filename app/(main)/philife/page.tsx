import { CommunityHomeSurface } from "@/components/community/CommunityHomeSurface";
import type { Metadata } from "next";
import { COMMUNITY_HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_lounge_title", COMMUNITY_HOME_SURFACE_PATHS[0]);
}

type PhilifePageProps = {
  searchParams: Promise<{ category?: string; sort?: string }>;
};

/**
 * `/philife` — 하단 탭·딥링크 홈.
 * AUTHORITY: `CommunityHomeSurface` only (same as `/` · `/community`).
 * Cold Boot: Suspense/RSC seed 로 첫 paint 를 막지 않는다.
 */
export default function PhilifePage(_props: PhilifePageProps) {
  return <CommunityHomeSurface />;
}

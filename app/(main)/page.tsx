import { HomeSurface } from "@/components/home-hub/HomeSurface";
import type { Metadata } from "next";
import { HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_home_title", HOME_SURFACE_PATHS[0]);
}

/**
 * App home (`/`) — 앱 홈 (Owner 「구현 시작」 2026-11-09). 커뮤니티 피드는 `/philife`.
 * CONTRACT: HTTP redirect 금지 (Cold Boot Shell-First). AUTHORITY: `HomeSurface` only (same as `/home`).
 */
export default function HomePage() {
  return <HomeSurface />;
}

import type { Metadata } from "next";
import { HomeSurface } from "@/components/home-hub/HomeSurface";
import { HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";

/** `/` 와 같은 화면 — 같은 제목, 대표 주소는 `/` (검색 감사 F4: 중복 화면) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_home_title", HOME_SURFACE_PATHS[0]);
}

/**
 * `/home` — 앱 홈(`/`)과 같은 화면. CI `verify:routes` 가 요구하는 `app/(main)/home` 세그먼트.
 * Cold Boot: HTTP redirect 금지 — `/` 와 동일 Authority(`HomeSurface`).
 */
export default function HomeSegmentPage() {
  return <HomeSurface />;
}

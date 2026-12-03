import type { Metadata } from "next";
import { SeoLandingPage, buildSeoLandingMetadata, type SeoLandingRouteParams } from "@/components/seo/SeoLandingPage";

/** 구글 검색 키워드 안내 화면 — 언어 고정 `/en/{slug}` (Owner 2026-12-03 · `lib/seo/seo-landing-pages.ts`) */
export async function generateMetadata({ params }: { params: SeoLandingRouteParams }): Promise<Metadata> {
  return buildSeoLandingMetadata("en", params);
}

export default function SeoLandingEnPage({ params }: { params: SeoLandingRouteParams }) {
  return <SeoLandingPage lang="en" params={params} />;
}

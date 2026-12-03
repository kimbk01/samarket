import type { Metadata } from "next";
import { SeoLandingPage, buildSeoLandingMetadata, type SeoLandingRouteParams } from "@/components/seo/SeoLandingPage";

/** 구글 검색 키워드 안내 화면 — 언어 고정 `/ko/{slug}` (Owner 2026-12-03 · `lib/seo/seo-landing-pages.ts`) */
export async function generateMetadata({ params }: { params: SeoLandingRouteParams }): Promise<Metadata> {
  return buildSeoLandingMetadata("ko", params);
}

export default function SeoLandingKoPage({ params }: { params: SeoLandingRouteParams }) {
  return <SeoLandingPage lang="ko" params={params} />;
}

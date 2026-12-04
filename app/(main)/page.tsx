import { HomeSurface } from "@/components/home-hub/HomeSurface";
import type { Metadata } from "next";
import { DIBAY_APP_ICON_512_PATH, dibayBrandAssetUrl } from "@/lib/brand/brand-asset-paths";
import { safeTranslate } from "@/lib/i18n/safe-translate";
import { HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";
import { buildSiteJsonLd, serializeJsonLd } from "@/lib/seo/seo-structured-data";
import { DIBAY_ANDROID_PLAY_STORE_URL, DIBAY_IOS_APP_STORE_URL } from "@/lib/share/app-store-links";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_home_title", HOME_SURFACE_PATHS[0]);
}

/**
 * 검색 사이트 이름·회사 정보 (2026-12-04 검색 감사 — 홈 구조화 정보 0개).
 * 「디바이」「dibaY」를 사이트 다른 이름으로 알린다. 요청마다 같은 고정 값(DB 조회 없음).
 */
const SITE_JSON_LD = serializeJsonLd(
  buildSiteJsonLd({
    origin: DIBAY_PUBLIC_WEB_ORIGIN,
    logoUrl: `${DIBAY_PUBLIC_WEB_ORIGIN}${dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH)}`,
    description: safeTranslate("en", "seo_page_default_desc"),
    sameAs: [DIBAY_ANDROID_PLAY_STORE_URL, DIBAY_IOS_APP_STORE_URL],
  })
);

/**
 * App home (`/`) — 앱 홈 (Owner 「구현 시작」 2026-11-09). 커뮤니티 피드는 `/philife`.
 * CONTRACT: HTTP redirect 금지 (Cold Boot Shell-First). AUTHORITY: `HomeSurface` only (same as `/home`).
 */
export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: SITE_JSON_LD }} />
      <HomeSurface />
    </>
  );
}

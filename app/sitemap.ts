import type { MetadataRoute } from "next";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { loadSeoSitemapLoungePosts, loadSeoSitemapMarketPosts } from "@/lib/seo/seo-landing-data";
import { buildSeoSitemap } from "@/lib/seo/seo-site-index";

/**
 * 사이트맵 — 공개 화면·키워드 안내 화면·최신 공개 글 (Owner 2026-12-03 구글 상위 노출 1단계).
 * 요청 때 만든다 — 마켓 글 시드가 요청 쿠키를 읽어 빌드 때 정적으로 만들 수 없다.
 * 운영 DB 호출: 라운지 글은 공유 캐시 10분(`seo-landing-data`), 마켓 글은 `/market` 시드 서버 캐시를 같이 쓴다.
 * 글 조회가 실패해도 고정 화면은 나간다.
 */
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [lounge, market] = await Promise.all([loadSeoSitemapLoungePosts(), loadSeoSitemapMarketPosts()]);
  return buildSeoSitemap(DIBAY_PUBLIC_WEB_ORIGIN, { lounge, market });
}

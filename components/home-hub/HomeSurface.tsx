import { HomeScreen } from "@/components/home-hub/HomeScreen";
import { loadHomeLayoutServerCached } from "@/lib/home/load-home-layout-server";
import { loadHomeCatalogServerCached } from "@/lib/home/load-home-catalog-server";
import { HomeAboveFoldImagePreload } from "@/components/home-hub/HomeAboveFoldImagePreload";
import { resolveHomeAboveFoldBannerImageUrls } from "@/lib/home/home-above-fold-preload";
import { loadYoutubeNewsPublicCached } from "@/lib/news/youtube-news.server";

/**
 * 앱 홈 단일 권한 — `/` · `/home` (Owner 「이대로 구현」 2026-11-09, 홈 시안 v22).
 * CONTRACT: HTTP redirect 금지 (Cold Boot Shell-First) — 서버에서 바로 그린다.
 * 홈 구성 = 어드민 「홈 구성」 저장값(서버 캐시, 저장 시 무효화). 실패하면 코드 기본값.
 */
export async function HomeSurface() {
  const [{ config, source, revision }, catalog] = await Promise.all([loadHomeLayoutServerCached(), loadHomeCatalogServerCached()]);
  /** 홈 v2 「오늘 영상 뉴스」 — 서버 캐시(하루 1번 만료)만 읽는다. v1 이면 읽지 않는다 (v2_admin 은 관리자 판정이 기기에서라 읽어 둔다) */
  const news = config.design !== "v1" ? (await loadYoutubeNewsPublicCached()).items : [];
  /** 홈 v2 꾸미기 기간 판정 = 서버 시각 (설계 §2-1 — 기기 시계를 믿지 않는다) */
  const serverNow = new Date().getTime();
  return (
    <>
      {/* 앱 진입 실기 F3-b — 첫 화면 배너 그림 미리 받기 (서버 HTML) */}
      <HomeAboveFoldImagePreload urls={resolveHomeAboveFoldBannerImageUrls(config)} />
      <HomeScreen initialLayout={config} initialLayoutMeta={{ source, revision }} initialCatalog={catalog} initialNews={news} initialServerNow={serverNow} />
    </>
  );
}

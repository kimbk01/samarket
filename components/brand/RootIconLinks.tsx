import {
  DIBAY_APP_ICON_180_PATH,
  DIBAY_APP_ICON_512_PATH,
  DIBAY_FAVICON_PATH,
  dibayBrandAssetUrl,
} from "@/lib/brand/brand-asset-paths";

/**
 * 루트 `<head>` 아이콘 3개 — 예전 운영 HTML 이 내던 것과 같은 파일·같은 크기 표기(favicon 256 · 앱 아이콘 512 · 홈 화면 180).
 * 루트 레이아웃 `<head>` 안이라 화면 이동 때 다시 붙지 않는다(감사 `lounge-entry-full-audit` §2 C1).
 */
export function RootIconLinks() {
  return (
    <>
      <link rel="icon" href={dibayBrandAssetUrl(DIBAY_FAVICON_PATH)} sizes="256x256" type="image/x-icon" />
      <link rel="icon" href={dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH)} type="image/png" sizes="512x512" />
      <link rel="apple-touch-icon" href={dibayBrandAssetUrl(DIBAY_APP_ICON_180_PATH)} type="image/png" sizes="180x180" />
    </>
  );
}

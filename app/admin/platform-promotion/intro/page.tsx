import { redirect } from "next/navigation";
import { LaunchIntroAdminPage } from "@/components/admin/launch-intro/LaunchIntroAdminPage";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 인트로 — 광고 부분(소재 목록·등록·수정·순서)은 광고·배너 › 전체 광고 · 인트로로 넘긴다 (광고 설계 v4 7-19 · 2026-12-01).
 * 이전 버전 앱용 「고급 · 장면 인트로」(`?tab=advanced`)는 광고 콘솔에 없는 화면이라 그대로 연다.
 */
export default async function AdminLaunchIntroPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = (await searchParams) ?? {};
  const tab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  if (tab !== "advanced") redirect(adsConsoleLegacyRedirectHref("/admin/platform-promotion/intro", sp));
  return <LaunchIntroAdminPage />;
}

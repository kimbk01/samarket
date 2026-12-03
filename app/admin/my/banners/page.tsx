import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/**
 * 옛 주소 「내정보 배너 목록」 → 전체 광고 · 내정보 배너 (만들기·수정 화면 그대로) (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/my/banners", (await searchParams) ?? {}));
}

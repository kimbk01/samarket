import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/**
 * 옛 주소 「팝업 목록」 → 전체 광고 · 팝업 (캠페인 상세 /admin/platform-popup/[id] 는 그대로) (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/platform-popup", (await searchParams) ?? {}));
}

import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/**
 * 옛 주소 「이벤트 배너」 목록 → 전체 광고 · 이벤트 배너(상단) (광고 어드민 통합 설계 v3 §4 · 메뉴 하나).
 * 편집은 광고 상세 「자세히 편집」(이벤트 화면 `/admin/platform-events/[id]`)에서 연다. 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyPromotionBannersRedirectPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/platform-promotion/banners", (await searchParams) ?? {}));
}

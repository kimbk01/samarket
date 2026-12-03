import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/** 옛 주소 — 상위노출 가격 → 광고·배너 › 상품·가격. 광고 설계 v4 7-18·7-19 (2026-12-01): 같은 값을 두 곳에서 고치지 않게 넘긴다. */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/trade-ad-policies", (await searchParams) ?? {}));
}

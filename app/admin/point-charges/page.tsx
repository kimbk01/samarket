import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/** 옛 주소 — 회원 포인트 충전 → 광고·배너 › 충전 승인 (상세 `/admin/point-charges/[id]` 는 그대로). 광고 설계 v4 7-18·7-19 (2026-12-01): 같은 값을 두 곳에서 고치지 않게 넘긴다. */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/point-charges", (await searchParams) ?? {}));
}

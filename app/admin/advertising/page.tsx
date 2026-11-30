import { redirect } from "next/navigation";
import { AdsConsoleOverviewPage } from "@/components/admin/ads-console/AdsConsoleOverviewPage";
import { adsConsoleOverviewLegacyRedirect } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 광고·배너 › 광고 현황 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4).
 * 옛 원장 거름 쿼리(`?status=`·`?advertiser=`·`?store_id=` 등)로 들어오면 전체 광고(같은 거름)로 넘긴다.
 */
export default async function AdminAdvertisingOverviewRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const target = adsConsoleOverviewLegacyRedirect((await searchParams) ?? {});
  if (target) redirect(target);
  return <AdsConsoleOverviewPage />;
}

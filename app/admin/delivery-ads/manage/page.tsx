import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 옛 주소 「배달 광고 운영 목록」 → 전체 광고 · DIPICK (캠페인 상세 /admin/delivery-ads/[id] 그대로) (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/manage", (await searchParams) ?? {}));
}

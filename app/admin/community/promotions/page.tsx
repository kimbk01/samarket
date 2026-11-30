import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 옛 주소 「커뮤니티 상위노출 목록」 → 전체 광고 · 상위노출 · 정보공유 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/community/promotions", (await searchParams) ?? {}));
}

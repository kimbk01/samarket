import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 옛 주소 「DIPICK 운영 배너 만들기」 → 광고 등록 · DIPICK 배너 (같은 만들기 화면 `AdminDeliveryAdFirstPartyCreateView` ·
 * 광고 어드민 통합 2026-12-01 · 설계 §4 「옛 주소는 새 화면으로」). `?copyFrom=` 은 유지한다.
 */
export default async function LegacyDeliveryFirstPartyNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/first-party/new", (await searchParams) ?? {}));
}

import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/** 옛 주소 — 정보공유 포인트 충전 → 광고·배너 › 충전 승인. 광고 설계 v4 7-18·7-19 (2026-12-01): 같은 값을 두 곳에서 고치지 않게 넘긴다. */
export default async function LegacyAdsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/community/point-charges", (await searchParams) ?? {}));
}

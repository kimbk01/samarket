import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 옛 주소 「라운지 배너 자리」 → 광고·배너 › 자리·순서 (광고 설계 v4 6-7 · 2026-12-01).
 * 자리·순서 화면은 자리 정의(`placement-registry.ts`)로 직접 그린다 — 옛 화면 부품은 쓰지 않는다.
 */
export default async function LegacyLoungeSlotsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(adsConsoleLegacyRedirectHref("/admin/advertising/lounge-slots", (await searchParams) ?? {}));
}

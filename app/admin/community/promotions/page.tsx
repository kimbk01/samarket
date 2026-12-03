import { redirect } from "next/navigation";
import { adsConsoleListQueryFromLegacy } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 옛 주소 「커뮤니티 상위노출 목록」 → 정보 공유 › 광고 (공통) › 광고 목록 범위판 · 상위노출 (설계 v2 §5-1 「리다이렉트를 범위판 주소로」 · A3).
 * 범위판은 정보 공유로 고정이라 도메인 쿼리는 넘기지 않는다. 다른 거름 쿼리는 새 화면 값으로 유지한다.
 */
export default async function LegacyCommunityPromotionsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const q = adsConsoleListQueryFromLegacy((await searchParams) ?? {}, { group: "promotion" });
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v && k !== "domain") out.set(k, v);
  const qs = out.toString();
  redirect("/admin/community/ads" + (qs ? `?${qs}` : ""));
}

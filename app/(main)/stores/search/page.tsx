import { redirect } from "next/navigation";
import { normalizeDeliverySearchKeyword } from "@/lib/delivery/search/delivery-search-url-keyword";

/**
 * 옛 배달 검색 주소 — 디픽 S13(2026-12-05). 화면(`DeliverySearchPage`)은 들어오는 링크가 0이라 삭제,
 * 헤더·검색창은 전체 검색 `/search` 를 쓴다. 옛 북마크·외부 링크만 `/search?domain=delivery&q=…` 로 보낸다.
 */
export default async function StoresSearchLegacyRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.q) ? sp.q[0] : sp.q;
  const q = normalizeDeliverySearchKeyword(raw ?? "");
  redirect(q ? `/search?domain=delivery&q=${encodeURIComponent(q)}` : "/search?domain=delivery");
}

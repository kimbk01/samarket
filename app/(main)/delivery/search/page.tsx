import { permanentRedirect } from "next/navigation";
import { normalizeDeliverySearchKeyword } from "@/lib/delivery/search/delivery-search-url-keyword";

/**
 * 옛 배달 검색 주소 — 통합 검색 배달 구역으로 바로 보낸다(검색어 유지).
 * 예전: `/delivery/search` → `/stores/search` → `/search` 이동 2번 (디픽 재감사 2026-12-06 D18).
 */
export default async function DeliverySearchRoutePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.q) ? sp.q[0] : sp.q;
  const q = normalizeDeliverySearchKeyword(raw ?? "");
  permanentRedirect(q ? `/search?domain=delivery&q=${encodeURIComponent(q)}` : "/search?domain=delivery");
}

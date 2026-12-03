import { redirect } from "next/navigation";
import { adsFormSpotFromLegacySlug } from "@/lib/admin/ads-console/new-kinds";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/**
 * 옛 등록 주소 `/admin/advertising/new/<종류>` → 자리 먼저 등록 폼 (설계 plan-v4 §6-5 · 옛 화면 끼우기 없음).
 * 옛 복사 링크 `?copyFrom={id}` 는 종류를 붙여 `copyFrom={kind}:{id}` 로 넘긴다 (끊긴 링크 0).
 */
const COPY_KIND: { readonly [legacyKind: string]: string } = {
  feed_community: "feed_admin",
  feed_trade: "feed_admin",
  delivery_banner: "delivery_banner",
  popup: "popup_admin",
  ptr: "ptr",
  event_banner: "event_hero",
  my_banner: "my_banner",
  intro: "intro",
  home_banner: "home_banner",
};

export default async function AdminAdvertisingNewKindPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: AdminPageSearchParamsPromise;
}) {
  const { kind } = await params;
  const sp = await searchParams;
  const q = new URLSearchParams();
  const spot = adsFormSpotFromLegacySlug(kind);
  if (spot) q.set("spot", spot);
  const copyFrom = typeof sp.copyFrom === "string" ? sp.copyFrom.trim() : "";
  if (copyFrom && COPY_KIND[kind]) q.set("copyFrom", copyFrom.includes(":") ? copyFrom : `${COPY_KIND[kind]}:${copyFrom}`);
  const s = q.toString();
  redirect(s ? `/admin/advertising/new?${s}` : "/admin/advertising/new");
}

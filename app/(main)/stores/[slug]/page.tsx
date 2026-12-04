import type { Metadata } from "next";
import { cookies } from "next/headers";
import { headers } from "next/headers";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { StoreDetailPageEnterTrace } from "@/components/stores/detail/StoreDetailPageEnterTrace";
import { DeliveryStoreRouteBridge } from "@/components/delivery/presentation/DeliveryStoreRouteBridge";
import { APP_LANGUAGE_COOKIE } from "@/lib/i18n/config";
import { resolveServerInitialLanguage } from "@/lib/i18n/language-preference";
import { safeTranslate } from "@/lib/i18n/safe-translate";
import { loadStoreSeoMetadataBySlug } from "@/lib/stores/load-store-seo-metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const decoded = decodeURIComponent(typeof slug === "string" ? slug : "").trim();
  const h = await headers();
  const cookieStore = await cookies();
  const lang = resolveServerInitialLanguage({
    cookieValue: cookieStore.get(APP_LANGUAGE_COOKIE)?.value,
    acceptLanguage: h.get("accept-language"),
  });
  const fallbackTitle = safeTranslate(lang, "store_fallback_name");
  if (!decoded) return { title: fallbackTitle };

  const seo = await loadStoreSeoMetadataBySlug(decoded);
  if (!seo) return { title: fallbackTitle };

  const path = `/stores/${encodeURIComponent(seo.canonicalSlug)}`;

  return {
    title: seo.title,
    description: seo.description,
    openGraph: {
      title: seo.title,
      description: seo.description,
      ...(seo.ogImageUrl ? { images: [{ url: seo.ogImageUrl }] } : {}),
    },
    /** 검색 대표 주소 = dibay.app (도메인 연결 1단계) — 요청 주소와 무관 */
    alternates: { canonical: `${DIBAY_PUBLIC_WEB_ORIGIN}${path}` },
    /** 샘플 매장은 실제 가게가 아니다 — 검색에 올리지 않는다(링크는 따라감) */
    ...(seo.isSample ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function StoreDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const safe = typeof slug === "string" ? slug : "";
  /**
   * Soft (parked browse): bridge null — DeliveryPresentationShell hosts StoreDetailPublic.
   * Hard / direct: bridge mounts StoreDetailPublic (RSC page entry preserved).
   */
  return (
    <>
      <StoreDetailPageEnterTrace slug={safe} />
      <DeliveryStoreRouteBridge slug={safe} />
    </>
  );
}

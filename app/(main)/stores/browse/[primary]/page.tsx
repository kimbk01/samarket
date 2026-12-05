import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { APP_LANGUAGE_COOKIE } from "@/lib/i18n/config";
import { resolveServerInitialLanguage } from "@/lib/i18n/language-preference";
import { Suspense } from "react";
import { buildStoresBrowsePrimaryMeta } from "@/lib/stores/browse-primary-meta";
import { DeliveryBrowseRouteBridge } from "@/components/delivery/presentation/DeliveryBrowseRouteBridge";

interface PageProps {
  params: Promise<{ primary: string }>;
  searchParams: Promise<{ sub?: string }>;
}

/** 제목·설명 계산은 `buildStoresBrowsePrimaryMeta` (디픽 S18 — 요청 언어) */
export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { primary } = await params;
  const sp = await searchParams;
  const h = await headers();
  const cookieStore = await cookies();
  const lang = resolveServerInitialLanguage({
    cookieValue: cookieStore.get(APP_LANGUAGE_COOKIE)?.value,
    acceptLanguage: h.get("accept-language"),
  });
  const meta = buildStoresBrowsePrimaryMeta({ primary, sub: typeof sp.sub === "string" ? sp.sub : null, lang });
  return {
    title: meta.title,
    ...(meta.description ? { description: meta.description } : {}),
    ...(meta.canonical ? { alternates: { canonical: meta.canonical } } : {}),
  };
}

export default function StoresBrowsePrimaryPage({ params, searchParams }: PageProps) {
  return (
    <Suspense fallback={null}>
      <StoresBrowsePrimaryPageBody params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function StoresBrowsePrimaryPageBody({ params, searchParams }: PageProps) {
  const { primary } = await params;
  const sp = await searchParams;
  const sub = typeof sp.sub === "string" && sp.sub.trim() ? sp.sub.trim().toLowerCase() : null;
  const safePrimary = typeof primary === "string" ? primary.trim().toLowerCase() : "";

  /** ARCH B: route identity only — BrowseSurface lives in DeliveryPresentationShell. */
  return (
    <DeliveryBrowseRouteBridge primarySlug={safePrimary} initialSubSlug={sub} />
  );
}

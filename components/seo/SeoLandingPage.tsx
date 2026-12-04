import { SERVER_CONTENT_ATTR } from "@/lib/startup/server-content-guard";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";
import { DIBAY_APP_ICON_512_PATH, dibayBrandAssetUrl } from "@/lib/brand/brand-asset-paths";
import type { MessageKey } from "@/lib/i18n/messages";
import { safeTranslate } from "@/lib/i18n/safe-translate";
import {
  DIBAY_ANDROID_PLAY_STORE_URL,
  DIBAY_APP_LANDING_PATH,
  DIBAY_APP_STORE_GO_QUERY,
  DIBAY_IOS_APP_STORE_URL,
} from "@/lib/share/app-store-links";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { loadSeoLandingPosts } from "@/lib/seo/seo-landing-data";
import { SeoInstallCta } from "@/components/seo/SeoInstallCta";
import {
  SEO_LANDING_PAGES,
  SEO_LANDING_SLUGS,
  isSeoLandingSlug,
  seoLandingAlternates,
  seoLandingPath,
  type SeoLandingDefinition,
  type SeoLandingLanguage,
} from "@/lib/seo/seo-landing-pages";

/**
 * 구글 검색 키워드 안내 화면 (Owner 2026-12-03 · 설계 `docs/marketing/google-seo-plan-2026-12-03.md` §2 2단계).
 * 서버에서 전부 그린다 — 검색 로봇이 자바스크립트 없이도 제목·소개·실제 글을 읽는다. 문구는 카탈로그 키만.
 */

export type SeoLandingRouteParams = Promise<{ slug: string }>;

/** 화면별 카탈로그 키 — 키 존재는 `lib/seo/__tests__/seo-landing-pages.test.ts` 가 ko·en 모두 확인한다 */
export function seoLandingKey(def: SeoLandingDefinition, suffix: string): MessageKey {
  return `${def.keyPrefix}_${suffix}` as MessageKey;
}

async function resolveDefinition(params: SeoLandingRouteParams): Promise<SeoLandingDefinition | null> {
  const { slug } = await params;
  return isSeoLandingSlug(slug) ? SEO_LANDING_PAGES[slug] : null;
}

export async function buildSeoLandingMetadata(lang: SeoLandingLanguage, params: SeoLandingRouteParams): Promise<Metadata> {
  const def = await resolveDefinition(params);
  if (!def) return {};
  const origin = DIBAY_PUBLIC_WEB_ORIGIN;
  const title = safeTranslate(lang, seoLandingKey(def, "title"));
  const description = safeTranslate(lang, seoLandingKey(def, "desc"));
  const url = `${origin}${seoLandingPath(lang, def.slug)}`;
  const image = `${origin}${dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH)}`;
  return {
    title,
    description,
    alternates: { canonical: url, languages: seoLandingAlternates(origin, def.slug) },
    openGraph: {
      type: "website",
      siteName: APP_PRODUCT_DISPLAY_NAME,
      title,
      description,
      url,
      locale: lang === "ko" ? "ko_KR" : "en_US",
      images: [{ url: image, width: 512, height: 512 }],
    },
    twitter: { card: "summary", title, description, images: [image] },
    robots: { index: true, follow: true },
  };
}

function buildJsonLd(lang: SeoLandingLanguage, def: SeoLandingDefinition, origin: string): string {
  const description = safeTranslate(lang, seoLandingKey(def, "desc"));
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "MobileApplication",
      name: APP_PRODUCT_DISPLAY_NAME,
      operatingSystem: "ANDROID, IOS",
      applicationCategory: "SocialNetworkingApplication",
      description,
      url: `${origin}${DIBAY_APP_LANDING_PATH}`,
      downloadUrl: [DIBAY_ANDROID_PLAY_STORE_URL, DIBAY_IOS_APP_STORE_URL],
      image: `${origin}${dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH)}`,
      offers: { "@type": "Offer", price: "0", priceCurrency: "PHP" },
    },
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: safeTranslate(lang, seoLandingKey(def, "title")),
      description,
      inLanguage: lang,
      url: `${origin}${seoLandingPath(lang, def.slug)}`,
    },
  ];
  /** `</script>` 끊김 방지 — `<` 를 유니코드 이스케이프 */
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * 「앱 받기」 = `/download?go=1` — 서버가 기기를 보고 Play 스토어(Android)·App Store(iPhone)로 바로 보낸다(이미 운영 중인 스티커 QR 경로).
 * 설치된 기기는 스토어 화면에서 「열기」, 그 밖 기기(PC)는 다운로드 안내 화면. 서버 이동이라 일반 <a> (클라이언트 라우팅 아님).
 */
const SEO_LANDING_INSTALL_HREF = `${DIBAY_APP_LANDING_PATH}?${DIBAY_APP_STORE_GO_QUERY}=1`;

/**
 * 실제 글 목록 — 자기 경계 안에서만 기다린다. 제목·소개·기본 정보·다른 화면 링크는 첫 HTML 에 바로 나간다
 * (2026-12-04 감사: 화면 전체가 글 조회를 기다려 첫 HTML 본문이 숨은 상자 `<div hidden id="S:0">` 안에만 있었다 —
 * 자바스크립트를 덜 돌리는 로봇(네이버·빙·SNS 미리보기)은 빈 화면으로 봤다).
 */
async function SeoLandingPostList({ def, lang }: { def: SeoLandingDefinition; lang: SeoLandingLanguage }) {
  const posts = await loadSeoLandingPosts(def.feed, lang);
  const t = (key: MessageKey) => safeTranslate(lang, key);
  if (posts.length === 0) {
    return <p className="mt-3 text-[14px] text-sam-muted">{t("seo_landing_posts_empty")}</p>;
  }
  return (
    <ul className="mt-3 divide-y divide-sam-border rounded-ui-rect border border-sam-border bg-sam-surface">
      {posts.map((p) => (
        <li key={p.id}>
          <Link href={p.href} className="block px-4 py-3">
            {p.label ? <span className="mr-2 text-[12px] text-sam-muted">{p.label}</span> : null}
            <span className="text-[15px]">{p.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export async function SeoLandingPage({ lang, params }: { lang: SeoLandingLanguage; params: SeoLandingRouteParams }) {
  const def = await resolveDefinition(params);
  if (!def) notFound();
  const origin = DIBAY_PUBLIC_WEB_ORIGIN;
  const t = (key: MessageKey) => safeTranslate(lang, key);
  const otherLang: SeoLandingLanguage = lang === "ko" ? "en" : "ko";
  const related = SEO_LANDING_SLUGS.filter((s) => s !== def.slug);
  const factKeys = Array.from({ length: def.facts ?? 0 }, (_, i) => seoLandingKey(def, `fact${i + 1}`));

  return (
    /** 서버 본문 표시 — 조각 일부를 못 받아도 덮개·새로고침 없이 본문 유지(구글 렌더 증거 설계 F2) */
    <main lang={lang} className="min-h-screen bg-sam-app text-sam-fg" {...{ [SERVER_CONTENT_ATTR]: "" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: buildJsonLd(lang, def, origin) }} />
      <div className="mx-auto w-full max-w-[720px] px-4 pb-16 pt-8">
        <div className="flex items-center justify-between">
          <span className="text-[15px] font-bold text-sam-primary">{APP_PRODUCT_DISPLAY_NAME}</span>
          <Link
            href={seoLandingPath(otherLang, def.slug)}
            hrefLang={otherLang}
            className="text-[13px] text-sam-muted underline"
          >
            {safeTranslate(otherLang, "seo_landing_lang_name")}
          </Link>
        </div>

        <h1 className="mt-6 text-[26px] font-bold leading-tight">{t(seoLandingKey(def, "h1"))}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-sam-fg">{t(seoLandingKey(def, "intro"))}</p>

        <ul className="mt-5 space-y-2">
          {(["point1", "point2", "point3"] as const).map((p) => (
            <li key={p} className="rounded-ui-rect border border-sam-border bg-sam-surface px-4 py-3 text-[14px]">
              {t(seoLandingKey(def, p))}
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-wrap gap-2">
          <SeoInstallCta
            href={SEO_LANDING_INSTALL_HREF}
            label={t("seo_landing_cta_install")}
            className="rounded-ui-rect bg-sam-primary px-5 py-3 text-[15px] font-semibold text-white"
          />
          <Link
            href={def.webPath}
            className="rounded-ui-rect border border-sam-border bg-sam-surface px-5 py-3 text-[15px] font-semibold text-sam-fg"
          >
            {t(seoLandingKey(def, "web_cta"))}
          </Link>
        </div>

        {factKeys.length > 0 ? (
          <section className="mt-10">
            <h2 className="text-[18px] font-bold">{t("seo_landing_facts_heading")}</h2>
            <ul className="mt-3 divide-y divide-sam-border rounded-ui-rect border border-sam-border bg-sam-surface">
              {factKeys.map((key) => (
                <li key={key} className="px-4 py-3 text-[14px] leading-relaxed">
                  {t(key)}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {def.feed.kind !== "none" ? (
          <section className="mt-10">
            <h2 className="text-[18px] font-bold">{t("seo_landing_posts_heading")}</h2>
            <Suspense fallback={null}>
              <SeoLandingPostList def={def} lang={lang} />
            </Suspense>
          </section>
        ) : null}

        <nav className="mt-10">
          <h2 className="text-[16px] font-bold">{t("seo_landing_more_heading")}</h2>
          <ul className="mt-3 space-y-2">
            {related.map((slug) => (
              <li key={slug}>
                <Link href={seoLandingPath(lang, slug)} className="text-[14px] text-sam-primary underline">
                  {t(seoLandingKey(SEO_LANDING_PAGES[slug], "h1"))}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </main>
  );
}

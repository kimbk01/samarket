/**
 * 업종 목록(`/stores/browse/{primary}`) 페이지 제목·설명 — 서버 `generateMetadata` 전용 순수 계산.
 *
 * 이동 지연 제거 — 예전엔 `/api/stores/taxonomy` 를 HTTP 로 다시 불러 응답까지 화면 전체가 비었다
 * (`stores/loading.tsx` = null · 녹화 2026-10-30 약 0.27초 흰 화면). 서버 메모리 캐시만 읽고 없으면 slug.
 * 메뉴 1단(`food`·`pickup` …)이면 메뉴 이름.
 * 디픽 S18(2026-12-05): 요청 언어로 — 업종 표시 제목(P-02) 우선 → 업종 이름 → 메뉴 이름. 영어 이름이 없으면
 * 1차 slug 카탈로그 키 → 기본 제목(`store_browse_meta_default`) (영어 화면에 한국어 제목 금지).
 */
import type { AppLanguageCode } from "@/lib/i18n/config";
import { safeTranslate } from "@/lib/i18n/safe-translate";
import { storePrimarySlugMessageKey } from "@/lib/i18n/store-browse-label-i18n";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { readBrowseScopeDisplayTitles } from "@/lib/stores/product/stores-browse-scope-visibility";
import { peekStoreTaxonomyPublicServerCache } from "@/lib/stores/store-taxonomy-public-server-cache";

type TaxonomyJson = {
  ok?: boolean;
  categories?: { id: string; name: string; name_en?: string | null; slug: string }[];
  topics?: { name: string; name_en?: string | null; slug: string; store_category_id: string }[];
  deliveryMenus?: { slug?: string; parentId?: string | null; nameKo?: string; nameEn?: string | null }[];
  browseScopeDisplayTitles?: unknown;
};

export type StoresBrowsePrimaryMeta = {
  title: string;
  description?: string;
  canonical?: string;
};

function pickName(...vals: (string | null | undefined)[]): string | null {
  for (const v of vals) {
    const t = typeof v === "string" ? v.trim() : "";
    if (t) return t;
  }
  return null;
}

export function buildStoresBrowsePrimaryMeta(input: {
  primary: string;
  sub?: string | null;
  lang: AppLanguageCode;
}): StoresBrowsePrimaryMeta {
  const { lang } = input;
  const sub = typeof input.sub === "string" ? input.sub.trim().toLowerCase() : "";
  const p = typeof input.primary === "string" ? input.primary.trim().toLowerCase() : "";
  const metaDefaultTitle = safeTranslate(lang, "store_browse_meta_default");
  if (!p) return { title: metaDefaultTitle };

  const en = lang === "en";
  let primaryName: string | null = en ? null : p;
  let subName: string | null = null;
  const cached = peekStoreTaxonomyPublicServerCache<TaxonomyJson>();
  if (cached?.ok) {
    const titles = readBrowseScopeDisplayTitles(cached) ?? {};
    const root = (cached.deliveryMenus ?? []).find((m) => m.parentId == null && (m.slug ?? "").toLowerCase() === p);
    const cat = (cached.categories ?? []).find((c) => (c.slug ?? "").toLowerCase() === p);
    const catTitle = cat ? titles[p] : undefined;
    primaryName = en
      ? pickName(catTitle?.en, cat?.name_en, cat ? null : root?.nameEn)
      : pickName(catTitle?.ko, cat?.name, root?.nameKo) ?? p;
    if (sub && cat?.id && Array.isArray(cached.topics)) {
      const topic = cached.topics.find(
        (t) => (t.slug ?? "").toLowerCase() === sub && String(t.store_category_id) === String(cat.id)
      );
      const topicTitle = topic ? titles[`${p}/${sub}`] : undefined;
      if (topic) subName = en ? pickName(topicTitle?.en, topic.name_en) : pickName(topicTitle?.ko, topic.name);
    }
  }
  if (en && !primaryName) {
    const key = storePrimarySlugMessageKey(p);
    if (!key) return { title: metaDefaultTitle };
    primaryName = safeTranslate(lang, key);
  }
  if (!primaryName) return { title: metaDefaultTitle };

  const label = subName ? `${primaryName} · ${subName}` : primaryName;
  const description = subName
    ? safeTranslate(lang, "store_browse_meta_desc_sub", { vars: { sub: subName, primary: primaryName } })
    : safeTranslate(lang, "store_browse_meta_desc_primary", { vars: { primary: primaryName } });

  const path = `/stores/browse/${encodeURIComponent(p)}?sub=${encodeURIComponent(sub || "all")}`;

  return {
    title: safeTranslate(lang, "store_browse_meta_title_suffix", { vars: { label } }),
    description: description.slice(0, 160),
    /** 검색 대표 주소 = dibay.app (도메인 연결 1단계) — 요청 주소와 무관 */
    canonical: `${DIBAY_PUBLIC_WEB_ORIGIN}${path}`,
  };
}

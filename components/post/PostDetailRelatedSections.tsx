"use client";

import { resolveTradePostCurrency } from "@/lib/trade/trade-price-currency";
import { TradeNoPhotoPlaceholder } from "@/components/trade/media/TradeNoPhotoPlaceholder";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PostWithMeta } from "@/lib/posts/schema";
import { getAppSettings } from "@/lib/app-settings";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import { buildPostListPreviewModel } from "@/lib/posts/post-list-preview-model";
import { PostListPreviewColumn } from "@/components/post/PostListPreviewColumn";
import { formatPrice } from "@/lib/utils/format";
import { beginRouteEntryPerf } from "@/lib/runtime/samarket-runtime-debug";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import {
  imageResolveTradePostDetailRelatedDisplayUrl,
  imageResolveTradePostDetailRelatedThumbRaw,
} from "@/lib/image";
import {
  useTradeListCompositionMap,
  type TradeListCompositionProps,
} from "@/lib/trade/category-form/use-trade-list-composition-map";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";

type RelatedProps = {
  sellerItems: PostWithMeta[];
  similarItems: PostWithMeta[];
  ads: PostWithMeta[];
};

function useRelatedItemThumbSrc(item: PostWithMeta): string | null {
  const thumbRaw = imageResolveTradePostDetailRelatedThumbRaw(item);
  return useMemo(() => {
    if (!thumbRaw) return null;
    return imageResolveTradePostDetailRelatedDisplayUrl(thumbRaw);
  }, [thumbRaw]);
}

function PostMiniCard({
  item,
  composition,
}: {
  item: PostWithMeta;
  composition: TradeListCompositionProps | null;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  const thumb = useRelatedItemThumbSrc(item);
  /** 앱 설정·「N분 전」은 hydration 뒤 — 서버 첫 렌더와 같게(검색 감사 S3) */
  const hydrated = useShellHydrated();
  const app = hydrated ? getAppSettings() : DEFAULT_APP_SETTINGS;
  const preview = buildPostListPreviewModel(item as unknown as Record<string, unknown>, {
    omitTimeAgo: !hydrated,
    currency: app.defaultCurrency || DEFAULT_APP_SETTINGS.defaultCurrency,
    /** CTA-07: 칩 언어 = 사용자 앱 언어(같은 카드의 상태 배지와 동일). 마켓 기본 로캘이면 「판매중 | For sale」 혼재 */
    locale: language || app.defaultLocale || "ko-KR",
    skinKey: composition?.skinKey,
    categorySlug: composition?.categorySlug ?? null,
    fieldComposition: composition?.fieldComposition ?? null,
  });

  const detailHref = `/post/${encodeURIComponent(item.id)}`;
  return (
    <Link
      href={detailHref}
      onPointerEnter={() => void router.prefetch(detailHref)}
      onFocus={() => void router.prefetch(detailHref)}
      onClick={() => beginRouteEntryPerf("product_detail", detailHref)}
      className="block overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface"
    >
      <div className="relative aspect-square bg-sam-app">
        <SamarketThumbnail
          loadingStyle="shimmer"
          retryOriginalOnError
          src={thumb}
          fill
          roundedClassName="rounded-none"
          className="bg-sam-app"
          fallbackSrc=""
          fallbackNode={<TradeNoPhotoPlaceholder compact />}
        />
      </div>
      <div className="space-y-1 px-2.5 py-2.5">
        {preview ? (
          <PostListPreviewColumn listingPost={item} preview={preview} badgeSurface="marketplace" />
        ) : (
          <p className="line-clamp-2 min-h-[34px] sam-text-body-secondary font-medium text-sam-fg">{item.title}</p>
        )}
      </div>
    </Link>
  );
}

function chunkPosts(rows: PostWithMeta[], size: number): PostWithMeta[][] {
  const out: PostWithMeta[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    out.push(rows.slice(i, i + size));
  }
  return out;
}

function PostAdCompactCard({ item }: { item: PostWithMeta }) {
  const { t } = useI18n();
  const router = useRouter();
  const thumb = useRelatedItemThumbSrc(item);
  const hydrated = useShellHydrated();
  const currency = resolveTradePostCurrency(
    item.meta,
    (hydrated ? getAppSettings() : DEFAULT_APP_SETTINGS).defaultCurrency || DEFAULT_APP_SETTINGS.defaultCurrency
  );
  const priceText =
    item.is_free_share === true
      ? t("trade_detail_free_share")
      : item.price != null
        ? formatPrice(item.price, currency)
        : t("trade_detail_price_inquiry");

  const detailHref = `/post/${encodeURIComponent(item.id)}`;
  return (
    <Link
      href={detailHref}
      onPointerEnter={() => void router.prefetch(detailHref)}
      onFocus={() => void router.prefetch(detailHref)}
      onClick={() => beginRouteEntryPerf("product_detail", detailHref)}
      className="block min-w-0 rounded-ui-rect"
    >
      <div className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">
        <div className="relative aspect-square bg-sam-app">
          <SamarketThumbnail
            loadingStyle="shimmer"
            retryOriginalOnError
            src={thumb}
            fill
            roundedClassName="rounded-none"
            className="bg-sam-app"
            fallbackSrc=""
            fallbackNode={<TradeNoPhotoPlaceholder compact />}
          />
        </div>
      </div>
      <p className="mt-1.5 line-clamp-2 sam-text-helper font-medium leading-tight text-sam-fg">{item.title}</p>
      <p className="mt-0.5 sam-text-xxs text-sam-muted">{t("ui_post_related_partner_ad")}</p>
      <p className="sam-text-body-lg font-bold leading-tight text-sam-fg">{priceText}</p>
    </Link>
  );
}

function RelatedAdsCarouselSection({ items }: { items: PostWithMeta[] }) {
  const { t } = useI18n();
  const pages = useMemo(() => chunkPosts(items, 6), [items]);
  const [page, setPage] = useState(0);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const personalTitle = useMemo(() => {
    const nick = (items[0]?.author_nickname ?? "").trim();
    return nick
      ? t("reaudit_post_related_ads_title_named", { name: nick })
      : t("reaudit_post_related_ads_title");
  }, [items, t]);

  if (items.length === 0) return null;

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-[13px] font-bold leading-tight text-sam-fg">{personalTitle}</h3>
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-sam-border sam-text-xxs text-sam-muted"
            aria-label={t("ui_post_ad_info_aria")}
            title={t("ui_post_ad_product_area_title")}
          >
            i
          </span>
        </div>
        {pages.length > 1 ? (
          <button
            type="button"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-sam-border text-sam-muted"
            aria-label={t("ui_post_ad_next_page_aria")}
            onClick={() => {
              const next = (page + 1) % pages.length;
              const el = scrollerRef.current;
              if (!el) return;
              el.scrollTo({ left: el.clientWidth * next, behavior: "smooth" });
              setPage((prev) => (prev === next ? prev : next));
            }}
          >
            ›
          </button>
        ) : null}
      </div>
      <div
        ref={scrollerRef}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1"
        onScroll={(e) => {
          const el = e.currentTarget;
          const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          const next = Math.max(0, Math.min(pages.length - 1, idx));
          setPage((prev) => (prev === next ? prev : next));
        }}
      >
        {pages.map((rows, idx) => (
          <div key={`page-${idx}`} className="w-full shrink-0 snap-start">
            <div className="grid grid-cols-3 gap-x-2.5 gap-y-3">
              {rows.map((item) => (
                <PostAdCompactCard key={item.id} item={item} />
              ))}
            </div>
          </div>
        ))}
      </div>
      {pages.length > 1 ? (
        <div className="mt-2 flex items-center justify-center gap-1.5">
          {pages.map((_, idx) => (
            <button
              key={`dot-${idx}`}
              type="button"
              className={`h-2 w-2 rounded-full ${idx === page ? "bg-sam-primary" : "bg-sam-border"}`}
              aria-label={t("reaudit_post_related_ads_page_aria", { n: idx + 1 })}
              onClick={() => {
                const el = scrollerRef.current;
                if (!el) return;
                el.scrollTo({
                  left: el.clientWidth * idx,
                  behavior: "smooth",
                });
                setPage((prev) => (prev === idx ? prev : idx));
              }}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function RelatedGridSection({
  title,
  items,
  propsForCategoryId,
}: {
  title: string;
  items: PostWithMeta[];
  propsForCategoryId: (categoryId: string | null | undefined) => TradeListCompositionProps | null;
}) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-3 text-[13px] font-bold leading-tight text-sam-fg">{title}</h3>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {items.map((item) => (
          <PostMiniCard
            key={item.id}
            item={item}
            composition={propsForCategoryId(item.category_id)}
          />
        ))}
      </div>
    </section>
  );
}

/** 거래 상세 하단 연관 영역 — FB형 연속 블록과 맞춤 */
const RELATED_STACK_CARD_CLASS = "border-t border-sam-border-soft bg-sam-surface";

export function PostDetailRelatedSections({ sellerItems, similarItems, ads }: RelatedProps) {
  const { t } = useI18n();
  const { propsForCategoryId } = useTradeListCompositionMap();
  if (sellerItems.length === 0 && similarItems.length === 0 && ads.length === 0) {
    return null;
  }

  return (
    <div className={RELATED_STACK_CARD_CLASS}>
      <div className="space-y-6 px-3 py-4 sm:px-4">
        <RelatedGridSection
          title={t("ui_post_related_seller_items")}
          items={sellerItems}
          propsForCategoryId={propsForCategoryId}
        />
        <RelatedAdsCarouselSection items={ads} />
        <RelatedGridSection
          title={t("ui_post_related_similar_items")}
          items={similarItems}
          propsForCategoryId={propsForCategoryId}
        />
      </div>
    </div>
  );
}

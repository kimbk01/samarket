/**
 * 마켓 글 검색 제목·설명·구조화 정보(Product) — 순수 함수.
 * `next` 를 불러오지 않는다(시험이 불러와도 Next 전역 타입 NODE_ENV 필수가 시험 타입검사로 새지 않게).
 * 메타데이터 조립은 `lib/share/trade-post-metadata.ts`, 화면 삽입은 `app/(main)/post/[id]/page.tsx`.
 */
import type { PostWithMeta } from "@/lib/posts/schema";
import { imageResolveTradePostDetailImageUrls } from "@/lib/image";
import { resolveTradePostListingLocationLine } from "@/lib/posts/post-listing-location-label";
import { hasJobsMeta, hasRealEstateMeta, hasRentCarMeta } from "@/lib/posts/post-variant";
import { resolveTradePostCurrency } from "@/lib/trade/trade-price-currency";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";
import { buildMarketPostSearchTitle, buildPlainTextExcerpt } from "@/lib/seo/seo-post-search";
import { buildMarketPostJsonLd, type JsonLdObject } from "@/lib/seo/seo-structured-data";

function tradeMetaRecord(item: PostWithMeta): Record<string, unknown> {
  return item.meta && typeof item.meta === "object" && !Array.isArray(item.meta)
    ? (item.meta as Record<string, unknown>)
    : {};
}

/**
 * 중고 물건 글인가 — 부동산(보증금·월세)·렌터카·일자리 글은 「중고 상품」이 아니다(독립 재감사 2026-12-04).
 * 판정은 목록 카드와 같은 meta 기준(`lib/posts/post-variant.ts`).
 */
export function isSecondHandGoodsTradePost(item: PostWithMeta): boolean {
  if (item.type === "community" || item.trade_type === "job") return false;
  const meta = tradeMetaRecord(item);
  return !hasRealEstateMeta(meta) && !hasRentCarMeta(meta) && !hasJobsMeta(meta);
}

/** 검색 결과 제목 — 중고 물건 글만 「필리핀 중고거래 · 디바이」 꼬리말, 나머지는 글 제목 그대로 */
export function buildTradePostSearchTitleOrPlain(item: PostWithMeta, title: string): string {
  return isSecondHandGoodsTradePost(item) ? buildMarketPostSearchTitle(title) : title;
}

/** 검색 설명 — 가격·동네 줄 + 본문 앞 120자 */
export function buildTradePostSearchDescription(shortLine: string, content: string | null | undefined): string {
  return [shortLine, buildPlainTextExcerpt(content, 120)].filter(Boolean).join(" — ");
}

/**
 * 구조화 정보(Product) — 공개 중고 물건 글 + 가격(또는 나눔)이 있는 글만.
 * 구글 Product 는 offers 필수 → 가격 없는 글·숨김·부동산·렌터카·일자리 글은 넣지 않는다.
 * 같은 요청의 `cache()` 결과를 쓴다(추가 DB 조회 없음).
 */
export function buildTradePostJsonLd(item: PostWithMeta): JsonLdObject | null {
  const name = (item.title ?? "").trim();
  if (!name || item.status === "hidden" || !isSecondHandGoodsTradePost(item)) return null;
  const price = item.is_free_share ? 0 : item.price != null && Number.isFinite(item.price) ? item.price : null;
  if (price == null) return null;
  const meta = tradeMetaRecord(item);
  const image = imageResolveTradePostDetailImageUrls(item).find((u) => /^https:\/\//i.test(u ?? "")) ?? null;
  return buildMarketPostJsonLd({
    url: `${DIBAY_PUBLIC_WEB_ORIGIN}/post/${encodeURIComponent(item.id)}`,
    name,
    description: buildPlainTextExcerpt(item.content, 500),
    image,
    price,
    currency: resolveTradePostCurrency(item.meta, "PHP"),
    availability: item.status === "sold" ? "sold_out" : item.status === "reserved" ? "limited" : "in_stock",
    areaName: resolveTradePostListingLocationLine(meta, item.region, item.city, item.trade_lgu_id) || "",
  });
}

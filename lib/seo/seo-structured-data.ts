/**
 * 검색 구조화 정보(JSON-LD) — 2026-12-04 검색 감사: 키워드 화면 밖에는 구조화 정보가 0개였다.
 * 순수 함수(`next` 를 불러오지 않음) — 화면은 `serializeJsonLd` 결과를 `<script type="application/ld+json">` 로만 넣는다.
 *
 * - 사이트 이름: 구글은 홈의 WebSite `name`·`alternateName` 으로 검색 결과의 사이트 이름을 정한다.
 *   「디바이」는 한국에서 월 100~1천 검색(키워드 플래너 2026-12-04) — 한글 이름을 다른 이름으로 알린다.
 * - 라운지 글: 회원이 쓴 글 = DiscussionForumPosting, 운영·가져온 글 = Article (구글 지침: 포럼 마크업은 회원 글에만).
 * - 마켓 글: Product + Offer(중고) — 가격(또는 나눔)이 있는 중고 물건 글만. 부동산·렌터카·일자리 글은 넣지 않는다.
 */

import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";
import { seoLandingMessages } from "@/lib/i18n/catalog/seo-landing";

export const DIBAY_BRAND_NAME = "DIBAY" as const;
/** 검색 사이트 이름 후보 — 앱 표시명·한글 이름(카탈로그)·영문 앱 이름 */
export const DIBAY_BRAND_ALTERNATE_NAMES: readonly string[] = [
  APP_PRODUCT_DISPLAY_NAME,
  seoLandingMessages.ko.seo_brand_local_name,
  seoLandingMessages.en.seo_brand_local_app_name,
  seoLandingMessages.ko.seo_brand_local_app_name,
];

export type JsonLdObject = Record<string, unknown>;

/** `</script>` 끊김 방지 — `<` 를 유니코드 이스케이프 */
export function serializeJsonLd(data: JsonLdObject | JsonLdObject[]): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function buildSiteJsonLd(input: {
  origin: string;
  logoUrl: string;
  description: string;
  sameAs: readonly string[];
}): JsonLdObject[] {
  const { origin } = input;
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${origin}/#website`,
      name: DIBAY_BRAND_NAME,
      alternateName: [...DIBAY_BRAND_ALTERNATE_NAMES],
      url: `${origin}/`,
      inLanguage: ["en", "ko"],
      publisher: { "@id": `${origin}/#organization` },
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": `${origin}/#organization`,
      name: DIBAY_BRAND_NAME,
      alternateName: [...DIBAY_BRAND_ALTERNATE_NAMES],
      url: `${origin}/`,
      logo: input.logoUrl,
      description: input.description,
      sameAs: [...input.sameAs],
    },
  ];
}

export type CommunityPostJsonLdInput = {
  url: string;
  headline: string;
  text: string;
  authorName: string;
  /** 회원 글이면 true — 포럼 마크업, 아니면 Article */
  isMemberPost: boolean;
  datePublished: string | null;
  dateModified: string | null;
  image: string | null;
  commentCount: number;
  likeCount: number;
  inLanguage: "ko" | "en";
};

export function buildCommunityPostJsonLd(input: CommunityPostJsonLdInput): JsonLdObject {
  const base: JsonLdObject = {
    "@context": "https://schema.org",
    "@type": input.isMemberPost ? "DiscussionForumPosting" : "Article",
    headline: input.headline.slice(0, 110),
    url: input.url,
    mainEntityOfPage: input.url,
    inLanguage: input.inLanguage,
    author: { "@type": "Person", name: input.authorName || DIBAY_BRAND_NAME },
    ...(input.text ? { text: input.text } : {}),
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
    ...(input.image ? { image: [input.image] } : {}),
    publisher: { "@type": "Organization", name: DIBAY_BRAND_NAME },
  };
  if (!input.isMemberPost) return base;
  return {
    ...base,
    interactionStatistic: [
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/CommentAction",
        userInteractionCount: Math.max(0, Math.trunc(input.commentCount)),
      },
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/LikeAction",
        userInteractionCount: Math.max(0, Math.trunc(input.likeCount)),
      },
    ],
  };
}

export type MarketPostJsonLdInput = {
  url: string;
  name: string;
  description: string;
  image: string | null;
  /** 가격(나눔이면 0) — 구글 Product 는 offers 가 필수라 가격 없는 글은 호출부에서 넣지 않는다 */
  price: number;
  currency: string;
  /** 판매 중 InStock · 예약 중 LimitedAvailability · 판매 완료 SoldOut */
  availability: "in_stock" | "limited" | "sold_out";
  areaName: string;
};

const AVAILABILITY_URL: Record<MarketPostJsonLdInput["availability"], string> = {
  in_stock: "https://schema.org/InStock",
  limited: "https://schema.org/LimitedAvailability",
  sold_out: "https://schema.org/SoldOut",
};

export function buildMarketPostJsonLd(input: MarketPostJsonLdInput): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name.slice(0, 150),
    url: input.url,
    ...(input.description ? { description: input.description } : {}),
    ...(input.image ? { image: [input.image] } : {}),
    offers: {
      "@type": "Offer",
      url: input.url,
      price: String(input.price),
      priceCurrency: input.currency,
      itemCondition: "https://schema.org/UsedCondition",
      availability: AVAILABILITY_URL[input.availability],
      ...(input.areaName ? { areaServed: input.areaName } : {}),
    },
  };
}

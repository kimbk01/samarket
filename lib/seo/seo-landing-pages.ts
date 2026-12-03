/**
 * 구글 검색 키워드 안내 화면 SSOT (Owner 2026-12-03 「1·2단계 구현」 · 설계 `docs/marketing/google-seo-plan-2026-12-03.md` §2).
 *
 * - 주소에 언어를 고정한다(`/ko/{slug}` · `/en/{slug}`) — 앱은 기기 언어로 화면 언어를 고르므로
 *   검색 로봇(영어)은 한국어 화면을 볼 수 없다. 키워드 화면만 주소로 언어를 정하고 서로 hreflang 으로 잇는다.
 * - 화면 문구는 카탈로그 키(`lib/i18n/catalog/seo-landing.ts`)만 쓴다.
 * - 구인구직 화면은 실제 글이 생긴 뒤 추가한다(설계 §2 2단계 표).
 * - 키워드 = 구글 키워드 플래너 2026-12-03 조회(필리핀·대한민국).
 */

export const SEO_LANDING_LANGUAGES = ["ko", "en"] as const;
export type SeoLandingLanguage = (typeof SEO_LANDING_LANGUAGES)[number];

export const SEO_LANDING_SLUGS = [
  "philippines-korean-community",
  "philippines-info",
  "philippines-messenger",
  "philippines-used-market",
  "philippines-travel",
  "philippines-golf",
  "philippines-korean-food",
  "angeles-clark",
] as const;
export type SeoLandingSlug = (typeof SEO_LANDING_SLUGS)[number];

/** 화면이 보여 줄 실제 글 종류 */
export type SeoLandingFeed =
  | { kind: "lounge_latest" }
  | { kind: "lounge_topics"; topicSlugs: readonly string[] }
  | { kind: "market_latest" }
  | { kind: "none" };

export type SeoLandingDefinition = {
  slug: SeoLandingSlug;
  /** 카탈로그 키 접두 — `${keyPrefix}_title` · `_desc` · `_h1` · `_intro` · `_point1~3` · `_web_cta` */
  keyPrefix: string;
  feed: SeoLandingFeed;
  /** 「웹에서 보기」 이동 주소 (공개 화면) */
  webPath: string;
};

/**
 * 「필리핀 정보」 화면 주제 — 운영 DB `community_topics` 실제 slug (2026-12-03 조회: 여행정보 18·뉴스 20·일상생활 12·질문있어요 3·맛집 7).
 */
export const SEO_INFO_TOPIC_SLUGS = ["travel", "news", "dailylife", "question", "food"] as const;

export const SEO_LANDING_PAGES: Readonly<Record<SeoLandingSlug, SeoLandingDefinition>> = {
  "philippines-korean-community": {
    slug: "philippines-korean-community",
    keyPrefix: "seo_community",
    feed: { kind: "lounge_latest" },
    webPath: "/philife",
  },
  "philippines-info": {
    slug: "philippines-info",
    keyPrefix: "seo_info",
    feed: { kind: "lounge_topics", topicSlugs: SEO_INFO_TOPIC_SLUGS },
    webPath: "/philife",
  },
  "philippines-messenger": {
    slug: "philippines-messenger",
    keyPrefix: "seo_messenger",
    feed: { kind: "none" },
    webPath: "/download",
  },
  "philippines-used-market": {
    slug: "philippines-used-market",
    keyPrefix: "seo_market",
    feed: { kind: "market_latest" },
    webPath: "/market",
  },
  /** 키워드 플래너 2026-12-03: 세부 여행·앙헬레스 한국 1천~1만, 마닐라·보라카이·클락 여행·세부 스쿠버다이빙 100~1천 */
  "philippines-travel": {
    slug: "philippines-travel",
    keyPrefix: "seo_travel",
    feed: { kind: "lounge_topics", topicSlugs: ["travel"] },
    webPath: "/philife",
  },
  /** 필리핀·마닐라·클락 골프 한국 100~1천 */
  "philippines-golf": {
    slug: "philippines-golf",
    keyPrefix: "seo_golf",
    feed: { kind: "lounge_topics", topicSlugs: ["golf"] },
    webPath: "/philife",
  },
  /** 필리핀·마닐라 한국식당·필리핀 배달 10~100 (필리핀·한국) */
  "philippines-korean-food": {
    slug: "philippines-korean-food",
    keyPrefix: "seo_food",
    feed: { kind: "lounge_topics", topicSlugs: ["food"] },
    webPath: "/stores",
  },
  /** 키워드 플래너 2026-12-03 필리핀: angeles city·clark pampanga 1만~10만, angeles city news·things to do·room/house for rent angeles 100~1천 · 한국 「앙헬레스」 1천~1만 */
  "angeles-clark": {
    slug: "angeles-clark",
    keyPrefix: "seo_angeles",
    /** 글 목록 없음 — 운영 DB 2026-12-03 라운지 공개 글 중 앙헬레스·클락 지역 0개(케손 41·칼루칸 22·마닐라 13). 다른 지역 글을 앙헬레스 화면에 보이지 않는다(독립 감사). 지역 글이 생기면 지역 필터로 켠다 */
    feed: { kind: "none" },
    webPath: "/philife",
  },
};

export function isSeoLandingSlug(v: string | null | undefined): v is SeoLandingSlug {
  return typeof v === "string" && (SEO_LANDING_SLUGS as readonly string[]).includes(v);
}

export function isSeoLandingLanguage(v: string | null | undefined): v is SeoLandingLanguage {
  return typeof v === "string" && (SEO_LANDING_LANGUAGES as readonly string[]).includes(v);
}

export function seoLandingPath(lang: SeoLandingLanguage, slug: SeoLandingSlug): string {
  return `/${lang}/${slug}`;
}

/** proxy → 루트 레이아웃: 키워드 화면 주소 언어(`<html lang>`) — 검색 감사 F5 */
export const SEO_ROUTE_LANG_HEADER = "x-dibay-route-lang" as const;

/** 등록된 키워드 화면이면 주소 언어, 아니면 null */
export function seoLandingRouteLanguage(pathname: string): SeoLandingLanguage | null {
  const m = /^\/(ko|en)\/([a-z0-9-]+)\/?$/.exec(pathname);
  return m && isSeoLandingSlug(m[2]) ? (m[1] as SeoLandingLanguage) : null;
}

/** 공개 접근 정책(`guest-browse-access-policy`)용 — 등록된 키워드 화면 주소만 true */
export function isSeoLandingPath(pathname: string): boolean {
  const m = /^\/(ko|en)\/([a-z0-9-]+)\/?$/.exec(pathname);
  return Boolean(m && isSeoLandingSlug(m[2]));
}

/** 같은 화면의 언어별 주소 — metadata `alternates.languages` (x-default = 한국어: 주 대상이 필리핀 거주 한국인) */
export function seoLandingAlternates(origin: string, slug: SeoLandingSlug): Record<string, string> {
  return {
    ko: `${origin}${seoLandingPath("ko", slug)}`,
    en: `${origin}${seoLandingPath("en", slug)}`,
    "x-default": `${origin}${seoLandingPath("ko", slug)}`,
  };
}

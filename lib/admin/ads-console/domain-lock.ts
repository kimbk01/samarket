/**
 * 광고 범위판 — 공통 광고 화면 부품을 한 도메인으로 고정해 그 도메인 작업 공간 주소 아래 연다
 * (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §5-1 2번 · §5-2 「광고 [공통 범위판]」 · 시안 §4-7).
 * 같은 API·같은 부품 · 새 원장·복사 데이터 없음. 고정 인자가 없으면 공통 화면 동작은 그대로다.
 * Client-safe 순수 정의만.
 */

/**
 * 범위판이 있는 도메인 — 정보 공유(community) · 마켓(trade) · 배달(delivery)
 * (어드민 감사 6단계 G11 · 설계 `admin-full-audit-2026-12-03.md` §5-6 · §9 결정 1: 마켓·배달도 정보 공유와 같은 부품·같은 방식).
 */
export type AdsConsoleLockedDomain = "community" | "trade" | "delivery";
export const ADS_CONSOLE_LOCKED_DOMAINS: readonly AdsConsoleLockedDomain[] = ["community", "trade", "delivery"];

export type AdsConsoleLockedPaths = {
  list: string;
  approvals: string;
  placements: string;
  products: string;
  newAd: string;
  /** 이벤트 범위판 — 없으면 null (배달: 이벤트 범위판 없음 → 공통 이벤트 주소 그대로) */
  events: string | null;
  /** 알림 범위판 — 없으면 null (마켓·배달: 알림 범위판 없음) */
  notifications: string | null;
};

/** 범위판 주소 — 목록 · 승인 대기 · 자리·순서 · 상품·가격 · 광고 등록 · 이벤트 · 알림 */
export const ADS_CONSOLE_LOCKED_PATHS: Readonly<Record<AdsConsoleLockedDomain, AdsConsoleLockedPaths>> = {
  community: {
    list: "/admin/community/ads",
    approvals: "/admin/community/ads/approvals",
    placements: "/admin/community/ads/placements",
    products: "/admin/community/ads/products",
    newAd: "/admin/community/ads/new",
    events: "/admin/community/events",
    notifications: "/admin/community/notifications",
  },
  trade: {
    list: "/admin/trade/ads",
    approvals: "/admin/trade/ads/approvals",
    placements: "/admin/trade/ads/placements",
    products: "/admin/trade/ads/products",
    newAd: "/admin/trade/ads/new",
    events: "/admin/trade/events",
    notifications: null,
  },
  delivery: {
    list: "/admin/delivery/ads",
    approvals: "/admin/delivery/ads/approvals",
    placements: "/admin/delivery/ads/placements",
    products: "/admin/delivery/ads/products",
    newAd: "/admin/delivery/ads/new",
    events: null,
    notifications: null,
  },
};

/**
 * 범위판에서 고를 수 있는 광고 종류 — 시안 §4-7 「🔒 정보 공유 종류: 상위노출 · 피드 배너 · 팝업 · 당겨서 새로고침 · 이벤트」.
 * 마켓 = 원장 도메인이 trade 가 될 수 있는 종류(상위노출·피드 배너·이벤트 피드 배너 + 노출 위치가 TRADE 뿐인 운영 팝업·당겨서 새로고침).
 * 배달 = DIPICK 배너·매장 홍보 + 매장 팝업·노출 위치가 DELIVERY 뿐인 운영 팝업·당겨서 새로고침.
 * 다른 서비스 전용 종류(내정보 배너·인트로·홈 배너 등)는 고정 화면의 선택지에 두지 않는다.
 */
export const ADS_CONSOLE_LOCKED_DOMAIN_GROUPS: Readonly<Record<AdsConsoleLockedDomain, readonly string[]>> = {
  community: ["promotion", "feed_banner", "popup", "ptr", "event_banner"],
  trade: ["promotion", "feed_banner", "popup", "ptr", "event_banner"],
  delivery: ["dipick_banner", "dipick_sponsored", "popup", "ptr"],
};

/** 범위 → 자리 정의(`placement-registry.ts`)의 도메인 이름 (배달 자리는 dipick) */
export const ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN: Readonly<Record<AdsConsoleLockedDomain, "community" | "trade" | "dipick">> = {
  community: "community",
  trade: "trade",
  delivery: "dipick",
};

/** 자리 도메인(placement-registry)이 그 범위인지 — 범위판 등록·자리 순서·자리 화면 공용 (배달 범위 = dipick 자리) */
export function adsConsoleSpotDomainInScope(spotDomain: string | null | undefined, scope: AdsConsoleLockedDomain): boolean {
  return spotDomain === ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN[scope];
}

/** 범위 → 상품·가격 탭 (`products-model.ts` PRODUCTS_TABS_V4) — 배달 = DIPICK 상품 + 매장 팝업 상품(매장 팝업은 원장 delivery) */
export const ADS_CONSOLE_LOCKED_PRODUCT_TABS: Readonly<
  Record<AdsConsoleLockedDomain, readonly ("community" | "trade" | "dipick" | "popup")[]>
> = {
  community: ["community"],
  trade: ["trade"],
  delivery: ["dipick", "popup"],
};

/** 범위판 「광고 등록」 주소 — 등록 화면의 기존 `?domain=` 방식으로 도메인을 미리 채운다 */
export function adsConsoleLockedNewHref(domain: AdsConsoleLockedDomain): string {
  return `${ADS_CONSOLE_LOCKED_PATHS[domain].newAd}?domain=${domain}`;
}

/**
 * 범위판 안 링크 주소 바꾸기 — 공통 광고·이벤트 주소를 같은 부품을 여는 범위판 주소로 (설계 v2 §5-1 「밖으로 나감 0」).
 * 범위판 주소가 없는 곳(운영 팝업 옛 상세 등)은 그대로 둔다. 쿼리·해시는 유지한다.
 */
const LOCK_PREFIXES: ReadonlyArray<readonly [string, keyof AdsConsoleLockedPaths]> = [
  ["/admin/advertising/ads", "list"],
  ["/admin/advertising/approvals", "approvals"],
  ["/admin/advertising/placements", "placements"],
  ["/admin/advertising/products", "products"],
  ["/admin/advertising/new", "newAd"],
  ["/admin/platform-events", "events"],
];

export function adsConsoleLockedHref(href: string, domain: AdsConsoleLockedDomain): string {
  const paths = ADS_CONSOLE_LOCKED_PATHS[domain];
  for (const [prefix, key] of LOCK_PREFIXES) {
    if (href === prefix || href.startsWith(`${prefix}/`) || href.startsWith(`${prefix}?`) || href.startsWith(`${prefix}#`)) {
      const target = paths[key];
      // 범위판 주소가 없는 곳(배달 이벤트 등)은 그대로
      return target ? `${target}${href.slice(prefix.length)}` : href;
    }
  }
  // 알림 상세(`/admin/notifications/<id>`)만 — 보내기·수정(`/create`)은 범위판에 수정 화면이 없어 그대로
  const m = /^\/admin\/notifications\/([^/?#]+)(.*)$/.exec(href);
  if (m && m[1] !== "create" && paths.notifications) return `${paths.notifications}/${m[1]}${m[2]}`;
  return href;
}

/** 범위판이면 바꾸고, 아니면 그대로 (공통 화면 동작 100% 유지) */
export function adsConsoleScopedHref(href: string, domain: AdsConsoleLockedDomain | null | undefined): string {
  return domain ? adsConsoleLockedHref(href, domain) : href;
}

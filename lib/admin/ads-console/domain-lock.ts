/**
 * 광고 범위판 — 공통 광고 화면 부품을 한 도메인으로 고정해 그 도메인 작업 공간 주소 아래 연다
 * (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §5-1 2번 · §5-2 「광고 [공통 범위판]」 · 시안 §4-7).
 * 같은 API·같은 부품 · 새 원장·복사 데이터 없음. 고정 인자가 없으면 공통 화면 동작은 그대로다.
 * Client-safe 순수 정의만.
 */

/** 지금 범위판이 있는 도메인 = 정보 공유(community)만 */
export type AdsConsoleLockedDomain = "community";

/** 범위판 주소 — 목록 · 승인 대기 · 자리·순서 · 상품·가격 · 광고 등록 · 이벤트 */
export const ADS_CONSOLE_LOCKED_PATHS: Readonly<
  Record<
    AdsConsoleLockedDomain,
    { list: string; approvals: string; placements: string; products: string; newAd: string; events: string; notifications: string }
  >
> = {
  community: {
    list: "/admin/community/ads",
    approvals: "/admin/community/ads/approvals",
    placements: "/admin/community/ads/placements",
    products: "/admin/community/ads/products",
    newAd: "/admin/community/ads/new",
    events: "/admin/community/events",
    notifications: "/admin/community/notifications",
  },
};

/**
 * 범위판에서 고를 수 있는 광고 종류 — 시안 §4-7 「🔒 정보 공유 종류: 상위노출 · 피드 배너 · 팝업 · 당겨서 새로고침 · 이벤트」.
 * 다른 서비스 전용 종류(DIPICK 배너·매장 홍보·내정보 배너·인트로·홈 배너)는 고정 화면의 선택지에 두지 않는다.
 */
export const ADS_CONSOLE_LOCKED_DOMAIN_GROUPS: Readonly<Record<AdsConsoleLockedDomain, readonly string[]>> = {
  community: ["promotion", "feed_banner", "popup", "ptr", "event_banner"],
};

/** 범위판 「광고 등록」 주소 — 등록 화면의 기존 `?domain=` 방식으로 도메인을 미리 채운다 */
export function adsConsoleLockedNewHref(domain: AdsConsoleLockedDomain): string {
  return `${ADS_CONSOLE_LOCKED_PATHS[domain].newAd}?domain=${domain}`;
}

/**
 * 범위판 안 링크 주소 바꾸기 — 공통 광고·이벤트 주소를 같은 부품을 여는 범위판 주소로 (설계 v2 §5-1 「밖으로 나감 0」).
 * 범위판 주소가 없는 곳(운영 팝업 옛 상세 등)은 그대로 둔다. 쿼리·해시는 유지한다.
 */
const LOCK_PREFIXES: ReadonlyArray<readonly [string, keyof (typeof ADS_CONSOLE_LOCKED_PATHS)["community"]]> = [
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
      return `${paths[key]}${href.slice(prefix.length)}`;
    }
  }
  // 알림 상세(`/admin/notifications/<id>`)만 — 보내기·수정(`/create`)은 범위판에 수정 화면이 없어 그대로
  const m = /^\/admin\/notifications\/([^/?#]+)(.*)$/.exec(href);
  if (m && m[1] !== "create") return `${paths.notifications}/${m[1]}${m[2]}`;
  return href;
}

/** 범위판이면 바꾸고, 아니면 그대로 (공통 화면 동작 100% 유지) */
export function adsConsoleScopedHref(href: string, domain: AdsConsoleLockedDomain | null | undefined): string {
  return domain ? adsConsoleLockedHref(href, domain) : href;
}

/**
 * 광고 15종 → 화면 종류·도메인·광고주 구분·결제 단위·편집 화면 (impl-spec §1 표 · 설계 2절·3절·5-2).
 * 순수 함수 (서버·화면·시험 공용).
 */
import type {
  AdsConsoleAdvertiserClass,
  AdsConsoleCurrency,
  AdsConsoleDomain,
  AdsConsoleKind,
  AdsConsoleKindGroup,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";

/** 종류 → 화면 종류 이름 (설계 3절 용어 사전) */
export const ADS_CONSOLE_KIND_GROUP: Readonly<Record<AdsConsoleKind, AdsConsoleKindGroup>> = {
  trade_promotion: "promotion",
  community_promotion: "promotion",
  feed_member: "feed_banner",
  feed_admin: "feed_banner",
  feed_event: "event_banner",
  delivery_banner: "dipick_banner",
  delivery_sponsored: "dipick_sponsored",
  popup_admin: "popup",
  popup_owner: "popup",
  ptr: "ptr",
  event_hero: "event_banner",
  my_banner: "my_banner",
  intro: "intro",
  home_banner: "home_banner",
};

export function adsConsoleKindsOfGroup(group: AdsConsoleKindGroup): AdsConsoleKind[] {
  return (Object.keys(ADS_CONSOLE_KIND_GROUP) as AdsConsoleKind[]).filter((k) => ADS_CONSOLE_KIND_GROUP[k] === group);
}

/**
 * 원장 도메인(trade·community·delivery·platform·mypage) → 화면 도메인.
 * platform·mypage = 앱 공통. 모르는 값도 앱 공통.
 */
export function adsConsoleDomainOfLedger(ledgerDomain: string | null | undefined): AdsConsoleDomain {
  const d = String(ledgerDomain ?? "").trim().toLowerCase();
  if (d === "trade") return "trade";
  if (d === "community") return "community";
  if (d === "delivery") return "delivery";
  return "common";
}

/**
 * 주소 `?domain=` 값 → 화면 도메인. 옛 주소 값(platform·mypage·dipick·lounge·market)도 받는다 (끊긴 링크 0).
 */
export function parseAdsConsoleDomainParam(raw: string | null | undefined): AdsConsoleDomain | null {
  const d = String(raw ?? "").trim().toLowerCase();
  if (!d || d === "all") return null;
  if (d === "trade" || d === "market") return "trade";
  if (d === "community" || d === "lounge" || d === "philife") return "community";
  if (d === "delivery" || d === "dipick" || d === "stores") return "delivery";
  if (d === "common" || d === "platform" || d === "mypage" || d === "app") return "common";
  return null;
}

/** 원장 광고주 형(member·store·operator·event·unknown) → 광고주 구분. 이벤트 = 운영 광고 · 신청 기록 없는 회원 캠페인 = 회원 광고. */
export function adsConsoleAdvertiserClassOf(advertiserType: string | null | undefined): AdsConsoleAdvertiserClass {
  const t = String(advertiserType ?? "").trim().toLowerCase();
  if (t === "member" || t === "unknown") return "member";
  if (t === "store") return "store";
  return "operator";
}

/**
 * 피드 배너 캠페인 → 원장 종류·상세 id·광고주 형 (원장 SQL `admin_ads_ledger_rows`/`admin_ads_ledger_row` 의 feed_request·feed_campaign 칸과 같은 순서).
 * 1) 신청 기록이 있는 캠페인 = 회원 신청 행(feed_member · 신청 id · member)
 * 2) 이벤트 배포에 연결 = feed_event (event → 운영 광고)
 * 3) source MEMBER_REQUESTED(신청 기록 없음) = feed_member · 캠페인 id · unknown(→ 회원 광고)
 * 4) 그 밖 = feed_admin (운영 광고)
 * 제재 화면·광고 상세가 같은 종류·구분을 보이게 한다.
 */
export function adsConsoleFeedCampaignIdentity(input: {
  campaignId: string;
  /** 캠페인 request_id 이면서 feed_ad_requests 에 실제 있는 신청 id (없으면 null) */
  existingRequestId: string | null;
  eventLinked: boolean;
  source: string | null | undefined;
}): { kind: "feed_member" | "feed_event" | "feed_admin"; adId: string; advertiserClass: AdsConsoleAdvertiserClass } {
  if (input.existingRequestId) {
    return { kind: "feed_member", adId: input.existingRequestId, advertiserClass: adsConsoleAdvertiserClassOf("member") };
  }
  if (input.eventLinked) {
    return { kind: "feed_event", adId: input.campaignId, advertiserClass: adsConsoleAdvertiserClassOf("event") };
  }
  if (String(input.source ?? "").trim().toUpperCase() === "MEMBER_REQUESTED") {
    return { kind: "feed_member", adId: input.campaignId, advertiserClass: adsConsoleAdvertiserClassOf("unknown") };
  }
  return { kind: "feed_admin", adId: input.campaignId, advertiserClass: adsConsoleAdvertiserClassOf("operator") };
}

/** 원장 결제 통화(POINT·BUSINESS_CASH·NONE) → 결제 단위 */
export function adsConsoleCurrencyOf(payCurrency: string | null | undefined): AdsConsoleCurrency {
  const c = String(payCurrency ?? "").trim().toUpperCase();
  if (c === "POINT") return "point";
  if (c === "BUSINESS_CASH") return "cash";
  return "free";
}

/** 원장 상태 탭 → 상태 8개 (DB 값으로만). incomplete = 초안 · waiting(팝업 1위 아님) = 노출 중. */
export function adsConsoleStatusOfLedgerTab(statusTab: string | null | undefined, deleted?: boolean): AdsConsoleStatus {
  if (deleted) return "deleted";
  switch (String(statusTab ?? "").trim().toLowerCase()) {
    case "pending":
      return "pending";
    case "scheduled":
      return "scheduled";
    case "live":
    case "waiting":
      return "live";
    case "incomplete":
    case "draft":
      return "draft";
    case "paused":
      return "paused";
    case "rejected":
      return "rejected";
    case "deleted":
      return "deleted";
    default:
      return "ended";
  }
}

const enc = encodeURIComponent;

/**
 * 「자세히 편집」 — 종류별 기존 편집 화면 (옛 목록 주소는 새 화면으로 넘기지만 편집 상세는 그대로 남긴다).
 * 편집 화면이 없는 종류(상위노출)는 null.
 */
export function adsConsoleEditHref(input: {
  kind: AdsConsoleKind;
  id: string;
  family?: string | null;
  linkedRequestId?: string | null;
  linkedCampaignId?: string | null;
  advertiserId?: string | null;
}): string | null {
  const id = enc(input.id);
  switch (input.kind) {
    case "trade_promotion":
    case "community_promotion":
      return null;
    case "feed_member":
      return `/admin/feed-ad-requests/${enc(input.linkedRequestId || input.id)}`;
    case "feed_admin":
    case "feed_event":
      return `/admin/feed-ads/${enc(input.linkedCampaignId || input.id)}/edit`;
    case "delivery_banner":
    case "delivery_sponsored":
      return `/admin/delivery-ads/${id}`;
    case "popup_admin":
      return `/admin/platform-popup/${id}`;
    case "popup_owner":
      return input.family === "popup_request"
        ? `/admin/platform-popup/requests/${id}`
        : `/admin/platform-popup/${id}`;
    case "ptr":
      return `/admin/ptr-reveal-ads/${id}`;
    case "event_hero":
      return input.advertiserId ? `/admin/platform-events/${enc(input.advertiserId)}` : "/admin/platform-events";
    case "my_banner":
      return `/admin/my/banners/${id}/edit`;
    case "intro":
      return "/admin/platform-promotion/intro";
    case "home_banner":
      return "/admin/menus/home-layout";
    default:
      return null;
  }
}

/**
 * 「복사」 — 광고 등록 화면(C2 `/admin/advertising/new/[종류]`)으로 원본 id 를 넘긴다(`copyFrom`).
 * 팝업·당겨서 새로고침은 기존 복사 API 를 쓴다(조치 API). 등록 종류가 없는 광고는 등록 첫 화면.
 */
export function adsConsoleCopyHref(kind: AdsConsoleKind, id: string, domain?: AdsConsoleDomain | null): string {
  const slug =
    kind === "feed_admin" || kind === "feed_member"
      ? domain === "trade"
        ? "feed_trade"
        : "feed_community"
      : kind === "feed_event" || kind === "event_hero"
        ? "event_banner"
        : kind === "delivery_banner" || kind === "my_banner" || kind === "intro" || kind === "home_banner" || kind === "ptr"
          ? kind
          : kind === "popup_admin"
            ? "popup"
            : null;
  return slug ? `/admin/advertising/new/${slug}?copyFrom=${enc(id)}` : "/admin/advertising/new";
}

/** 광고 상세 주소 — 하나뿐인 정의 (전체 광고 · 승인 대기 · 결제·환불 내역 · 제재 화면 공용) */
export function adsConsoleDetailHref(kind: AdsConsoleKind | string, id: string): string {
  return `/admin/advertising/ads/${enc(kind)}/${enc(id)}`;
}

/** 전체 광고 거른 주소 (현황 숫자 · 도메인 메뉴 링크) */
export function adsConsoleListHref(q: Record<string, string | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/admin/advertising/ads?${s}` : "/admin/advertising/ads";
}

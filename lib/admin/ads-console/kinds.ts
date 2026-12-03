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

/** 노출 위치로 범위가 정해지는 운영 팝업·당겨서 새로고침 종류 (원장 popup_campaign · ptr 행) */
export const ADS_LEDGER_SURFACE_SCOPED_KINDS = ["popup_admin", "ptr"] as const;

/**
 * 노출 위치 한 곳으로 서비스가 정해지는 위치 → 화면 도메인 (어드민 감사 6단계 G11 · §5-6 「노출 위치가 TRADE 뿐이면 trade,
 * DELIVERY 뿐이면 delivery」). 원장 함수(20271202250100)는 이 행을 'platform' 으로 주므로 웹이 같은 규칙으로 다시 나눈다 —
 * DB 함수를 바꾸지 않아 적용 전·후 배포가 같은 결과 (`action-scope.ts` ADS_SCOPE_POPUP_SURFACES 와 같은 표).
 */
export const ADS_LEDGER_SINGLE_SURFACE_DOMAIN: Readonly<Record<string, "trade" | "delivery">> = {
  TRADE: "trade",
  DELIVERY: "delivery",
};

/**
 * 원장 행 → 화면 도메인. 원장 도메인이 platform 인 운영 팝업·당겨서 새로고침 중 노출 위치(`popup_surfaces`, 정렬된 ',' 이음 ·
 * 캠페인·위치 UNIQUE)가 TRADE 하나면 마켓, DELIVERY 하나면 배달. 그 밖은 `adsConsoleDomainOfLedger` 그대로.
 */
export function adsConsoleDomainOfLedgerRow(r: {
  ledger_domain?: unknown;
  kind?: unknown;
  popup_surfaces?: unknown;
}): AdsConsoleDomain {
  const base = adsConsoleDomainOfLedger(r.ledger_domain == null ? null : String(r.ledger_domain));
  if (base !== "common" || String(r.ledger_domain ?? "").trim().toLowerCase() !== "platform") return base;
  if (!(ADS_LEDGER_SURFACE_SCOPED_KINDS as readonly string[]).includes(String(r.kind ?? ""))) return base;
  const surfaces = String(r.popup_surfaces ?? "")
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  return surfaces.length === 1 ? (ADS_LEDGER_SINGLE_SURFACE_DOMAIN[surfaces[0]!] ?? base) : base;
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
 * 「수정」 — 광고 상세 화면의 수정 모드(`?edit=1`)로 연다 (설계 v4 §5-1·§6-3).
 * 예외: 운영 팝업(popup_admin) = 옛 팝업 상세 화면(형태 선택·그림 전체형 — #755 전 그대로 · 설계 v3 2026-12-01).
 * 수정 폼은 상세 화면이 그린다(작업자 B). 다른 인자는 예전 호출 모양과 맞추려고 받기만 한다.
 */
export function adsConsoleEditHref(input: {
  kind: AdsConsoleKind;
  id: string;
  family?: string | null;
  linkedRequestId?: string | null;
  linkedCampaignId?: string | null;
  advertiserId?: string | null;
}): string {
  // 운영 팝업 수정 = 옛 팝업 상세 화면(형태 선택·그림 전체형·투명 그림) — #755 전 그대로 되돌림 (설계 v3 · Owner 「v3대로 진행」 2026-12-01)
  if (input.kind === "popup_admin") return `/admin/platform-popup/${enc(input.id)}`;
  return `${adsConsoleDetailHref(input.kind, input.id)}?edit=1`;
}

/** 「복사」 주소 값 `copyFrom=<종류>:<id>` (광고 등록 화면이 원본을 읽어 폼을 채우고 초안으로 저장한다 · 설계 v4 §5-1) */
export function adsConsoleCopyFromValue(kind: AdsConsoleKind, id: string): string {
  return `${kind}:${id}`;
}

/** `copyFrom` 값 → 종류·id (모르는 값 = null) */
export function parseAdsConsoleCopyFrom(raw: string | null | undefined): { kind: AdsConsoleKind; id: string } | null {
  const s = String(raw ?? "").trim();
  const at = s.indexOf(":");
  if (at <= 0) return null;
  const kind = s.slice(0, at);
  const id = s.slice(at + 1);
  if (!id || !/^[0-9A-Za-z_-]{1,80}$/.test(id)) return null;
  return (Object.keys(ADS_CONSOLE_KIND_GROUP) as string[]).includes(kind) ? { kind: kind as AdsConsoleKind, id } : null;
}

/**
 * 「복사」 — 운영 광고 전 종류: 광고 등록 화면 `/admin/advertising/new?copyFrom=<종류>:<id>` (작업자 B 가 원본 값을 채운다).
 * 세 번째 인자(도메인)는 예전 호출 모양과 맞추려고 받기만 한다.
 */
export function adsConsoleCopyHref(kind: AdsConsoleKind, id: string, domain?: AdsConsoleDomain | null): string {
  void domain;
  return `/admin/advertising/new?copyFrom=${kind}:${enc(id)}`;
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

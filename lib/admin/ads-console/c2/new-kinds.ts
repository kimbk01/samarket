/**
 * 광고 어드민 C2 — 「광고 등록」 종류 (설계 plan.html v3 §4 「광고 등록」 · impl-spec §2).
 * 운영 광고 등록 하나: 종류 → 나오는 곳 → 그림 → 연결 → 기간 → 노출 시작/예약/초안.
 * 각 종류는 기존 만들기 화면(엔진)을 그대로 쓴다 — 여기서는 종류 목록·순서·주소만 둔다.
 */
export type AdsNewKind =
  | "feed_community"
  | "feed_trade"
  | "delivery_banner"
  | "popup"
  | "ptr"
  | "event_banner"
  | "my_banner"
  | "intro"
  | "home_banner";

export const ADS_NEW_KINDS: readonly AdsNewKind[] = [
  "feed_community",
  "feed_trade",
  "delivery_banner",
  "popup",
  "ptr",
  "event_banner",
  "my_banner",
  "intro",
  "home_banner",
] as const;

export function isAdsNewKind(v: unknown): v is AdsNewKind {
  return typeof v === "string" && (ADS_NEW_KINDS as readonly string[]).includes(v);
}

export function adsNewKindHref(kind: AdsNewKind): string {
  return `/admin/advertising/new/${kind}`;
}

/** 등록 단계 (설계 §4) — 모든 종류 같은 순서로 안내 */
export const ADS_NEW_STEPS = ["placement", "creative", "link", "period", "publish"] as const;
export type AdsNewStep = (typeof ADS_NEW_STEPS)[number];

/** 예전 도메인 쿼리(`?domain=community|trade|delivery|popup`) → 종류 (옛 「광고 만들기」 링크 호환) */
export function adsNewKindFromLegacyDomain(raw: string | null | undefined): AdsNewKind | null {
  switch (String(raw ?? "").trim().toLowerCase()) {
    case "community":
      return "feed_community";
    case "trade":
      return "feed_trade";
    case "delivery":
      return "delivery_banner";
    case "popup":
      return "popup";
    default:
      return null;
  }
}

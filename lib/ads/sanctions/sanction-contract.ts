/**
 * 광고 제재 계약 — 순수 값·형만 (서버·화면·시험 공용).
 * 설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §7 · impl-spec §6 · 마이그레이션 20271201120000.
 * 문구는 카탈로그 `lib/i18n/catalog/ads-sanction-1201.ts` 키로만.
 */
import type { MessageKey } from "@/lib/i18n/messages";

/** 구매·신청 차단 응답 오류 코드 (403) */
export const AD_RESTRICTED_ERROR = "ad_restricted" as const;
/** 차단 안내 문구 키 (회원·사장님 오류 키 표가 같은 키를 쓴다) */
export const AD_RESTRICTED_MESSAGE_KEY: MessageKey = "ads_sanction_err_restricted";

/** 사유 코드 5개 — DB check 와 같은 값 */
export const AD_SANCTION_REASON_CODES = [
  "false_ad",
  "banned_category",
  "copyright",
  "report_accumulated",
  "other",
] as const;
export type AdSanctionReasonCode = (typeof AD_SANCTION_REASON_CODES)[number];

export function isAdSanctionReasonCode(v: unknown): v is AdSanctionReasonCode {
  return typeof v === "string" && (AD_SANCTION_REASON_CODES as readonly string[]).includes(v);
}

export const AD_SANCTION_REASON_LABEL_KEY: Record<AdSanctionReasonCode, MessageKey> = {
  false_ad: "ads_sanction_reason_false_ad",
  banned_category: "ads_sanction_reason_banned_category",
  copyright: "ads_sanction_reason_copyright",
  report_accumulated: "ads_sanction_reason_report_accumulated",
  other: "ads_sanction_reason_other",
};

/** 광고 제한 대상 */
export type AdRestrictionSubjectType = "member" | "store";

export function isAdRestrictionSubjectType(v: unknown): v is AdRestrictionSubjectType {
  return v === "member" || v === "store";
}

/** 광고 제한 기간 3개 (7일 · 30일 · 영구) */
export const AD_RESTRICTION_DURATIONS = ["7d", "30d", "permanent"] as const;
export type AdRestrictionDuration = (typeof AD_RESTRICTION_DURATIONS)[number];

export function isAdRestrictionDuration(v: unknown): v is AdRestrictionDuration {
  return typeof v === "string" && (AD_RESTRICTION_DURATIONS as readonly string[]).includes(v);
}

export const AD_RESTRICTION_DURATION_LABEL_KEY: Record<AdRestrictionDuration, MessageKey> = {
  "7d": "ads_sanction_duration_7d",
  "30d": "ads_sanction_duration_30d",
  permanent: "ads_sanction_duration_permanent",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** 기간 → 끝 시각 (영구 = null) */
export function adRestrictionEndsAt(duration: AdRestrictionDuration, startsAt: Date): string | null {
  if (duration === "permanent") return null;
  const days = duration === "7d" ? 7 : 30;
  return new Date(startsAt.getTime() + days * DAY_MS).toISOString();
}

export type AdRestrictionState = "active" | "lifted" | "expired";

/**
 * 한 행의 지금 상태 — DB 함수 ad_advertiser_is_restricted 와 같은 판정(해제 없음 · 끝 시각 전).
 * 등록은 항상 starts_at = 지금이라 「시작 전」 상태는 없다.
 */
export function adRestrictionState(
  row: { ends_at: string | null; lifted_at: string | null },
  now: Date = new Date()
): AdRestrictionState {
  if (row.lifted_at) return "lifted";
  if (row.ends_at && Date.parse(row.ends_at) <= now.getTime()) return "expired";
  return "active";
}

/** 화면 한 행 (GET 응답) */
export type AdRestrictionListRow = {
  id: string;
  subjectType: AdRestrictionSubjectType;
  subjectId: string;
  subjectName: string | null;
  startsAt: string;
  endsAt: string | null;
  reasonCode: AdSanctionReasonCode;
  memo: string | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: string | null;
  state: AdRestrictionState;
};

/**
 * 제재 종료가 되는 광고 종류 (impl-spec §1 내부 키). 광고주가 있는 유료 광고 + 운영 팝업·당겨서 새로고침·운영 피드 배너.
 * 이벤트 배너·내정보 배너·인트로·홈 배너·이벤트 피드 배너는 제재 대상이 아니다(광고주 없음 — 종료/삭제로 처리).
 */
export const AD_SANCTION_END_KINDS = [
  "trade_promotion",
  "community_promotion",
  "feed_member",
  "feed_admin",
  "delivery_banner",
  "delivery_sponsored",
  "popup_owner",
  "popup_admin",
  "ptr",
] as const;
export type AdSanctionEndKind = (typeof AD_SANCTION_END_KINDS)[number];

export function isAdSanctionEndKind(v: unknown): v is AdSanctionEndKind {
  return typeof v === "string" && (AD_SANCTION_END_KINDS as readonly string[]).includes(v);
}

export const AD_SANCTION_KIND_LABEL_KEY: Record<AdSanctionEndKind, MessageKey> = {
  trade_promotion: "ads_sanction_kind_trade_promotion",
  community_promotion: "ads_sanction_kind_community_promotion",
  feed_member: "ads_sanction_kind_feed_banner",
  feed_admin: "ads_sanction_kind_feed_banner",
  delivery_banner: "ads_sanction_kind_delivery_banner",
  delivery_sponsored: "ads_sanction_kind_delivery_sponsored",
  popup_owner: "ads_sanction_kind_popup",
  popup_admin: "ads_sanction_kind_popup",
  ptr: "ads_sanction_kind_ptr",
};

/** 제재 종료 = 환급 0 귀책 (기존 종료 함수마다 받는 값) — impl-spec §6 */
export const AD_SANCTION_NO_REFUND_FAULT = {
  promotion: "member",
  feed: "member",
  delivery: "owner",
  popupOwner: "owner",
} as const;

/** 광고 상세 주소 (C1 · impl-spec §2) */
export function adsConsoleItemHref(kind: string, id: string): string {
  return `/admin/advertising/ads/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
}

/** 제재 종료 기록 한 행 */
export type AdSanctionEventRow = {
  id: string;
  adKind: string;
  adId: string;
  reasonCode: AdSanctionReasonCode;
  memo: string | null;
  adminId: string;
  adminName: string | null;
  reportId: string | null;
  refundAmount: number;
  createdAt: string;
};

/** 신고된 피드 배너 한 행 (reports target_type feed_ad → 캠페인) */
export type ReportedFeedAdRow = {
  campaignId: string;
  adKind: "feed_member" | "feed_admin" | "feed_event";
  adId: string;
  name: string | null;
  advertiserName: string | null;
  advertiserClass: "member" | "operator";
  reportCount: number;
  openCount: number;
  lastReportedAt: string;
  latestOpenReportId: string | null;
};

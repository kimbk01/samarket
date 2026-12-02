/**
 * 광고 어드민 통합 콘솔 — 공통 형 (설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §2~§5 · impl-spec §1~§3).
 * 순수 형·상수만 (서버·화면·시험 공용). 문구는 카탈로그 `lib/i18n/catalog/ads-console-1201.ts` 키로만.
 */
import type { AdsLedgerKind } from "@/lib/admin/ads-control-plane/types";

/** 광고 종류 (impl-spec §1 표 1~14). 원장 13종 + 홈 배너(원장 밖 · admin_settings home_layout). */
export type AdsConsoleKind = AdsLedgerKind | "home_banner";

export const ADS_CONSOLE_KINDS: readonly AdsConsoleKind[] = [
  "trade_promotion",
  "community_promotion",
  "feed_member",
  "feed_admin",
  "feed_event",
  "delivery_banner",
  "delivery_sponsored",
  "popup_admin",
  "popup_owner",
  "ptr",
  "event_hero",
  "my_banner",
  "intro",
  "home_banner",
] as const;

export function isAdsConsoleKind(v: unknown): v is AdsConsoleKind {
  return typeof v === "string" && (ADS_CONSOLE_KINDS as readonly string[]).includes(v);
}

/** 화면 종류 이름 (설계 3절 용어 사전 · 10개) — 거름 칩·목록 「종류」 칸 */
export type AdsConsoleKindGroup =
  | "promotion"
  | "feed_banner"
  | "dipick_banner"
  | "dipick_sponsored"
  | "popup"
  | "ptr"
  | "event_banner"
  | "my_banner"
  | "intro"
  | "home_banner";

export const ADS_CONSOLE_KIND_GROUPS: readonly AdsConsoleKindGroup[] = [
  "promotion",
  "feed_banner",
  "dipick_banner",
  "dipick_sponsored",
  "popup",
  "ptr",
  "event_banner",
  "my_banner",
  "intro",
  "home_banner",
] as const;

export function isAdsConsoleKindGroup(v: unknown): v is AdsConsoleKindGroup {
  return typeof v === "string" && (ADS_CONSOLE_KIND_GROUPS as readonly string[]).includes(v);
}

/** 상태 8개 (설계 3절) — DB 값으로만 판정 */
export type AdsConsoleStatus = "draft" | "pending" | "scheduled" | "live" | "paused" | "ended" | "rejected" | "deleted";

export const ADS_CONSOLE_STATUSES: readonly AdsConsoleStatus[] = [
  "draft",
  "pending",
  "scheduled",
  "live",
  "paused",
  "ended",
  "rejected",
  "deleted",
] as const;

/** 목록 상태 묶음 (설계 v4 §6-2) */
export type AdsConsoleStatusGroup = "active" | "closed" | "deleted";
export const ADS_CONSOLE_STATUS_GROUPS: readonly AdsConsoleStatusGroup[] = ["active", "closed", "deleted"] as const;
export const ADS_CONSOLE_STATUS_GROUP_MEMBERS: Readonly<Record<AdsConsoleStatusGroup, readonly AdsConsoleStatus[]>> = {
  active: ["pending", "scheduled", "live", "paused"],
  closed: ["ended", "rejected"],
  deleted: ["deleted"],
};
export function isAdsConsoleStatusGroup(v: unknown): v is AdsConsoleStatusGroup {
  return v === "active" || v === "closed" || v === "deleted";
}

export function isAdsConsoleStatus(v: unknown): v is AdsConsoleStatus {
  return typeof v === "string" && (ADS_CONSOLE_STATUSES as readonly string[]).includes(v);
}

/** 광고주 구분 (설계 2절) */
export type AdsConsoleAdvertiserClass = "member" | "store" | "operator";
export const ADS_CONSOLE_ADVERTISER_CLASSES: readonly AdsConsoleAdvertiserClass[] = ["member", "store", "operator"];

/** 결제 단위 — 포인트 · Cash · 무료 (Coin 은 광고 직접 결제 없음) */
export type AdsConsoleCurrency = "point" | "cash" | "free";
export const ADS_CONSOLE_CURRENCIES: readonly AdsConsoleCurrency[] = ["point", "cash", "free"];

/** 도메인 (설계 3절) — 정보공유 · 마켓 · DIPICK · 앱 공통 */
export type AdsConsoleDomain = "community" | "trade" | "delivery" | "common";
export const ADS_CONSOLE_DOMAINS: readonly AdsConsoleDomain[] = ["community", "trade", "delivery", "common"];

/** 조치 (impl-spec §3 action 목록) + 화면 전용 이동(수정·자세히 편집) */
export type AdsConsoleAction =
  | "approve"
  | "reject"
  | "request_changes"
  | "edit"
  | "start"
  | "pause"
  | "resume"
  | "end"
  | "sanction_end"
  | "extend_free"
  | "extend_paid"
  | "copy"
  | "delete"
  | "undelete";

/**
 * API 가 받는 조치 (`edit` 은 화면 이동이라 제외 · 종료 환급 미리보기 `preview_end` 포함 ·
 * 상위노출 「수정」 = 기간 수정 `edit_period` — 판정 표의 `edit` 버튼이 API 방식일 때만).
 */
export type AdsConsoleApiAction = Exclude<AdsConsoleAction, "edit"> | "preview_end" | "edit_period";

export const ADS_CONSOLE_API_ACTIONS: readonly AdsConsoleApiAction[] = [
  "approve",
  "reject",
  "request_changes",
  "start",
  "pause",
  "resume",
  "end",
  "sanction_end",
  "extend_free",
  "extend_paid",
  "copy",
  "delete",
  "undelete",
  "preview_end",
  "edit_period",
] as const;

export function isAdsConsoleApiAction(v: unknown): v is AdsConsoleApiAction {
  return typeof v === "string" && (ADS_CONSOLE_API_ACTIONS as readonly string[]).includes(v);
}

/** 종료 사유 (설계 3절) — 화면 값 3개 (기간 만료 = 자동이라 고를 수 없음) */
export type AdsConsoleEndReason = "operator" | "advertiser" | "policy";
export const ADS_CONSOLE_END_REASONS: readonly AdsConsoleEndReason[] = ["operator", "advertiser", "policy"];

/** 제재 사유 코드 (impl-spec §6 · D 와 같은 값) */
export type AdsConsoleSanctionReason = "false_ad" | "banned_category" | "copyright" | "report_accumulated" | "other";
export const ADS_CONSOLE_SANCTION_REASONS: readonly AdsConsoleSanctionReason[] = [
  "false_ad",
  "banned_category",
  "copyright",
  "report_accumulated",
  "other",
];

/** 목록 한 행 */
export type AdsConsoleServingBlock = "store_not_eligible" | "event_unavailable";

export type AdsConsoleRow = {
  /**
   * DIPICK 배너·매장 홍보 판(목록 API 가 붙임) — 목록·묶음 조치가 「본 판」으로 보내 동시 처리 보호를 켠다
   * (광고 감사 2026-12-01 · 예전: 서버가 DB 현재값으로 채워 보호가 꺼졌다)
   */
  version?: { lifecycle: string; updatedAt: string } | null;
  /**
   * DIPICK 노출 막힘 이유(목록·상세 API 가 붙임 · 광고 감사 2026-12-01) — 상태는 노출 중·예약인데 앱이 내보내지 않는 이유.
   * store_not_eligible = 매장 비공개·승인 아님 · event_unavailable = 연결 이벤트 끝남·비공개·없음
   */
  servingBlock?: AdsConsoleServingBlock | null;
  /** 인트로 소재 언어(목록·상세 API 가 붙임) — ko·en 이면 그 언어 사용자에게만 나온다 · 모든 언어 = null (광고 감사 2026-12-01) */
  introLocale?: "ko" | "en" | null;
  kind: AdsConsoleKind;
  group: AdsConsoleKindGroup;
  /** 원천 id (원장 source_id · 홈 배너 id) */
  id: string;
  status: AdsConsoleStatus;
  advertiserClass: AdsConsoleAdvertiserClass;
  /** 회원 닉네임 · 매장 이름 · 이벤트 제목 (운영자면 null) */
  advertiserName: string | null;
  advertiserId: string | null;
  domain: AdsConsoleDomain;
  currency: AdsConsoleCurrency;
  /** 포인트 = P · Cash = minor(센타보) */
  payAmount: number | null;
  payStatus: string;
  refundAmount: number | null;
  title: string | null;
  imageUrl: string | null;
  destination: string | null;
  locationKey: string | null;
  locationTarget: string | null;
  locationTargetName: string | null;
  startAt: string | null;
  endAt: string | null;
  impressions: number | null;
  clicks: number | null;
  pausedBy: string | null;
  /** 원장 삭제 종류 (`admin_ad_delete` kind) — 없으면 삭제 불가 */
  deleteKind: string | null;
  linkedRequestId: string | null;
  linkedCampaignId: string | null;
  storeId: string | null;
  isSample: boolean;
  /** 기간이 지나 끝남 (원장 ended_reason = expired 또는 종료 시각 지남) */
  expired: boolean;
  /** 원장 ended_reason (`expired` · `event_inline_not_served` = 이벤트 INLINE 피드 배너, 앱 미노출) — 없으면 null/생략 */
  endedReason?: string | null;
  /** 원장 ops 원문 (live·waiting 구분 등 화면 보조) */
  ops: string | null;
  at: string | null;
};

export type AdsConsoleListFilter = {
  advertiserClass?: AdsConsoleAdvertiserClass | null;
  domain?: AdsConsoleDomain | null;
  kind?: AdsConsoleKind | null;
  group?: AdsConsoleKindGroup | null;
  status?: AdsConsoleStatus | null;
  /** 상태 묶음 (설계 v4 §6-2 거름): 진행 중(승인 대기·예약·노출 중·일시중지) · 종료·반려 · 삭제됨 */
  statusGroup?: AdsConsoleStatusGroup | null;
  currency?: AdsConsoleCurrency | null;
  q?: string | null;
  /** 광고주(회원·매장·이벤트 id) — 옛 원장 `?advertiser=`·`?store_id=` 링크 */
  advertiser?: string | null;
  /** 노출 중·예약 중 3일 안에 끝남 */
  endingSoon?: boolean;
  /** 기간 거름 (PHT 날짜 YYYY-MM-DD) — 광고 기간이 이 범위와 겹치는 행 */
  periodFrom?: string | null;
  periodTo?: string | null;
};

/** 버튼 하나 — 판정 표(`action-matrix.ts`) 결과 */
export type AdsConsoleButton = {
  action: AdsConsoleAction;
  enabled: boolean;
  /** 흐린 버튼 이유 문구 키 (`ads_console_reason_*`) */
  reasonKey: string | null;
  /** api = 조치 API · link = 기존 편집 화면으로 이동 */
  mode: "api" | "link";
  href?: string | null;
  /** 돈이 움직이는 조치 — 누르기 전 금액 미리보기 */
  money: boolean;
  /** 사유 필수 */
  reasonRequired: boolean;
  tone: "primary" | "neutral" | "danger";
  /** 버튼 글자 키 — 없으면 조치 이름(`ads_console_action_<action>`) · 예: 노출 중 삭제 = 「종료하고 삭제」 */
  labelKey?: string | null;
};

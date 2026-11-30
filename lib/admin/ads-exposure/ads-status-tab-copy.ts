/**
 * 광고 상태 이름 단일 정의 (D4 · Owner 「설계안대로 진행」 2026-11-30 · docs/audit/ads-dashboard-live12-fix-design-2026-11-30.md §2 D4).
 * 같은 상태를 대시보드 지표·광고 화면 요약 카드·상태 탭이 같은 이름으로 부른다.
 * 예외: 상위노출 모드의 정지는 회원 제재라 뜻이 달라 「제재 중」(sanctioned).
 */
import type { MessageKey } from "@/lib/i18n/messages";

export const ADS_STATUS_TAB_IDS = [
  "all",
  "pending",
  "live",
  "waiting",
  "incomplete",
  "scheduled",
  "paused",
  "ended",
  "rejected",
  "deleted",
] as const;

export type AdsStatusTabId = (typeof ADS_STATUS_TAB_IDS)[number];

const KEY: Record<AdsStatusTabId, MessageKey> = {
  all: "admin_ads_tab_all",
  pending: "admin_ads_tab_pending",
  live: "admin_ads_tab_live",
  waiting: "admin_ads_tab_waiting",
  incomplete: "admin_ads_tab_incomplete",
  scheduled: "admin_ads_tab_scheduled",
  paused: "admin_ads_tab_paused",
  ended: "admin_ads_tab_ended",
  rejected: "admin_ads_tab_rejected",
  deleted: "admin_ads_tab_deleted",
};

/** 상태 탭 → 문구 키. `boosts`(상위노출) 모드의 정지만 「제재 중」. 모르는 값은 「전체」. */
export function adsStatusTabKey(tab: string, mode?: string): MessageKey {
  if (tab === "paused" && mode === "boosts") return "admin_ads_tab_sanctioned";
  return (KEY as Record<string, MessageKey>)[tab] ?? KEY.all;
}

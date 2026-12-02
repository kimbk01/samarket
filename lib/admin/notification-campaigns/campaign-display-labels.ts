/**
 * 알림 보내기 — 받는 사람·전달 방법·분류 이름표 단일 정의 (알림 1단계 재감사 2026-12-02).
 * 작성 창·목록·발송 내역·상세가 같은 표를 쓴다 — 같은 대상이 화면마다 다른 말로 나오지 않게.
 * 표에 없는 값은 호출처가 원문을 보이지 않고 「—」로 둔다.
 */
import type { CampaignNoticeCategory } from "@/lib/admin/notification-campaigns/campaign-list-kind";
import type { MessageKey } from "@/lib/i18n/message-key";

/** 받는 사람 (목록 필터 순서 그대로) */
export const CAMPAIGN_TARGET_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  all: "admin_notif_s1_target_all",
  marketing_opt_in: "admin_notif_s1_target_opt_in",
  selected_users: "admin_notif_s1_target_selected",
  active_users: "admin_notif_s1_target_active",
  region: "admin_notif_s1_target_region",
};

/** 정보 공유 5단계 D5 — 정보 공유 회원 대상 2종 (문구는 정보 공유 범위판 카탈로그) */
export const CAMPAIGN_COMMUNITY_TARGET_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  community_members: "admin_info_share_scope_n_target_members",
  community_active: "admin_info_share_scope_n_target_active",
};

/** 화면 이름표 — 공통 대상 + 정보 공유 대상 */
export const CAMPAIGN_ALL_TARGET_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  ...CAMPAIGN_TARGET_LABEL_KEYS,
  ...CAMPAIGN_COMMUNITY_TARGET_LABEL_KEYS,
};

/** 전달 방법 */
export const CAMPAIGN_CHANNEL_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  push_and_in_app: "admin_notif_s1_channel_push_and_in_app",
  in_app_only: "admin_notif_s1_channel_in_app_only",
  push_only: "admin_notif_s1_channel_push_only",
  test_only: "admin_notif_s1_channel_test_only",
};

/** 분류 4개 */
export const CAMPAIGN_CATEGORY_LABEL_KEYS: Readonly<Record<CampaignNoticeCategory, MessageKey>> = {
  notice: "admin_notif_s1_cat_notice",
  system: "admin_notif_s1_cat_system",
  update: "admin_notif_s1_cat_update",
  benefit: "admin_notif_s1_cat_benefit",
};

export function campaignTargetLabelKey(target: string | null | undefined): MessageKey | null {
  return (target && CAMPAIGN_ALL_TARGET_LABEL_KEYS[target]) || null;
}

export function campaignChannelLabelKey(channel: string | null | undefined): MessageKey | null {
  return (channel && CAMPAIGN_CHANNEL_LABEL_KEYS[channel]) || null;
}

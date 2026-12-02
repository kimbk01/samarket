/**
 * 거래 게시물 상태 탭·라벨 (설계 v2 §C-2 · §D-3). 클라이언트·서버 공용 — DB 접근 없음.
 * 판매 단계 · 관리자 노출 · 판매자 노출을 섞지 않는다.
 */

import type { MessageKey } from "@/lib/i18n/messages";

export const TRADE_POST_TABS = [
  "all",
  "visible",
  "selling",
  "reserved",
  "sold",
  "admin_hidden",
  "admin_deleted",
  "owner_hidden",
  "owner_deleted",
  "reported",
  "unclassified",
  /** 최종 감사 E7: 주제가 없는 글 (「비활성 주제」와 따로) */
  "no_topic",
  /** 재감사 v2 B-1 · 최종 감사 B1: 판매자 탈퇴 글 = DB 계산 열 `admin_post_seller_withdrawn` — 대시보드 `?tab=withdrawn` */
  "withdrawn",
] as const;
export type TradePostTab = (typeof TRADE_POST_TABS)[number];

/**
 * 게시물 목록 화면 탭 (재감사 v2 시안 「거래 게시물」 순서). `reserved` 는 시안에 없어 화면 탭에서 뺀다
 * — 예전 주소 `?tab=reserved`·대시보드 지표 호환을 위해 탭 키·조건은 남긴다.
 */
export const TRADE_POST_SCREEN_TABS = [
  "all",
  "visible",
  "selling",
  "sold",
  "admin_hidden",
  "admin_deleted",
  "owner_hidden",
  "owner_deleted",
  "reported",
  "unclassified",
  "no_topic",
  "withdrawn",
] as const satisfies readonly TradePostTab[];

/** 탭 이름 — 카탈로그 키 (화면에서 `t(key)`) */
export const TRADE_POST_TAB_LABEL_KEYS: Record<TradePostTab, MessageKey> = {
  all: "admin_trade_post_tab_all",
  visible: "admin_trade_v2_b_tab_visible",
  /** 최종 감사 D13: 이 탭은 노출 글만 센다 — 이름에 기준을 쓴다 */
  selling: "admin_trade_f_tab_selling_visible",
  reserved: "admin_trade_post_tab_reserved",
  /** 최종 감사 D13: 숨김·삭제 글도 센다 — 「(전체)」 */
  sold: "admin_trade_f_tab_sold_all",
  admin_hidden: "admin_trade_post_tab_admin_hidden",
  admin_deleted: "admin_trade_post_tab_admin_deleted",
  owner_hidden: "admin_trade_post_tab_owner_hidden",
  owner_deleted: "admin_trade_post_tab_owner_deleted",
  reported: "admin_trade_post_tab_reported",
  /** 재감사 v2: 「분류 확인 필요」 → 「비활성 주제」 (조건 동일) */
  unclassified: "admin_trade_v2_b_tab_inactive_topic",
  no_topic: "admin_trade_f_tab_no_topic",
  withdrawn: "admin_trade_v2_b_tab_withdrawn",
};

export function parseTradePostTab(raw: string | null | undefined): TradePostTab {
  const v = String(raw ?? "").trim();
  return (TRADE_POST_TABS as readonly string[]).includes(v) ? (v as TradePostTab) : "all";
}

export const TRADE_POST_SORTS = ["latest", "updated", "price_desc", "price_asc", "views"] as const;
export type TradePostSort = (typeof TRADE_POST_SORTS)[number];
export const TRADE_POST_SORT_LABEL_KEYS: Record<TradePostSort, MessageKey> = {
  latest: "admin_trade_post_sort_latest",
  updated: "admin_trade_post_sort_updated",
  price_desc: "admin_trade_post_sort_price_desc",
  price_asc: "admin_trade_post_sort_price_asc",
  views: "admin_trade_post_sort_views",
};
export function parseTradePostSort(raw: string | null | undefined): TradePostSort {
  const v = String(raw ?? "").trim();
  return (TRADE_POST_SORTS as readonly string[]).includes(v) ? (v as TradePostSort) : "latest";
}

export const SELLER_STAGE_LABEL_KEYS: Record<string, MessageKey> = {
  inquiry: "admin_trade_post_stage_inquiry",
  negotiating: "admin_trade_post_stage_negotiating",
  reserved: "admin_trade_post_stage_reserved",
  completed: "admin_trade_post_stage_completed",
};

export const MODERATION_STATE_LABEL_KEYS: Record<string, MessageKey> = {
  visible: "admin_trade_post_moderation_visible",
  admin_hidden: "admin_trade_post_moderation_admin_hidden",
  admin_deleted: "admin_trade_post_moderation_admin_deleted",
};

export const OWNER_STATE_LABEL_KEYS: Record<string, MessageKey> = {
  owner_hidden: "admin_trade_post_owner_state_owner_hidden",
  owner_deleted: "admin_trade_post_owner_state_owner_deleted",
};

/** 관리자 노출 조치 — 현재 상태에서 가능한 조치만 (서버 함수 admin_trade_post_moderate 와 같은 규칙) */
export type TradePostModerationAction = "hide" | "unhide" | "delete" | "undelete";

export function allowedTradePostModerationActions(moderationState: string): TradePostModerationAction[] {
  switch (moderationState) {
    case "visible":
      return ["hide", "delete"];
    case "admin_hidden":
      return ["unhide", "delete"];
    case "admin_deleted":
      return ["undelete"];
    default:
      return [];
  }
}

export const TRADE_POST_MODERATION_ACTION_LABEL_KEYS: Record<TradePostModerationAction, MessageKey> = {
  hide: "admin_trade_post_action_hide",
  unhide: "admin_trade_post_action_unhide",
  delete: "admin_trade_post_action_delete",
  /** D-6: 삭제 취소 = 관리자 숨김으로 돌아감 — 버튼 이름에 결과를 쓴다 */
  undelete: "admin_trade_post_action_undelete",
};

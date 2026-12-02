/**
 * 데이터 초기화 화면 — 세는 항목(표·묶음 이름) → 운영자 이름 카탈로그 키 (감사 v3 6-5).
 * 화면에 DB 표 이름을 그대로 보이지 않는다. 모르는 이름은 「기타 기록」으로 묶고 원래 이름은 「기술 정보」 안에서만.
 * 순수 모듈 (화면·시험 공용).
 */
import type { MessageKey } from "@/lib/i18n/message-key";
import type { DataResetDomain } from "@/lib/admin/data-reset/types";

const COUNT_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  // 요약 detailCounts
  posts: "admin_reset_count_posts",
  comments: "admin_reset_count_comments",
  listings: "admin_reset_count_listings",
  products: "admin_reset_count_products",
  stores: "admin_reset_count_stores",
  rooms: "admin_reset_count_rooms",
  relations: "admin_reset_count_relations",
  profiles: "admin_reset_count_profiles",
  point_ledger: "admin_reset_count_point_ledger",
  business_cash_ledger: "admin_reset_count_cash_ledger",
  gift_instances: "admin_reset_count_gift_instances",
  // 미리보기 planner 키
  community_posts: "admin_reset_count_posts",
  community_comments: "admin_reset_count_comments",
  community_post_likes: "admin_reset_count_post_likes",
  community_post_saves: "admin_reset_count_post_saves",
  community_messenger_rooms_soft: "admin_reset_count_rooms",
  community_messenger_rooms_detach: "admin_reset_count_rooms",
  store_products: "admin_reset_count_products",
  user_social_relations: "admin_reset_count_relations",
  profiles_observed: "admin_reset_count_profiles",
  rooms_general_direct_soft: "admin_reset_count_rooms_direct",
  rooms_group_soft: "admin_reset_count_rooms_group",
  rooms_trade_soft: "admin_reset_count_rooms_trade",
  rooms_trade_detach: "admin_reset_count_rooms_trade",
  rooms_store_order_soft: "admin_reset_count_rooms_order",
  rooms_store_order_detach: "admin_reset_count_rooms_order",
};

/** 「서비스.항목」(전체 초기화 합본) 은 항목 이름만 본다 */
export function dataResetCountLabelKey(rawKey: string): MessageKey {
  const k = rawKey.includes(".") ? rawKey.slice(rawKey.indexOf(".") + 1) : rawKey;
  return COUNT_LABEL_KEYS[k] ?? "admin_reset_count_other";
}

export const DATA_RESET_DOMAIN_LABEL_KEYS: Readonly<Record<DataResetDomain, MessageKey>> = {
  community: "admin_reset_domain_community",
  market: "admin_reset_domain_market",
  delivery: "admin_reset_domain_delivery",
  chat: "admin_reset_domain_chat",
  friend: "admin_reset_domain_friend",
  member: "admin_reset_domain_member",
  finance: "admin_reset_domain_finance",
  full: "admin_reset_domain_full",
};

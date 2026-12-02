/**
 * 거래(product_chats) 상태·후기 종류·신뢰 기록 라벨 단일 정의 — 최종 감사 D6·U1·U3·D14
 * (docs/audit/admin-trade-market-final-audit-2026-12-02.md).
 * 거래 내역(`AdminTradeFlowPage`) · 회원 상세(`TradeMemberDetailPage`) · 거래 후기 화면이 같은 표를 쓴다.
 * 클라이언트 안전(서버 전용 모듈 import 금지).
 */
import type { MessageKey } from "@/lib/i18n/messages";

/** `product_chats.trade_flow_status` → 문구 키 (모르는 값은 null → 화면 「알 수 없음」) */
export const TRADE_DEAL_FLOW_STATUS_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  chatting: "admin_trade_flow_status_chatting",
  seller_marked_done: "admin_trade_flow_status_seller_marked_done",
  buyer_confirmed: "admin_trade_flow_status_buyer_confirmed",
  review_pending: "admin_trade_flow_status_review_pending",
  review_completed: "admin_trade_flow_status_review_completed",
  dispute: "admin_trade_flow_status_dispute",
  cancelled: "admin_trade_flow_status_cancelled",
  canceled: "admin_trade_flow_status_cancelled",
  archived: "admin_trade_flow_status_archived",
};

export function tradeDealFlowStatusLabelKey(status: string | null | undefined): MessageKey | null {
  const v = String(status ?? "").trim() || "chatting";
  return TRADE_DEAL_FLOW_STATUS_LABEL_KEYS[v] ?? null;
}

/** 공개 후기 종류 `transaction_reviews.public_review_type` */
export const TRADE_REVIEW_TYPE_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  good: "admin_trade_flow_review_good",
  normal: "admin_trade_flow_review_normal",
  bad: "admin_trade_flow_review_bad",
};

export function tradeReviewTypeLabelKey(type: string | null | undefined): MessageKey | null {
  return TRADE_REVIEW_TYPE_LABEL_KEYS[String(type ?? "").trim()] ?? null;
}

/** 후기 방향 `transaction_reviews.role_type` */
export const TRADE_REVIEW_ROLE_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  buyer_to_seller: "admin_trade_flow_review_role_buyer_seller",
  seller_to_buyer: "admin_trade_flow_review_role_seller_buyer",
};

/** 신뢰 기록(`trust_events.event_type`, 거래 영역) */
export const TRADE_TRUST_EVENT_TYPE_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  trade_completed: "admin_trade_v2_g_trust_type_trade_completed",
  trade_review_good: "admin_trade_v2_g_trust_type_review_good",
  trade_rating_good: "admin_trade_v2_g_trust_type_review_good",
  trade_review_normal: "admin_trade_v2_g_trust_type_review_normal",
  trade_rating_normal: "admin_trade_v2_g_trust_type_review_normal",
  trade_review_bad: "admin_trade_v2_g_trust_type_review_bad",
  trade_rating_bad: "admin_trade_v2_g_trust_type_review_bad",
  trade_fraud_confirmed: "admin_trade_v2_g_trust_type_fraud",
  manual_adjustment: "admin_trade_v2_g_trust_type_manual",
};

/** `trust_events.direction` */
export const TRADE_TRUST_DIRECTION_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  positive: "admin_trade_v2_g_trust_dir_positive",
  neutral: "admin_trade_v2_g_trust_dir_neutral",
  negative: "admin_trade_v2_g_trust_dir_negative",
  ops: "admin_trade_v2_g_trust_dir_ops",
};

/** `trust_events.status` */
export const TRADE_TRUST_STATUS_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  confirmed: "admin_trade_v2_g_trust_status_confirmed",
  reversed: "admin_trade_v2_g_trust_status_reversed",
};

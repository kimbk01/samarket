/**
 * 거래 운영 기록 조치 이름·대상·사유·링크 단일 정의 — 최종 감사 D10·U2·E9
 * (docs/audit/admin-trade-market-final-audit-2026-12-02.md §1·§2·§4).
 * 운영 기록 화면(`TradeAuditPage`) · 게시물 상세 「조치 기록」 탭 · 대시보드 「최근 관리자 조치」가 이 파일만 쓴다.
 * 클라이언트·서버 공용 — DB 접근 없음.
 */
import type { MessageKey } from "@/lib/i18n/messages";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type TradeAuditRowLike = {
  actor_type?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  action?: string | null;
  after_json?: Record<string, unknown> | null;
};

export const TRADE_AUDIT_TARGET_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: "trade_post", labelKey: "admin_trade_audit_target_post" },
  { value: "post", labelKey: "admin_trade_audit_target_post_legacy" },
  { value: "trade_report", labelKey: "common_report" },
  { value: "trade_restriction", labelKey: "admin_trade_members_th_restriction" },
  { value: "trade_promotion_order", labelKey: "admin_trade_audit_target_promotion" },
  { value: "trade_ad_product", labelKey: "admin_trade_audit_target_ad_product" },
  { value: "trade_category", labelKey: "admin_trade_audit_target_category" },
  { value: "trade_settings", labelKey: "admin_trade_audit_target_settings" },
  { value: "transaction_review", labelKey: "admin_trade_audit_target_review" },
  { value: "product_chat", labelKey: "admin_trade_audit_target_chat" },
  { value: "trade_showcase_item", labelKey: "admin_trade_v2_a_audit_target_showcase" },
];
const TARGET_LABEL: Record<string, MessageKey> = Object.fromEntries(TRADE_AUDIT_TARGET_OPTIONS.map((o) => [o.value, o.labelKey]));

export function tradeAuditTargetLabel(t: Translate, targetType: string | null | undefined): string {
  return t(TARGET_LABEL[String(targetType ?? "")] ?? "admin_trade_audit_target_other");
}

/** 조치 코드 → 이름 키. 새 이름·예전 이름·예전 거래글 API(`post.*`)를 모두 담는다 */
export const TRADE_AUDIT_ACTION_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  "trade_showcase.create": "admin_trade_v2_a_audit_act_showcase_create",
  "trade_showcase.update": "admin_trade_v2_a_audit_act_showcase_update",
  "trade_showcase.delete": "admin_trade_v2_a_audit_act_showcase_delete",
  "trade_post.hide": "admin_trade_audit_act_post_hide",
  "trade_post.unhide": "admin_trade_audit_act_post_unhide",
  "trade_post.delete": "admin_trade_audit_act_post_delete",
  "trade_post.undelete": "admin_trade_audit_act_post_undelete",
  "trade_post.confirm_admin_hidden": "admin_trade_audit_act_post_confirm_hidden",
  "trade_post.edit": "admin_trade_audit_act_post_edit",
  "trade_post.hard_delete": "admin_trade_audit_act_post_hard_delete",
  "trade_post.force_complete": "admin_trade_audit_act_post_force_complete",
  "trade_post.cancel_sale": "admin_trade_post_detail_cancel_sale",
  // 판매 단계 정정 — 새 이름(DB 함수 admin_trade_post_set_stage) · 예전 이름(active·sold)
  "trade_post.sale_stage_inquiry": "admin_trade_v2_e_audit_stage_inquiry",
  "trade_post.sale_stage_reserved": "admin_trade_v2_e_audit_stage_reserved",
  "trade_post.sale_stage_completed": "admin_trade_v2_e_audit_stage_completed",
  "trade_post.sale_stage_active": "admin_trade_v2_e_audit_stage_inquiry",
  "trade_post.sale_stage_sold": "admin_trade_v2_e_audit_stage_completed",
  "trade_report.reject": "admin_trade_audit_act_report_reject",
  "trade_report.hide": "admin_trade_audit_act_report_hide",
  "trade_report.warn": "admin_trade_audit_act_report_warn",
  "trade_report.restrict": "admin_trade_audit_act_report_restrict",
  "trade_restriction.apply_warning": "admin_trade_restrict_badge_warning",
  "trade_restriction.apply_trade_restriction": "admin_trade_members_th_restriction",
  "trade_restriction.revoke": "admin_trade_audit_act_restriction_revoke",
  "trade_promotion_order.request_review": "admin_trade_audit_act_promo_request",
  "trade_promotion_order.approve": "admin_trade_audit_act_promo_approve",
  "trade_promotion_order.reject": "admin_trade_audit_act_promo_reject",
  "trade_promotion_order.pause": "admin_trade_audit_act_promo_pause",
  "trade_promotion_order.resume": "admin_trade_audit_act_promo_resume",
  "trade_promotion_order.end": "admin_trade_audit_act_promo_end",
  "trade_promotion_order.expire": "admin_trade_audit_act_promo_expire",
  "trade_category.create": "admin_trade_audit_act_category_create",
  "trade_category.update": "admin_trade_audit_act_category_update",
  "trade_category.delete": "admin_trade_audit_act_category_delete",
  "trade_category.reorder": "admin_trade_audit_act_category_reorder",
  "trade_settings.update": "admin_trade_audit_act_settings_update",
  "trade_settings.ops_policy_update": "admin_trade_audit_act_ops_policy_update",
  "trade_ad_product.update": "admin_trade_audit_act_ad_product_update",
  "trade_flow.revert": "admin_trade_audit_act_flow_revert",
  "trade_flow.confirm_buyer": "admin_trade_audit_act_flow_confirm_buyer",
  "transaction_review.hide_review": "admin_trade_audit_act_review_hide",
  "transaction_review.restore_review": "admin_trade_audit_act_review_restore",
  "transaction_review.delete_by_trade_revert": "admin_trade_v2_e_audit_review_delete_by_revert",
  // 예전 거래글 API(target_type = post) 기록 — 운영 16건, 모두 거래글 (post.restore = 숨김 해제)
  "post.hide": "admin_trade_audit_act_post_hide",
  "post.restore": "admin_trade_audit_act_post_unhide",
  "post.mark_sold": "admin_trade_v2_e_audit_stage_completed",
  "post.status.active": "admin_trade_v2_e_audit_stage_inquiry",
  "post.status.reserved": "admin_trade_v2_e_audit_stage_reserved",
};

/** 회원 탈퇴 때 DB 가 자동으로 숨긴 기록 (actor_type=system · after_json.source=member_withdraw — 마이그레이션 M2) */
export function isTradeAuditMemberWithdrawHide(row: TradeAuditRowLike): boolean {
  return row.action === "trade_post.hide" && row.actor_type === "system" && row.after_json?.source === "member_withdraw";
}

/** 알려진 조치면 이름, 아니면 null (화면은 원래 값을 작게 표시) */
export function tradeAuditActionKnown(t: Translate, action: string | null | undefined, row?: TradeAuditRowLike): string | null {
  if (row && isTradeAuditMemberWithdrawHide({ ...row, action: action ?? row.action })) return t("admin_trade_f_audit_act_member_withdraw_hide");
  const key = TRADE_AUDIT_ACTION_LABEL_KEYS[String(action ?? "")];
  return key ? t(key) : null;
}

export function tradeAuditActionLabel(t: Translate, action: string | null | undefined, row?: TradeAuditRowLike): string {
  return tradeAuditActionKnown(t, action, row) ?? t("admin_trade_audit_act_other");
}

/** 사유 — 탈퇴 자동 숨김은 화면 언어 문구 「판매자 탈퇴」, 그 밖은 기록된 사유 */
export function tradeAuditReasonText(t: Translate, row: TradeAuditRowLike): string | null {
  if (isTradeAuditMemberWithdrawHide(row)) return t("admin_trade_f_audit_reason_member_withdraw");
  const r = row.after_json?.reason;
  return typeof r === "string" && r.trim() ? r.trim() : null;
}

/** 대상 화면 링크 — 거래 채팅은 거래 내역, 후기는 후기 상세 (E9) */
export function tradeAuditTargetHref(
  targetType: string | null | undefined,
  targetId: string | null | undefined,
  after: Record<string, unknown> | null | undefined
): string | null {
  const id = String(targetId ?? "");
  switch (targetType) {
    case "trade_post":
    case "post":
      return id ? `/admin/products/${encodeURIComponent(id)}` : null;
    case "trade_report": {
      const postId = typeof after?.post_id === "string" ? after.post_id : null;
      return postId ? `/admin/trade/reports?tab=all&targetId=${encodeURIComponent(postId)}` : "/admin/trade/reports?tab=all";
    }
    case "trade_restriction":
      return "/admin/trade/restrictions";
    case "trade_promotion_order":
      return "/admin/advertising/ads?group=promotion&domain=trade";
    case "product_chat":
      return id ? `/admin/trade-flow?productChatId=${encodeURIComponent(id)}` : null;
    case "transaction_review":
      // 거래 되돌리기로 지운 후기는 상세가 없다 — 그 거래(방) 내역으로 (원본은 이 기록의 「자세히」)
      if (after?.deleted === true) {
        const roomId = typeof after.room_id === "string" ? after.room_id : null;
        return roomId ? `/admin/trade-flow?productChatId=${encodeURIComponent(roomId)}` : null;
      }
      return id ? `/admin/reviews/${encodeURIComponent(id)}` : null;
    default:
      return null;
  }
}

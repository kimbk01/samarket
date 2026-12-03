/**
 * Admin intervention on a store order — single contract for the order detail
 * 「관리자 개입」 panel and `POST /api/admin/store-orders/[orderId]/intervene`.
 * Doc: docs/admin-store-orders-read-ssot.md §5
 *
 * The store owner runs the order; these are exception paths. Every action needs a
 * reason, is re-checked on the server against the status the admin saw, and goes
 * through `applyStoreOrderStatusTransition` (ADMIN graph, CAS). Allowed actions are
 * derived from the ADMIN transition graph — never listed separately.
 */
import { allowedOrderTransitionsForActor } from "@/lib/stores/order-status-transitions";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { translate } from "@/lib/i18n/messages";

export type AdminStoreOrderInterventionAction =
  | "cancel_request_approve"
  | "cancel_request_reject"
  | "refund_approve"
  | "refund_reject"
  | "force_cancel"
  | "refund_request_create";

export const ADMIN_STORE_ORDER_INTERVENTION_ACTIONS: readonly AdminStoreOrderInterventionAction[] = [
  "cancel_request_approve",
  "cancel_request_reject",
  "refund_approve",
  "refund_reject",
  "force_cancel",
  "refund_request_create",
] as const;

export const ADMIN_INTERVENTION_REASON_MIN = 2;
export const ADMIN_INTERVENTION_REASON_MAX = 500;

export function isAdminStoreOrderInterventionAction(v: unknown): v is AdminStoreOrderInterventionAction {
  return typeof v === "string" && (ADMIN_STORE_ORDER_INTERVENTION_ACTIONS as readonly string[]).includes(v);
}

/** Trimmed reason, or the validation error code. */
export function normalizeAdminInterventionReason(
  raw: unknown
): { ok: true; reason: string } | { ok: false; error: "reason_required" | "reason_too_long" } {
  const reason = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (reason.length < ADMIN_INTERVENTION_REASON_MIN) return { ok: false, error: "reason_required" };
  if (reason.length > ADMIN_INTERVENTION_REASON_MAX) return { ok: false, error: "reason_too_long" };
  return { ok: true, reason };
}

/** Actions available for the current order (ADMIN graph). Terminal statuses → none. */
export function adminStoreOrderInterventionActions(
  orderStatus: string,
  paymentStatus: string
): AdminStoreOrderInterventionAction[] {
  if (orderStatus === "cancel_requested") return ["cancel_request_approve", "cancel_request_reject"];
  if (orderStatus === "refund_requested") return ["refund_approve", "refund_reject"];
  const next = allowedOrderTransitionsForActor("ADMIN", orderStatus, "", { paymentStatus });
  const out: AdminStoreOrderInterventionAction[] = [];
  // Completed orders are refunded, not cancelled (adminForceCancelStoreOrder refuses them).
  if (next.includes("cancelled") && orderStatus !== "completed") out.push("force_cancel");
  if (next.includes("refund_requested")) out.push("refund_request_create");
  return out;
}

export const ADMIN_STORE_ORDER_INTERVENTION_LABEL: Record<
  AdminStoreOrderInterventionAction,
  { ko: string; en: string; confirmKo: string; confirmEn: string; destructive: boolean }
> = {
  cancel_request_approve: { ...catalogPair("admin_approve_cancel_request"), confirmKo: translate("ko", "admin_s7sb_intervene_cancel_request_approve_confirm"), confirmEn: translate("en", "admin_s7sb_intervene_cancel_request_approve_confirm"), destructive: true },
  cancel_request_reject: { ...catalogPair("admin_reject_cancel_request"), confirmKo: translate("ko", "admin_s7sb_intervene_cancel_request_reject_confirm"), confirmEn: translate("en", "admin_s7sb_intervene_cancel_request_reject_confirm"), destructive: false },
  /**
   * DEF-23 / C-9 — 「환불 처리 기록」: customers pay the store directly, so this only records that the
   * store refunded the customer. No platform money moves.
   */
  refund_approve: { ...catalogPair("admin_do_refund_modal_approve_title"), confirmKo:
      translate("ko", "admin_store_order_intervention_refund_approve_confirm"), confirmEn:
      translate("en", "admin_store_order_intervention_refund_approve_confirm"), destructive: true },
  refund_reject: { ...catalogPair("admin_store_order_intervention_refund_reject"), confirmKo: translate("ko", "admin_s7sb_intervene_refund_reject_confirm"), confirmEn: translate("en", "admin_s7sb_intervene_refund_reject_confirm"), destructive: false },
  force_cancel: { ...catalogPair("admin_store_order_intervention_force_cancel"), confirmKo: translate("ko", "admin_s7sb_intervene_force_cancel_confirm"), confirmEn: translate("en", "admin_s7sb_intervene_force_cancel_confirm"), destructive: true },
  refund_request_create: { ...catalogPair("admin_open_refund_request"), confirmKo: translate("ko", "admin_s7sb_intervene_refund_request_create_confirm"), confirmEn: translate("en", "admin_s7sb_intervene_refund_request_create_confirm"), destructive: false },
};

export const ADMIN_STORE_ORDER_INTERVENTION_ERROR: Record<string, { ko: string; en: string }> = {
  reason_required: catalogPair("admin_enter_a_reason_2_characters_2"),
  reason_too_long: catalogPair("admin_reason_must_be_500_characters_or"),
  status_changed: catalogPair("admin_the_order_status_changed_meanwhile_reloading"),
  transition_conflict: catalogPair("admin_another_change_landed_at_the_same"),
  action_not_allowed_for_status: catalogPair("admin_not_allowed_for_the_current_status"),
  refund_restore_status_unknown: catalogPair("admin_the_status_before_the_refund_request"),
  cancel_request_not_found: catalogPair("admin_no_pending_cancel_request"),
  order_not_found: catalogPair("admin_do_detail_not_found"),
};

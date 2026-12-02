/**
 * CUT 3 — Admin Promotion action semantics (UI metadata only).
 * Does not create a second business workflow state machine.
 */

import type { AdminActionVariant } from "@/components/admin/ui/AdminActionButton";
import { translate, type MessageKey } from "@/lib/i18n/messages";

export const PROMOTION_ADMIN_ACTIONS = [
  "CREATE",
  "SAVE",
  "PREVIEW",
  "CONFIGURE_EXPOSURE",
  "PUBLISH",
  "SCHEDULE",
  "ACTIVATE",
  "PAUSE_STOP",
  "SEND_PUSH",
  "APPROVE",
  "REQUEST_REVISION",
  "REJECT",
] as const;

export type PromotionAdminAction = (typeof PROMOTION_ADMIN_ACTIONS)[number];

export type PromotionAdminActionMeta = {
  id: PromotionAdminAction;
  /** Visual hierarchy — maps to AdminActionButton variant */
  variant: AdminActionVariant;
  /** 화면 문구 = 카탈로그 키 (ADMIN_CTA 와 같은 단어 — 등록·저장·노출 시작·일시중지·승인·반려) */
  labelKey: MessageKey;
  /** Customer-visible side effect when performed */
  customerVisible: boolean;
  /** Requires confirm dialog when true */
  confirm: boolean;
  /**
   * Authority note — existing writer only; CUT 3 does not invent writers.
   */
  authorityNote: string;
};

export const PROMOTION_ADMIN_ACTION_META: Record<
  PromotionAdminAction,
  PromotionAdminActionMeta
> = {
  CREATE: {
    id: "CREATE",
    variant: "primary",
    labelKey: "admin_banners_submit_register",
    customerVisible: false,
    confirm: false,
    authorityNote: "POST /api/admin/platform-events",
  },
  SAVE: {
    id: "SAVE",
    variant: "primary",
    labelKey: "admin_save",
    customerVisible: false,
    confirm: false,
    authorityNote: "PATCH event / distribution / popup campaign save",
  },
  PREVIEW: {
    id: "PREVIEW",
    variant: "secondary",
    labelKey: "admin_platform_events_section_preview",
    customerVisible: false,
    confirm: false,
    authorityNote: "Admin preview only",
  },
  CONFIGURE_EXPOSURE: {
    id: "CONFIGURE_EXPOSURE",
    variant: "secondary",
    labelKey: "admin_pv3_action_configure_exposure",
    customerVisible: false,
    confirm: false,
    authorityNote: "Event distribution panel / PUT distribution",
  },
  PUBLISH: {
    id: "PUBLISH",
    variant: "primary",
    labelKey: "admin_platform_popup_action_go_live",
    customerVisible: true,
    confirm: true,
    authorityNote: "PATCH platform-events status=published",
  },
  SCHEDULE: {
    id: "SCHEDULE",
    variant: "primary",
    labelKey: "admin_pv3_action_schedule",
    customerVisible: false,
    confirm: false,
    authorityNote: "Publish with future startsAt",
  },
  ACTIVATE: {
    id: "ACTIVATE",
    variant: "primary",
    labelKey: "admin_platform_popup_action_go_live",
    customerVisible: true,
    confirm: true,
    authorityNote: "Popup activate / Dist enable — not Save, not Approve, not Push send",
  },
  PAUSE_STOP: {
    id: "PAUSE_STOP",
    variant: "danger",
    labelKey: "admin_platform_popup_action_pause",
    customerVisible: true,
    confirm: true,
    authorityNote: "Event unpublished / popup pause / Dist banner OFF",
  },
  SEND_PUSH: {
    id: "SEND_PUSH",
    variant: "danger",
    labelKey: "admin_pv3_action_send_push",
    customerVisible: true,
    confirm: true,
    authorityNote: "Notification campaign send — SAVE ≠ SEND; Publish ≠ Send",
  },
  APPROVE: {
    id: "APPROVE",
    variant: "primary",
    labelKey: "admin_meeting_engine_action_approve",
    customerVisible: false,
    confirm: true,
    authorityNote: "Approval workflow only — not Activate, not Publish, not Send",
  },
  REQUEST_REVISION: {
    id: "REQUEST_REVISION",
    variant: "secondary",
    labelKey: "admin_pv3_action_request_revision",
    customerVisible: false,
    confirm: false,
    authorityNote: "Owner request revision action",
  },
  REJECT: {
    id: "REJECT",
    variant: "danger",
    labelKey: "admin_meeting_engine_action_reject",
    customerVisible: false,
    confirm: true,
    authorityNote: "Owner request reject",
  },
};

export function promotionAdminActionLabel(
  action: PromotionAdminAction,
  lang: "ko" | "en"
): string {
  return translate(lang === "en" ? "en" : "ko", PROMOTION_ADMIN_ACTION_META[action].labelKey);
}

/** Invariant: saving a push draft must never equal send. */
export function assertSaveIsNotSend(): boolean {
  return (
    PROMOTION_ADMIN_ACTION_META.SAVE.customerVisible === false &&
    PROMOTION_ADMIN_ACTION_META.SEND_PUSH.customerVisible === true &&
    PROMOTION_ADMIN_ACTION_META.SAVE.id !== PROMOTION_ADMIN_ACTION_META.SEND_PUSH.id
  );
}

/** Invariant: owner approve is not publish/send. */
export function assertApproveIsNotPublishOrSend(): boolean {
  return (
    PROMOTION_ADMIN_ACTION_META.APPROVE.customerVisible === false &&
    PROMOTION_ADMIN_ACTION_META.PUBLISH.customerVisible === true &&
    PROMOTION_ADMIN_ACTION_META.SEND_PUSH.customerVisible === true
  );
}

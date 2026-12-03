/**
 * R1 Badge presentation primitives — visual only.
 * Axes stay independent: account · verify · store · privilege.
 * BLOCKED and SUSPENDED must remain visually/textually distinct.
 * R2/R3 own exact placement.
 */

import {
  MEMBER_ADMIN_COPY,
  MEMBER_ADMIN_COPY_KEY,
  memberAdminLifecycleCopyKey,
  memberAdminLifecycleLabelKo,
} from "@/lib/admin-users/member-admin-copy-ssot";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { MEMBER_ADMIN_TYPOGRAPHY_CLASS } from "@/lib/admin-users/member-admin-visual-ssot";

export type MemberAdminBadgeAxis = "account" | "verify" | "store" | "privilege";

export type MemberAdminBadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "violet";

export type MemberAdminBadgeSpec = {
  axis: MemberAdminBadgeAxis;
  key: string;
  /** 화면 문구 키 — 화면은 `t(labelKey)` 로 그린다 (어드민 감사 7단계 S7). `labelKo` 는 검사·기존 호출부용 한국어 값. */
  labelKey: MessageKey;
  labelKo: string;
  tone: MemberAdminBadgeTone;
};

const VERIFY_DONE_KEY: MessageKey = MEMBER_ADMIN_COPY_KEY.verify_status_done;
const VERIFY_PENDING_KEY: MessageKey = MEMBER_ADMIN_COPY_KEY.verify_status_pending;
const STORE_NONE_KEY: MessageKey = "admin_member_list_store_none";

const TONE_CLASS: Record<MemberAdminBadgeTone, string> = {
  neutral: "bg-sam-surface-muted text-sam-fg border-sam-border",
  success: "bg-sam-success-soft text-sam-success border-sam-success/30",
  warning: "bg-sam-warning-soft text-sam-warning border-sam-warning/30",
  danger: "bg-sam-danger-soft text-sam-danger border-sam-danger/30",
  info: "bg-sam-info-soft text-sam-info border-sam-info/30",
  violet: "bg-sam-primary-soft text-sam-primary border-sam-primary-border",
};

export function memberAdminBadgeClassName(tone: MemberAdminBadgeTone): string {
  return `inline-flex items-center rounded-ui-rect border px-2 py-0.5 ${MEMBER_ADMIN_TYPOGRAPHY_CLASS.BADGE_TEXT} ${TONE_CLASS[tone]}`;
}

export function memberAdminAccountStatusBadge(
  state: "ACTIVE" | "SUSPENDED" | "BLOCKED" | "WITHDRAWN" | "PURGED" | "NEEDS_REVIEW",
): MemberAdminBadgeSpec {
  const labelKo = memberAdminLifecycleLabelKo(state);
  const tone: MemberAdminBadgeTone =
    state === "ACTIVE"
      ? "success"
      : state === "NEEDS_REVIEW"
        ? "warning"
        : state === "SUSPENDED"
          ? "warning"
          : state === "BLOCKED"
            ? "danger"
            : state === "WITHDRAWN"
              ? "neutral"
              : "neutral";
  return { axis: "account", key: state, labelKey: MEMBER_ADMIN_COPY_KEY[memberAdminLifecycleCopyKey(state)], labelKo, tone };
}

export function memberAdminVerifyBadge(verified: boolean): MemberAdminBadgeSpec {
  return verified
    ? { axis: "verify", key: "verified", labelKey: VERIFY_DONE_KEY, labelKo: translate("ko", VERIFY_DONE_KEY), tone: "success" }
    : { axis: "verify", key: "unverified", labelKey: VERIFY_PENDING_KEY, labelKo: translate("ko", VERIFY_PENDING_KEY), tone: "neutral" };
}

export function memberAdminStoreBadge(hasStore: boolean): MemberAdminBadgeSpec {
  return hasStore
    ? {
        axis: "store",
        key: "linked",
        labelKey: MEMBER_ADMIN_COPY_KEY.store_operator,
        labelKo: MEMBER_ADMIN_COPY.store_operator,
        tone: "info",
      }
    : { axis: "store", key: "none", labelKey: STORE_NONE_KEY, labelKo: translate("ko", STORE_NONE_KEY), tone: "neutral" };
}

export function memberAdminPrivilegeBadge(
  role: "member" | "admin" | "super_admin",
): MemberAdminBadgeSpec {
  if (role === "super_admin") {
    return {
      axis: "privilege",
      key: "super_admin",
      labelKey: MEMBER_ADMIN_COPY_KEY.privilege_super_admin,
      labelKo: MEMBER_ADMIN_COPY.privilege_super_admin,
      tone: "violet",
    };
  }
  if (role === "admin") {
    return {
      axis: "privilege",
      key: "admin",
      labelKey: MEMBER_ADMIN_COPY_KEY.privilege_admin,
      labelKo: MEMBER_ADMIN_COPY.privilege_admin,
      tone: "info",
    };
  }
  return {
    axis: "privilege",
    key: "member",
    labelKey: MEMBER_ADMIN_COPY_KEY.privilege_member,
    labelKo: MEMBER_ADMIN_COPY.privilege_member,
    tone: "neutral",
  };
}

/** Structural guard: labels must never collapse BLOCKED into SUSPENDED. */
export function memberAdminBlockedDistinctFromSuspended(): boolean {
  const blocked = memberAdminAccountStatusBadge("BLOCKED");
  const suspended = memberAdminAccountStatusBadge("SUSPENDED");
  const blockedCopy = String(MEMBER_ADMIN_COPY.status_blocked);
  const suspendedCopy = String(MEMBER_ADMIN_COPY.status_suspended);
  return (
    blockedCopy !== suspendedCopy &&
    blocked.labelKo !== suspended.labelKo &&
    blocked.tone !== suspended.tone
  );
}

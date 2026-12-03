/**
 * R3 Member Detail Control Center — IA / CTA → CAP map / Danger presentation SSOT.
 * Presentation + capability accounting only. R4+ mutation workflows stay deferred.
 */

import { isDibaySyntheticAuthEmail } from "@/lib/auth/synthetic-auth-email";
import type { MemberAdminActionDecision, MemberAdminActionId } from "@/lib/admin-users/member-admin-action-policy";
import {
  MEMBER_DETAIL_TAB_LABEL_KO,
  type MemberDetailTabId,
  memberDetailLifecycleFromModeration,
} from "@/lib/admin-users/member-detail-presentation";
import {
  memberAdminAccountStatusBadge,
  memberAdminBadgeClassName,
  memberAdminPrivilegeBadge,
  memberAdminStoreBadge,
  memberAdminVerifyBadge,
  type MemberAdminBadgeSpec,
} from "@/lib/admin-users/member-admin-badge-presentation";
import { adminMemberNicknameSecondary } from "@/lib/admin-users/admin-member-identity";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** Frozen Detail tab order (R0 + OD-01 KEEP points/trust). */
export const MEMBER_DETAIL_TAB_ORDER = [
  "overview",
  "account",
  "store",
  "community",
  "trade",
  "delivery",
  "chat",
  "reports",
  /** 어드민 감사 5단계 G6 — 도메인 제재 이력(읽기 전용) */
  "sanctions",
  "address",
  "ops",
  "points",
  "trust",
] as const satisfies readonly MemberDetailTabId[];

export type MemberDetailCcTabId = (typeof MEMBER_DETAIL_TAB_ORDER)[number];

export function parseMemberDetailTab(raw: string | null | undefined): MemberDetailCcTabId {
  const value = String(raw ?? "").trim().toLowerCase();
  return (MEMBER_DETAIL_TAB_ORDER as readonly string[]).includes(value)
    ? (value as MemberDetailCcTabId)
    : "overview";
}

export function memberDetailTabLabelKo(tab: MemberDetailCcTabId): string {
  return MEMBER_DETAIL_TAB_LABEL_KO[tab];
}

/** Overview section hierarchy — operator questions, not equal grid filler. */
export const MEMBER_DETAIL_OVERVIEW_SECTION_ORDER = [
  "basic",
  "account_auth",
  "store",
  "privilege",
  "recent_activity",
  "recent_ops",
] as const;

export type MemberDetailOverviewSectionId = (typeof MEMBER_DETAIL_OVERVIEW_SECTION_ORDER)[number];

/** 문구 키 — 화면은 `t(labelKey)` (어드민 감사 7단계 S7). `_LABEL_KO` 는 검사용 한국어 값. */
export const MEMBER_DETAIL_OVERVIEW_SECTION_LABEL_KEY = {
  basic: "admin_s7m_overview_basic",
  account_auth: "admin_s7m_overview_account_auth",
  store: "admin_s7m_overview_store",
  privilege: "admin_s7m_overview_privilege",
  recent_activity: "admin_s7m_overview_recent_activity",
  recent_ops: "admin_s7m_overview_recent_ops",
} as const satisfies Record<MemberDetailOverviewSectionId, MessageKey>;

export const MEMBER_DETAIL_OVERVIEW_SECTION_LABEL_KO = Object.fromEntries(
  MEMBER_DETAIL_OVERVIEW_SECTION_ORDER.map((id) => [id, translate("ko", MEMBER_DETAIL_OVERVIEW_SECTION_LABEL_KEY[id])]),
) as Record<MemberDetailOverviewSectionId, string>;

/** Render plan for Overview — single authority; UI must map this order into the DOM. */
export function memberDetailOverviewSectionRenderPlan(): ReadonlyArray<{
  id: MemberDetailOverviewSectionId;
  labelKey: MessageKey;
  labelKo: string;
}> {
  return MEMBER_DETAIL_OVERVIEW_SECTION_ORDER.map((id) => ({
    id,
    labelKey: MEMBER_DETAIL_OVERVIEW_SECTION_LABEL_KEY[id],
    labelKo: MEMBER_DETAIL_OVERVIEW_SECTION_LABEL_KO[id],
  }));
}

export type MemberDetailDangerConsequenceGroup = "restriction" | "identity_end";

export const MEMBER_DETAIL_DANGER_GROUP_ORDER = ["restriction", "identity_end"] as const;

export const MEMBER_DETAIL_DANGER_GROUP_LABEL_KEY: Record<MemberDetailDangerConsequenceGroup, MessageKey> = {
  restriction: "admin_s7m_danger_group_restriction",
  identity_end: "admin_s7m_danger_group_identity_end",
};

export const MEMBER_DETAIL_DANGER_GROUP_LABEL_KO: Record<MemberDetailDangerConsequenceGroup, string> = {
  restriction: translate("ko", MEMBER_DETAIL_DANGER_GROUP_LABEL_KEY.restriction),
  identity_end: translate("ko", MEMBER_DETAIL_DANGER_GROUP_LABEL_KEY.identity_end),
};

const DANGER_GROUP_BY_ACTION: Record<string, MemberDetailDangerConsequenceGroup> = {
  suspend: "restriction",
  unsuspend: "restriction",
  block: "restriction",
  unblock: "restriction",
  withdraw: "identity_end",
  purge: "identity_end",
};

export function memberDetailDangerConsequenceGroup(
  actionId: MemberAdminActionId | string,
): MemberDetailDangerConsequenceGroup {
  return DANGER_GROUP_BY_ACTION[actionId] ?? "restriction";
}

export function groupMemberDetailDangerActions(
  actions: readonly MemberAdminActionDecision[],
): Record<MemberDetailDangerConsequenceGroup, MemberAdminActionDecision[]> {
  const out: Record<MemberDetailDangerConsequenceGroup, MemberAdminActionDecision[]> = {
    restriction: [],
    identity_end: [],
  };
  for (const action of actions) {
    out[memberDetailDangerConsequenceGroup(action.id)].push(action);
  }
  return out;
}

/** Operator-facing deferred execution status — never "표시만". 화면은 `t(..._KEY)`. */
export const MEMBER_DETAIL_DANGER_EXECUTION_DEFERRED_KEY: MessageKey = "admin_s7m_danger_execution_deferred";
export const MEMBER_DETAIL_DANGER_EXECUTION_DEFERRED_KO = translate("ko", MEMBER_DETAIL_DANGER_EXECUTION_DEFERRED_KEY);

/** Operator-facing deferred Support/쪽지 — CAP-MSG-SUPPORT DEAD until R8. */
export const MEMBER_DETAIL_SUPPORT_MESSAGE_DEFERRED_KEY: MessageKey = "admin_s7m_support_message_deferred";
export const MEMBER_DETAIL_SUPPORT_MESSAGE_DEFERRED_KO = translate("ko", MEMBER_DETAIL_SUPPORT_MESSAGE_DEFERRED_KEY);

export function memberDetailContactEmail(email: string | null | undefined): string | null {
  const raw = String(email ?? "").trim();
  if (!raw) return null;
  if (isDibaySyntheticAuthEmail(raw)) return null;
  return raw;
}

/** 로그인 아이디 표시 — 호출부는 관리자 발급 로그인 아이디(`manual_login_id`)를 넘긴다. `username` 은 자동 아이디로 바뀔 수 있어 넘기지 않는다 (F1) */
export function memberDetailLoginIdLabel(loginId: string | null | undefined): string | null {
  const raw = String(loginId ?? "").trim();
  return raw || null;
}

export function memberDetailNicknameIfDistinct(
  displayName: string,
  nickname: string | null | undefined,
): string | null {
  return adminMemberNicknameSecondary(displayName, nickname);
}

export function resolveMemberDetailHeaderBadges(input: {
  moderationStatus: string | null | undefined;
  status?: string | null;
  phoneVerified: boolean | null | undefined;
  hasStore: boolean;
  hasAdminMembership: boolean;
  isSuperAdmin: boolean;
}): MemberAdminBadgeSpec[] {
  const lifecycle = memberDetailLifecycleFromModeration(input.moderationStatus, input.status);
  const privilegeRole = input.isSuperAdmin
    ? "super_admin"
    : input.hasAdminMembership
      ? "admin"
      : "member";
  return [
    memberAdminAccountStatusBadge(lifecycle),
    memberAdminVerifyBadge(input.phoneVerified === true),
    memberAdminStoreBadge(input.hasStore),
    memberAdminPrivilegeBadge(privilegeRole),
  ];
}

export { memberAdminBadgeClassName };

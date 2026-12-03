/**
 * Member Admin ActionPolicy — single authority for operator-visible/enabled actions (P1).
 * Do not encode this matrix separately in each component.
 */

import { MEMBER_ADMIN_COPY } from "@/lib/admin-users/member-admin-copy-ssot";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 이 표의 `labelKo`·`disabledReasonKo` 는 한국어 값 — 카탈로그 ko 값을 쓴다 (언어 SSOT). */
const ko = (key: MessageKey): string => translate("ko", key);

export type MemberAdminLifecycleState =
  | "ACTIVE"
  | "SUSPENDED"
  | "BLOCKED"
  | "WITHDRAWN"
  | "PURGED";

export type MemberAdminActionId =
  | "warn"
  | "suspend"
  | "unsuspend"
  | "block"
  | "unblock"
  | "edit_profile"
  | "manage_password"
  | "manage_store"
  | "manage_privilege"
  | "ops_history"
  | "moderation"
  | "withdraw"
  | "purge";

export type MemberAdminActionTone = "default" | "danger";

export type MemberAdminOperatorAuthorization = {
  /** Can apply warn / suspend / block / restore. */
  canModerate: boolean;
  canEditProfile: boolean;
  /** Admin password reset only when account contract supports it. */
  canResetPassword: boolean;
  /** Privilege change — typically super-admin only. */
  canManagePrivilege: boolean;
  canWithdraw: boolean;
  canPurge: boolean;
  /** Operator acting on self — privilege demotion / self-block guards. */
  isSelf: boolean;
  /** Target holds highest privilege — moderation forbidden. */
  targetIsSuperAdmin?: boolean;
  /**
   * R6: target privilege presentation for promote/revoke ActionPolicy.
   * Defaults: super_admin when targetIsSuperAdmin, else member.
   */
  targetPrivilege?: "member" | "admin" | "super_admin";
};

export type MemberAdminActionContext = {
  lifecycle: MemberAdminLifecycleState;
  operator: MemberAdminOperatorAuthorization;
  /** True when a real store ownership relationship exists. */
  hasStoreRelationship: boolean;
  /** True when account origin/provider supports admin password reset. */
  passwordResetSupported: boolean;
};

export type MemberAdminActionDecision = {
  id: MemberAdminActionId;
  visible: boolean;
  enabled: boolean;
  labelKo: string;
  tone: MemberAdminActionTone;
  disabledReasonKo?: string;
};

const LABELS: Record<MemberAdminActionId, string> = {
  warn: MEMBER_ADMIN_COPY.warn,
  suspend: MEMBER_ADMIN_COPY.status_suspended,
  unsuspend: MEMBER_ADMIN_COPY.status_unsuspend,
  block: MEMBER_ADMIN_COPY.status_blocked,
  unblock: MEMBER_ADMIN_COPY.status_unblock,
  edit_profile: MEMBER_ADMIN_COPY.edit_profile,
  manage_password: MEMBER_ADMIN_COPY.password_manage,
  manage_store: MEMBER_ADMIN_COPY.store_ops,
  manage_privilege: MEMBER_ADMIN_COPY.admin_privilege,
  ops_history: MEMBER_ADMIN_COPY.ops_history,
  moderation: MEMBER_ADMIN_COPY.moderation,
  withdraw: ko("admin_users_member_action_withdraw"),
  purge: ko("admin_users_purge_account"),
};

function decision(
  id: MemberAdminActionId,
  opts: {
    visible: boolean;
    enabled: boolean;
    tone?: MemberAdminActionTone;
    disabledReasonKo?: string;
    labelKo?: string;
  },
): MemberAdminActionDecision {
  return {
    id,
    visible: opts.visible,
    enabled: opts.visible && opts.enabled,
    labelKo: opts.labelKo ?? LABELS[id],
    tone: opts.tone ?? (id === "block" || id === "withdraw" || id === "purge" ? "danger" : "default"),
    disabledReasonKo: opts.enabled ? undefined : opts.disabledReasonKo,
  };
}

/**
 * Normalize display moderation status / lifecycle into ActionPolicy lifecycle.
 * Accepts operator display statuses (normal/warned/suspended/blocked/withdrawn) and
 * P0 lifecycle names (ACTIVE/SUSPENDED/…).
 */
export function normalizeMemberAdminLifecycle(
  raw: string | null | undefined,
): MemberAdminLifecycleState {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "purged" || s === "gone") return "PURGED";
  if (s === "withdrawn" || s === "deleted" || s === "deactivated") return "WITHDRAWN";
  if (s === "blocked" || s === "banned") return "BLOCKED";
  if (s === "suspended") return "SUSPENDED";
  if (s === "active" || s === "normal" || s === "warned" || s === "warning" || s === "needs_review") {
    return "ACTIVE";
  }
  if (s === "active" || s === "") return "ACTIVE";
  // Uppercase lifecycle passthrough
  const u = String(raw ?? "").trim().toUpperCase();
  if (u === "ACTIVE" || u === "SUSPENDED" || u === "BLOCKED" || u === "WITHDRAWN" || u === "PURGED") {
    return u;
  }
  return "ACTIVE";
}

function moderationAllowed(op: MemberAdminOperatorAuthorization): { ok: boolean; reason?: string } {
  if (!op.canModerate) return { ok: false, reason: ko("admin_s7sb_policy_no_permission") };
  if (op.targetIsSuperAdmin) return { ok: false, reason: ko("admin_s7sb_policy_super_admin_no_sanction") };
  if (op.isSelf) return { ok: false, reason: ko("admin_s7sb_policy_not_on_self") };
  return { ok: true };
}

/**
 * Resolve the full operator action matrix for one member.
 * Consumers must filter by visible/enabled — never invent parallel matrices.
 */
export function resolveMemberAdminActionPolicy(
  ctx: MemberAdminActionContext,
): MemberAdminActionDecision[] {
  const { lifecycle, operator, hasStoreRelationship, passwordResetSupported } = ctx;
  const mod = moderationAllowed(operator);

  const terminal = lifecycle === "WITHDRAWN" || lifecycle === "PURGED";

  const warnVisible =
    lifecycle === "ACTIVE" || lifecycle === "SUSPENDED";
  const suspendVisible = lifecycle === "ACTIVE";
  const unsuspendVisible = lifecycle === "SUSPENDED";
  const blockVisible = lifecycle === "ACTIVE" || lifecycle === "SUSPENDED";
  const unblockVisible = lifecycle === "BLOCKED";

  const out: MemberAdminActionDecision[] = [
    decision("edit_profile", {
      visible: !terminal,
      enabled: operator.canEditProfile && lifecycle !== "BLOCKED",
      disabledReasonKo: !operator.canEditProfile
        ? ko("admin_s7sb_policy_no_permission")
        : lifecycle === "BLOCKED"
          ? ko("admin_s7sb_policy_blocked_no_edit")
          : undefined,
    }),
    // Member S16: general members always.
    // Super Admin targets: SA actor + self only (other SA passwords remain protected).
    // General admin targets: staff EditAdminForm (G9), not this CTA.
    (() => {
      const targetPrivilege =
        operator.targetPrivilege ??
        (operator.targetIsSuperAdmin ? "super_admin" : "member");
      const memberPathOk = targetPrivilege === "member";
      const saSelfPathOk =
        targetPrivilege === "super_admin" && operator.canManagePrivilege && operator.isSelf;
      const passwordPathOk = memberPathOk || saSelfPathOk;
      // SA self must not hide behind auth-eligibility probe races (passwordResetSupported).
      // Members still require passwordResetSupported.
      const pwVisible =
        !terminal &&
        passwordPathOk &&
        (saSelfPathOk || passwordResetSupported);
      const pwEnabled =
        pwVisible && operator.canResetPassword && lifecycle !== "BLOCKED";
      let disabledReasonKo: string | undefined;
      if (targetPrivilege === "super_admin" && operator.canManagePrivilege && !operator.isSelf) {
        disabledReasonKo = ko("admin_s7sb_policy_other_super_pw");
      } else if (!passwordPathOk) {
        disabledReasonKo =
          targetPrivilege === "admin"
            ? ko("admin_s7sb_policy_admin_pw_in_settings")
            : ko("admin_s7sb_policy_super_pw_self_only");
      } else if (!operator.canResetPassword) {
        disabledReasonKo = ko("admin_s7sb_policy_no_permission");
      } else if (lifecycle === "BLOCKED") {
        disabledReasonKo = ko("admin_s7sb_policy_blocked_no_pw");
      }
      return decision("manage_password", {
        visible: pwVisible,
        enabled: pwEnabled,
        disabledReasonKo,
      });
    })(),
    decision("manage_store", {
      visible: hasStoreRelationship && !terminal,
      enabled: hasStoreRelationship && !terminal,
    }),
    (() => {
      const targetPrivilege =
        operator.targetPrivilege ??
        (operator.targetIsSuperAdmin ? "super_admin" : "member");
      const privilegeEnabled =
        operator.canManagePrivilege &&
        !operator.isSelf &&
        targetPrivilege !== "super_admin";
      const privilegeLabel =
        targetPrivilege === "admin" ? ko("admin_member_copy_privilege_revoke") : ko("admin_member_copy_privilege_promote");
      const privilegeDisabledReason = !operator.canManagePrivilege
        ? ko("admin_s7sb_policy_no_permission")
        : operator.isSelf
          ? ko("admin_member_copy_privilege_cannot_change_self")
          : targetPrivilege === "super_admin"
            ? ko("admin_member_copy_privilege_cannot_change")
            : undefined;
      return decision("manage_privilege", {
        visible: !terminal && operator.canManagePrivilege,
        enabled: privilegeEnabled,
        labelKo: targetPrivilege === "super_admin" ? LABELS.manage_privilege : privilegeLabel,
        disabledReasonKo: privilegeDisabledReason,
        tone: targetPrivilege === "admin" ? "danger" : "default",
      });
    })(),
    decision("ops_history", {
      visible: true,
      enabled: true,
    }),
    decision("moderation", {
      visible: !terminal,
      enabled: mod.ok,
      disabledReasonKo: mod.reason,
    }),
    decision("warn", {
      visible: warnVisible,
      enabled: warnVisible && mod.ok,
      disabledReasonKo: mod.reason,
    }),
    decision("suspend", {
      visible: suspendVisible,
      enabled: suspendVisible && mod.ok,
      disabledReasonKo: mod.reason,
      tone: "danger",
    }),
    decision("unsuspend", {
      visible: unsuspendVisible,
      enabled: unsuspendVisible && mod.ok,
      disabledReasonKo: mod.reason,
    }),
    decision("block", {
      visible: blockVisible,
      enabled: blockVisible && mod.ok,
      disabledReasonKo: mod.reason,
      tone: "danger",
    }),
    decision("unblock", {
      visible: unblockVisible,
      enabled: unblockVisible && mod.ok,
      disabledReasonKo: mod.reason,
    }),
    decision("withdraw", {
      visible: lifecycle === "ACTIVE" || lifecycle === "SUSPENDED" || lifecycle === "BLOCKED",
      enabled: operator.canWithdraw && mod.ok,
      disabledReasonKo: !operator.canWithdraw ? ko("admin_s7sb_policy_no_permission") : mod.reason,
      tone: "danger",
    }),
    decision("purge", {
      visible: lifecycle === "WITHDRAWN",
      enabled: operator.canPurge,
      disabledReasonKo: !operator.canPurge ? ko("admin_s7sb_policy_no_permission") : undefined,
      tone: "danger",
    }),
  ];

  return out;
}

export function listVisibleMemberAdminActions(
  ctx: MemberAdminActionContext,
): MemberAdminActionDecision[] {
  return resolveMemberAdminActionPolicy(ctx).filter((a) => a.visible);
}

export function listEnabledMemberAdminActions(
  ctx: MemberAdminActionContext,
): MemberAdminActionDecision[] {
  return resolveMemberAdminActionPolicy(ctx).filter((a) => a.visible && a.enabled);
}

/**
 * Moderation CTA ids compatible with legacy `member-moderation-cta` consumers.
 * Policy is the authority; this is a projection only.
 * - ban = block
 * - restore = unsuspend | unblock (context-dependent)
 */
export function memberModerationActionIdsFromPolicy(
  lifecycleOrStatus: string | null | undefined,
  operator: Pick<MemberAdminOperatorAuthorization, "canModerate" | "isSelf" | "targetIsSuperAdmin"> = {
    canModerate: true,
    isSelf: false,
  },
): Array<"warn" | "suspend" | "ban" | "restore"> {
  const lifecycle = normalizeMemberAdminLifecycle(lifecycleOrStatus);
  const decisions = resolveMemberAdminActionPolicy({
    lifecycle,
    operator: {
      canModerate: operator.canModerate,
      canEditProfile: true,
      canResetPassword: false,
      canManagePrivilege: false,
      canWithdraw: false,
      canPurge: false,
      isSelf: operator.isSelf,
      targetIsSuperAdmin: operator.targetIsSuperAdmin,
    },
    hasStoreRelationship: false,
    passwordResetSupported: false,
  });
  const enabled = new Set(decisions.filter((d) => d.enabled).map((d) => d.id));
  const out: Array<"warn" | "suspend" | "ban" | "restore"> = [];
  // Legacy CTA matrix: warn only on ACTIVE; order restore before ban (Control Center contract).
  if (enabled.has("warn") && lifecycle === "ACTIVE") out.push("warn");
  if (enabled.has("suspend")) out.push("suspend");
  if (enabled.has("unsuspend") || enabled.has("unblock")) out.push("restore");
  if (enabled.has("block")) out.push("ban");
  return out;
}

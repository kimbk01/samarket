"use client";

import { appLocaleTag } from "@/lib/i18n/pick-by-language";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminMe } from "@/hooks/useAdminMe";
import { adminMemberMessengerHref } from "@/lib/admin-users/admin-member-messenger-link";
import {
  MEMBER_DETAIL_EDIT_CTA_KEY,
  MEMBER_DETAIL_PASSWORD_CTA_KEY,
  MEMBER_DETAIL_SYSTEM_KEY_KEY,
  memberDetailPrimaryActions,
  memberDetailSignupOriginLabel,
  memberDetailStoreHref,
  resolveMemberDetailActionPolicy,
} from "@/lib/admin-users/member-detail-presentation";
import {
  memberAdminBadgeClassName,
  memberDetailContactEmail,
  memberDetailLoginIdLabel,
  memberDetailNicknameIfDistinct,
  resolveMemberDetailHeaderBadges,
} from "@/lib/admin-users/member-detail-control-center-ia";
import { MEMBER_ADMIN_TYPOGRAPHY_CLASS } from "@/lib/admin-users/member-admin-visual-ssot";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { adminMembershipRoleFromRow } from "@/lib/admin-users/member-role-badges";
import { adminPhoneWithCountry } from "@/lib/phone/admin-phone-country-display";
import type { AdminUser } from "@/lib/types/admin-user";
import { EditMemberForm } from "./EditMemberForm";
import { EditAdminForm } from "./EditAdminForm";
import { MEMBER_ADMIN_COPY_KEY } from "@/lib/admin-users/member-admin-copy-ssot";
import { AdminMemberPasswordDialog } from "./AdminMemberPasswordDialog";
import { AdminMemberDibayIdDialog } from "./AdminMemberDibayIdDialog";
import { AdminMemberIdPanel } from "@/components/admin/users/AdminMemberIdPanel";
import { AdminMemberStoreRelationDialog } from "./AdminMemberStoreRelationDialog";
import { AdminMemberPrivilegeDialog } from "./AdminMemberPrivilegeDialog";
import {
  memberPrivilegePresentationFromMembership,
  resolveMemberPrivilegeActionPolicy,
  type MemberPrivilegeMutationOp,
} from "@/lib/admin-users/member-admin-privilege-ssot";
import { MEMBER_STORE_RELATION_COPY, resolveCanonicalMemberStore } from "@/lib/admin-users/member-store-relation-ssot";
import { AdminMemberVerificationDialog } from "./AdminMemberVerificationDialog";
import {
  displayNameForDetailUser,
  formatAdminLiteDate,
  formatAdminLiteDateTime,
  publicIdForDetailUser,
  resolveDetailAuthProvider,
} from "./admin-user-lite-display";
import type {
  AdminPersonMembershipRow,
  AdminPersonStoreRow,
  AdminUserDetailPayload,
} from "./AdminTestUserDetail";

function toEditUser(user: AdminUserDetailPayload, display: string): AdminUser {
  return {
    id: user.id,
    nickname: (user.nickname ?? "").trim() || display,
    displayName: display,
    username: user.username,
    loginUsername: user.username ?? undefined,
    dibay_id: user.dibay_id,
    email: user.email ?? undefined,
    phone: user.contact_phone ?? undefined,
    memberType: "normal",
    moderationStatus: (user.moderation_status ?? "normal") as AdminUser["moderationStatus"],
    productCount: 0,
    soldCount: 0,
    reviewCount: 0,
    reportCount: 0,
    chatCount: 0,
    joinedAt: user.created_at ?? new Date().toISOString(),
    profileRole: user.role,
    hasProfile: user.hasProfile,
    phoneVerified: user.phone_verified === true,
    verificationStatus: user.phone_verification_status,
    memberStatus: user.member_status ?? undefined,
  };
}

export function AdminMemberMasterHeader({
  user,
  stores,
  adminMembership,
  onUpdated,
  onOpenTab,
}: {
  user: AdminUserDetailPayload;
  stores: AdminPersonStoreRow[];
  adminMembership: AdminPersonMembershipRow | null;
  onUpdated?: () => void;
  onOpenTab?: (tab: "account" | "overview" | "store") => void;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  const { isSuperAdmin, hasPermission, loading: meLoading, snapshot } = useAdminMe();
  const locale = appLocaleTag(language);
  const empty = t("admin_users_empty_placeholder");
  const display = displayNameForDetailUser(user);
  const publicId = publicIdForDetailUser(user);
  const nicknameSecondary = memberDetailNicknameIfDistinct(display, user.nickname);
  const contactEmail = memberDetailContactEmail(user.email);
  /** F1: 로그인 아이디 = 관리자 발급 로그인 주소 기준 (username 은 자동 아이디로 바뀔 수 있음) */
  const loginId = memberDetailLoginIdLabel(user.manual_login_id);
  const canonicalStore = resolveCanonicalMemberStore(stores);
  const hasStore = Boolean(canonicalStore);
  const primaryStore = canonicalStore;
  const isAdmin = Boolean(adminMembership);
  const membershipRole = adminMembershipRoleFromRow(adminMembership?.role);
  const isSuper = membershipRole === "super_admin" || (isAdmin && isSuperAdmin);
  const signupOrigin = memberDetailSignupOriginLabel(user.signup_provider ?? resolveDetailAuthProvider(user.email), language);
  const [showEdit, setShowEdit] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showDibayId, setShowDibayId] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [showStoreRel, setShowStoreRel] = useState(false);
  const [showPrivilege, setShowPrivilege] = useState(false);
  const [showPrivilegeView, setShowPrivilegeView] = useState(false);
  const [showStaffEdit, setShowStaffEdit] = useState(false);
  const [passwordResetSupported, setPasswordResetSupported] = useState(false);
  const [showSystemKey, setShowSystemKey] = useState(false);
  const editUser = useMemo(() => toEditUser(user, display), [user, display]);

  const badges = resolveMemberDetailHeaderBadges({
    moderationStatus: user.moderation_status,
    status: user.status,
    phoneVerified: user.phone_verified,
    hasStore,
    hasAdminMembership: isAdmin,
    isSuperAdmin: isSuper,
  });

  useEffect(() => {
    // Wait for admin me session; early auth GET can 401 and stick password CTA off.
    if (meLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/auth`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) {
          if (!cancelled) setPasswordResetSupported(false);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { passwordResetSupported?: boolean };
        if (!cancelled) setPasswordResetSupported(data.passwordResetSupported === true);
      } catch {
        if (!cancelled) setPasswordResetSupported(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id, meLoading, snapshot?.userId]);
  /** 필리핀·한국 번호 모두 — 인증 패널과 같은 표시 (🇵🇭/🇰🇷 나라 · +63/+82 표기). */
  const phone =
    adminPhoneWithCountry(user.contact_phone, (c) =>
      t(c === "KR" ? "my_phone_country_name_KR" : "my_phone_country_name_PH"),
    ) || empty;

  const canManageMember = isSuperAdmin || hasPermission("users");
  const decisions = useMemo(() => {
    if (meLoading) return [];
    return resolveMemberDetailActionPolicy({
      moderationStatus: user.moderation_status,
      status: user.status,
      operator: {
        canModerate: canManageMember,
        canEditProfile: canManageMember,
        // 재감사 v2 §4-6 · 결정 3: 임시 비밀번호 = 최고관리자 전용 (API 와 같은 판정)
        canResetPassword: isSuperAdmin,
        canManagePrivilege: isSuperAdmin,
        canWithdraw: canManageMember,
        canPurge: /* 어드민 감사 2단계 PM3: purge = 최고관리자만 (API 와 같은 판정) */ isSuperAdmin,
        isSelf: Boolean(snapshot?.userId && snapshot.userId === user.id),
        targetIsSuperAdmin: membershipRole === "super_admin",
        targetPrivilege: memberPrivilegePresentationFromMembership({
          hasActiveAdminMembership: isAdmin,
          role: membershipRole,
        }),
      },
      hasStoreRelationship: hasStore,
      passwordResetSupported,
    });
  }, [
    meLoading,
    user.moderation_status,
    user.status,
    user.id,
    canManageMember,
    isSuperAdmin,
    hasStore,
    snapshot?.userId,
    membershipRole,
    passwordResetSupported,
  ]);

  const primary = memberDetailPrimaryActions(decisions);
  const canEdit = Boolean(primary.editProfile?.visible && primary.editProfile.enabled);
  const privilegeDecision = primary.managePrivilege;
  const canPrivilegeMutate = Boolean(privilegeDecision?.visible && privilegeDecision.enabled);
  const privilegePresentation = memberPrivilegePresentationFromMembership({
    hasActiveAdminMembership: isAdmin,
    role: membershipRole,
  });
  // G9: SA → general admin staff settings via EditAdminForm.
  // Super Admin targets: restore staff edit (display name + self password only; role/permissions protected).
  // Not mixed with member S16 for general admin; list AdminStaffTable remains unmounted (P2).
  const isSelfOperator = Boolean(snapshot?.userId && snapshot.userId === user.id);
  const privilegeOp: MemberPrivilegeMutationOp | null =
    privilegePresentation === "admin"
      ? "revoke"
      : privilegePresentation === "member"
        ? "promote"
        : null;
  /** CAP-PRIV-VIEW — status dialog (never a no-op tab switch). */
  const privilegeViewDecision = resolveMemberPrivilegeActionPolicy({
    canManagePrivilege: isSuperAdmin,
    isSelf: isSelfOperator,
    targetPresentation: privilegePresentation,
  });
  // SA self: show password CTA from session identity alone — do not wait on /auth probe.
  const saSelfPassword =
    !meLoading &&
    isSuperAdmin &&
    privilegePresentation === "super_admin" &&
    isSelfOperator;
  const canPassword = Boolean(
    (primary.managePassword?.visible && primary.managePassword.enabled) || saSelfPassword,
  );
  const canEditStaff = Boolean(
    isSuperAdmin &&
      !meLoading &&
      (privilegePresentation === "admin"
        ? !isSelfOperator
        : privilegePresentation === "super_admin"),
  );

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface px-4 py-3" data-member-detail-header="1">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-sam-primary-soft text-[16px] font-bold text-sam-primary">
            {display.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className={MEMBER_ADMIN_TYPOGRAPHY_CLASS.MEMBER_PRIMARY_NAME} data-member-display-name="1">
              {display}
            </h2>
            {nicknameSecondary ? (
              <p className={MEMBER_ADMIN_TYPOGRAPHY_CLASS.MEMBER_SECONDARY_NAME} data-member-nickname="1">
                {nicknameSecondary}
              </p>
            ) : null}
            {publicId ? (
              <p className={MEMBER_ADMIN_TYPOGRAPHY_CLASS.MEMBER_IDENTIFIER} data-member-public-id="1">
                {publicId}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-member-orthogonal-badges="1">
              {badges.map((badge) => (
                <span
                  key={`${badge.axis}-${badge.key}`}
                  className={memberAdminBadgeClassName(badge.tone)}
                  data-member-badge-axis={badge.axis}
                  data-member-account-state={badge.axis === "account" ? "1" : undefined}
                  data-member-verification={badge.axis === "verify" ? "1" : undefined}
                  data-member-store-badge={badge.axis === "store" ? "1" : undefined}
                  data-member-admin-badge={badge.axis === "privilege" ? "1" : undefined}
                >
                  {t(badge.labelKey)}
                </span>
              ))}
            </div>
            <p className="text-xs text-sam-muted" data-member-signup-origin="1">
              {t("admin_users_master_signup_origin", { origin: signupOrigin })}
            </p>
            <p className="text-sm text-sam-fg">
              {t("admin_users_lite_label_phone")} {phone}
              {contactEmail ? (
                <>
                  {" · "}
                  {t("admin_users_master_contact_email", { email: contactEmail })}
                </>
              ) : null}
              {loginId ? (
                <>
                  {" · "}
                  {t("admin_users_master_login_id", { id: loginId })}
                </>
              ) : null}
            </p>
            <p className="text-sm text-sam-fg">
              {t("admin_users_col_region")} {user.region_name?.trim() || empty}
              {" · "}
              {t("admin_users_col_joined")} {formatAdminLiteDate(user.created_at, locale, empty)}
              {" · "}
              {t("admin_users_col_last_login")} {formatAdminLiteDateTime(user.last_login_at, locale, empty)}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-sam-muted">
              <AdminChipButton selected={showSystemKey} onClick={() => setShowSystemKey((v) => !v)}>
                {t(MEMBER_DETAIL_SYSTEM_KEY_KEY)}
              </AdminChipButton>
              {showSystemKey ? (
                <>
                  <span className="font-mono">{user.id}</span>
                  <AdminActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(user.id).catch(() => {});
                    }}
                  >
                    {t("admin_users_action_copy_uuid")}
                  </AdminActionButton>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-member-primary-actions="1">
          {canEdit ? (
            <AdminActionButton
              variant="primary"
              onClick={() => setShowEdit(true)}
              data-member-cta="edit"
              data-member-cta-variant="primary"
              data-member-cta-cap="CAP-PROFILE-EDIT"
            >
              {t(MEMBER_DETAIL_EDIT_CTA_KEY)}
            </AdminActionButton>
          ) : null}
          <AdminActionButton
            variant="secondary"
            onClick={() => router.push(adminMemberMessengerHref(user.id))}
            data-member-cta="messenger"
            data-member-cta-variant="secondary"
            data-member-cta-cap="CAP-MSG-MESSENGER"
          >
            {t("admin_users_cc_cta_messenger_view")}
          </AdminActionButton>
          {canPassword ? (
            <AdminActionButton
              variant="secondary"
              onClick={() => setShowPassword(true)}
              data-member-cta="password"
              data-member-cta-variant="secondary"
              data-member-cta-cap="CAP-PASSWORD"
            >
              {t(MEMBER_DETAIL_PASSWORD_CTA_KEY)}
            </AdminActionButton>
          ) : null}
          {canEditStaff ? (
            <AdminActionButton
              variant="secondary"
              onClick={() => setShowStaffEdit(true)}
              data-member-cta="staff_edit"
              data-member-cta-variant="secondary"
              data-member-cta-cap="CAP-PRIV-VIEW"
            >
              {t("admin_users_form_edit_admin_title")}
            </AdminActionButton>
          ) : null}
          {canEdit ? (
            <AdminActionButton
              variant="quiet"
              onClick={() => setShowDibayId(true)}
              data-member-cta="dibay_id"
              data-member-cta-variant="tertiary"
              data-member-cta-cap="CAP-DIBAY-ID"
            >
              {t(MEMBER_ADMIN_COPY_KEY.dibay_id_change)}
            </AdminActionButton>
          ) : null}
          <AdminActionButton
            variant="quiet"
            onClick={() => setShowVerify(true)}
            data-member-cta="account_tab"
            data-member-cta-variant="tertiary"
            data-member-cta-cap="CAP-VERIFY-VIEW"
          >
            {t(MEMBER_ADMIN_COPY_KEY.verify_manage)}
          </AdminActionButton>
          {primaryStore ? (
            <AdminActionLink
              href={memberDetailStoreHref(primaryStore.id)}
              variant="quiet"
              data-member-cta="store_detail"
              data-member-cta-variant="tertiary"
              data-member-cta-cap="CAP-STORE-VIEW"
            >
              {t("admin_users_master_store_detail")}
            </AdminActionLink>
          ) : null}
          <AdminActionButton
            variant="quiet"
            onClick={() => setShowStoreRel(true)}
            data-member-cta="store_rel"
            data-member-cta-variant="tertiary"
            data-member-cta-cap="CAP-STORE-REL"
          >
            {MEMBER_STORE_RELATION_COPY.manage_cta}
          </AdminActionButton>
          {canPrivilegeMutate && privilegeOp && privilegeDecision ? (
            <AdminActionButton
              variant={privilegeOp === "revoke" ? "secondary" : "quiet"}
              onClick={() => setShowPrivilege(true)}
              data-member-cta={privilegeOp === "revoke" ? "privilege_revoke" : "privilege_promote"}
              data-member-cta-variant={privilegeOp === "revoke" ? "secondary" : "tertiary"}
              data-member-cta-cap={privilegeOp === "revoke" ? "CAP-PRIV-REVOKE" : "CAP-PRIV-PROMOTE"}
            >
              {privilegeDecision.labelKo}
            </AdminActionButton>
          ) : null}
          <AdminActionButton
            variant="quiet"
            onClick={() => setShowPrivilegeView(true)}
            data-member-cta="privilege_view"
            data-member-cta-variant="tertiary"
            data-member-cta-cap="CAP-PRIV-VIEW"
          >
            {t("admin_users_master_admin_role")}
          </AdminActionButton>
        </div>
      </div>
      {showEdit ? (
        <EditMemberForm
          user={editUser}
          onClose={() => setShowEdit(false)}
          onSuccess={() => {
            setShowEdit(false);
            onUpdated?.();
          }}
        />
      ) : null}
      <AdminMemberPasswordDialog
        open={showPassword}
        userId={user.id}
        onClose={() => setShowPassword(false)}
        onSuccess={() => onUpdated?.()}
      />
      {/* 설계안 v3 시안 J — 기본 아이디·상태·변경권·변경 이력 (회원 아이디가 바뀌면 다시 불러온다) */}
      <AdminMemberIdPanel key={user.dibay_id ?? ""} userId={user.id} canEdit={canEdit} />
      <AdminMemberDibayIdDialog
        open={showDibayId}
        userId={user.id}
        currentDibayId={user.dibay_id}
        isAdminCreatedMember={user.signup_provider === "manual"}
        onClose={() => setShowDibayId(false)}
        onSuccess={() => onUpdated?.()}
      />
      <AdminMemberVerificationDialog
        open={showVerify}
        userId={user.id}
        publicId={user.dibay_id}
        phone={user.contact_phone}
        phoneVerified={user.phone_verified === true}
        verificationStatus={user.phone_verification_status}
        onClose={() => setShowVerify(false)}
        onSuccess={() => onUpdated?.()}
      />
      <AdminMemberStoreRelationDialog
        open={showStoreRel}
        stores={stores}
        onClose={() => setShowStoreRel(false)}
      />
      <AdminMemberPrivilegeDialog
        open={showPrivilegeView}
        mode="view"
        userId={user.id}
        displayName={display}
        publicId={publicId}
        currentPrivilege={privilegePresentation}
        disabledReasonKo={privilegeViewDecision.disabledReasonKo ?? null}
        onClose={() => setShowPrivilegeView(false)}
      />
      {privilegeOp ? (
        <AdminMemberPrivilegeDialog
          open={showPrivilege}
          mode="mutate"
          op={privilegeOp}
          userId={user.id}
          displayName={display}
          publicId={publicId}
          currentPrivilege={privilegePresentation}
          onClose={() => setShowPrivilege(false)}
          onSuccess={() => onUpdated?.()}
        />
      ) : null}
      {showStaffEdit ? (
        <EditAdminForm
          staffId={user.id}
          isSelf={isSelfOperator}
          onClose={() => setShowStaffEdit(false)}
          onSuccess={() => {
            setShowStaffEdit(false);
            onUpdated?.();
          }}
        />
      ) : null}
    </div>
  );
}

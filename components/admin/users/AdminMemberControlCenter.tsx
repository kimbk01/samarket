"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminMe } from "@/hooks/useAdminMe";
import type {
  AdminPersonMembershipRow,
  AdminPersonStoreRow,
  AdminUserDetailPayload,
} from "@/components/admin/users/AdminTestUserDetail";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminMemberMasterHeader } from "@/components/admin/users/AdminMemberMasterHeader";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminMemberAlertStrip } from "@/components/admin/users/AdminMemberAlertStrip";
import { AdminMemberOverviewPanel } from "@/components/admin/users/AdminMemberOverviewPanel";
import { AdminMemberAuthPanel } from "@/components/admin/users/AdminMemberAuthPanel";
import { AdminMemberAddressPanel } from "@/components/admin/users/AdminMemberAddressPanel";
import { AdminMemberCommunityPanel } from "@/components/admin/users/AdminMemberCommunityPanel";
import { AdminMemberTradePanel } from "@/components/admin/users/AdminMemberTradePanel";
import { AdminMemberDeliveryPanel } from "@/components/admin/users/AdminMemberDeliveryPanel";
import { AdminMemberStorePanel } from "@/components/admin/users/AdminMemberStorePanel";
import { AdminMemberChatPanel } from "@/components/admin/users/AdminMemberChatPanel";
import { AdminMemberOpsPanel } from "@/components/admin/users/AdminMemberOpsPanel";
import { AdminMemberReportsPanel } from "@/components/admin/users/AdminMemberReportsPanel";
import { AdminMemberSanctionsPanel } from "@/components/admin/users/AdminMemberSanctionsPanel";
import { AdminMemberDangerZone } from "@/components/admin/users/AdminMemberDangerZone";
import {
  executeMemberManagementAction,
  type MemberManagementActionId,
} from "@/lib/admin-users/member-management-actions-client";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { AdminUserPointsSection } from "@/components/admin/users/AdminUserPointsSection";
import { AdminUserTrustSection } from "@/components/admin/users/AdminUserTrustSection";
import {
  MEMBER_DETAIL_BACK_LIST_KEY,
  MEMBER_DETAIL_TAB_LABEL_KEY,
  memberDetailDangerActions,
  memberDetailListHrefFallback,
  memberDetailShouldUseHistoryBack,
  resolveMemberDetailActionPolicy,
} from "@/lib/admin-users/member-detail-presentation";
import {
  MEMBER_DETAIL_TAB_ORDER,
  parseMemberDetailTab,
  type MemberDetailCcTabId,
} from "@/lib/admin-users/member-detail-control-center-ia";
import { adminMembershipRoleFromRow } from "@/lib/admin-users/member-role-badges";
import {
  ADMIN_USERS_LITE_PAGE_BG,
} from "@/lib/ui/admin-users-lite-styles";

const FROM_POST_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseFromPostId(raw: string | null): string | null {
  const id = String(raw ?? "").trim();
  return id && FROM_POST_UUID_RE.test(id) ? id : null;
}

/** Approved IA order; points/trust retained as existing operational data. */
export const ADMIN_MEMBER_CC_TABS = MEMBER_DETAIL_TAB_ORDER;

export type AdminMemberCcTab = MemberDetailCcTabId;

function parseCcTab(raw: string | null | undefined): AdminMemberCcTab {
  return parseMemberDetailTab(raw);
}

export function AdminMemberControlCenter({
  user,
  stores,
  adminMembership,
  activityStatus: _activityStatus,
  initialTab,
  onUpdated,
}: {
  user: AdminUserDetailPayload;
  stores: AdminPersonStoreRow[];
  adminMembership: AdminPersonMembershipRow | null;
  activityStatus: "not_implemented" | "ok";
  initialTab?: string | null;
  onUpdated?: () => void;
}) {
  const { t, safeT, language } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const { isSuperAdmin, hasPermission, loading: meLoading, snapshot } = useAdminMe();
  const searchParams = useSearchParams();
  const fromPostId = parseFromPostId(searchParams.get("fromPost"));
  const tab = parseCcTab(initialTab ?? searchParams.get("tab"));
  const [visited, setVisited] = useState<Set<AdminMemberCcTab>>(
    () => new Set([parseCcTab(initialTab ?? searchParams.get("tab"))]),
  );

  const selectTab = useCallback(
    (next: AdminMemberCcTab) => {
      setVisited((prev) => {
        if (prev.has(next)) return prev;
        const copy = new Set(prev);
        copy.add(next);
        return copy;
      });
      const params = new URLSearchParams(searchParams.toString());
      if (next === "overview") params.delete("tab");
      else params.set("tab", next);
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  useEffect(() => {
    setVisited((prev) => {
      if (prev.has(tab)) return prev;
      const copy = new Set(prev);
      copy.add(tab);
      return copy;
    });
  }, [tab]);

  const goBackToList = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      const ref = typeof document !== "undefined" ? document.referrer : "";
      if (memberDetailShouldUseHistoryBack(ref) || !ref) {
        router.back();
        return;
      }
    }
    router.push(memberDetailListHrefFallback());
  }, [router]);

  const lazy = useMemo(() => visited, [visited]);

  const canManageMember = isSuperAdmin || hasPermission("users");
  const [dangerBusy, setDangerBusy] = useState(false);
  const membershipRole = adminMembershipRoleFromRow(adminMembership?.role);
  const dangerActions = useMemo(() => {
    if (meLoading) return [];
    const decisions = resolveMemberDetailActionPolicy({
      moderationStatus: user.moderation_status,
      status: user.status,
      operator: {
        canModerate: canManageMember,
        canEditProfile: canManageMember,
        canResetPassword: /* 재감사 v2 결정 3: 임시 비밀번호 = 최고관리자만 */ isSuperAdmin,
        canManagePrivilege: isSuperAdmin,
        canWithdraw: canManageMember,
        canPurge: /* 어드민 감사 2단계 PM3: purge = 최고관리자만 (API 와 같은 판정) */ isSuperAdmin,
        isSelf: Boolean(snapshot?.userId && snapshot.userId === user.id),
        targetIsSuperAdmin: membershipRole === "super_admin",
      },
      hasStoreRelationship: stores.length > 0,
      passwordResetSupported: true,
    });
    return memberDetailDangerActions(decisions);
  }, [
    meLoading,
    user.moderation_status,
    user.status,
    user.id,
    canManageMember,
    isSuperAdmin,
    stores.length,
    snapshot?.userId,
    membershipRole,
  ]);

  const runDangerAction = useCallback(
    async (actionId: MemberManagementActionId) => {
      if (dangerBusy) return;
      const label =
        actionId === "purge"
          ? t("admin_users_member_action_purge")
          : actionId === "withdraw"
            ? t("admin_users_member_action_withdraw")
            : actionId === "suspend"
              ? t("admin_users_member_action_suspend")
              : actionId === "block"
                ? t("admin_users_member_action_block")
                : actionId === "unsuspend"
                  ? t("admin_users_member_action_unsuspend")
                  : actionId === "unblock"
                    ? t("admin_users_member_action_unblock")
                    : actionId === "warn"
                      ? t("admin_users_member_action_warn")
                      : actionId;
      let confirmTitle =
        actionId === "purge"
          ? t("admin_users_member_purge_confirm_title")
          : t("admin_users_member_action_confirm_title", { label });
      if (actionId === "purge") {
        try {
          const res = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/purge-preview`, {
            credentials: "include",
            cache: "no-store",
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            purgeAllowed?: boolean;
            blockers?: string[];
            protectedTarget?: boolean;
          };
          if (res.ok && data.ok) {
            if (data.protectedTarget) {
              await dibayAlert({ title: t("admin_users_member_purge_protected_admin") });
              return;
            }
            if (!data.purgeAllowed) {
              await dibayAlert({
                title: t("admin_users_member_purge_blocked", { blockers: (data.blockers ?? []).join("\n") || "unknown" }),
              });
              return;
            }
            confirmTitle = t("admin_users_member_purge_confirm_title_checked");
          }
        } catch {
          /* preview failure does not auto-allow; still confirm with warning */
          confirmTitle = t("admin_users_member_purge_preview_failed_confirm");
        }
      }
      // R2 — 영구 삭제·탈퇴 = purge(L3: 사유 + 대상 재입력) · 정지·차단·경고 = sanction(L2) · 해제 = liftSanction(L2).
      // 확인창의 사유를 그대로 API 로 보낸다 (고정 문자열 사유 금지).
      const isPurgeLike = actionId === "purge" || actionId === "withdraw";
      const isLift = actionId === "unsuspend" || actionId === "unblock";
      const retypeValue =
        String(user.nickname ?? "").trim() ||
        String(user.display_name ?? "").trim() ||
        String(user.username ?? "").trim() ||
        user.id;
      const confirmed = await confirmAdminAction({
        level: adminActionLevel(isPurgeLike ? "purge" : isLift ? "liftSanction" : "sanction"),
        ko: true,
        title: confirmTitle,
        confirmLabel: label,
        destructive: isPurgeLike || actionId === "block",
        retypeValue: isPurgeLike ? retypeValue : undefined,
      });
      if (!confirmed.ok) return;
      const reason = confirmed.reason?.trim() ?? "";
      if (!reason) return;
      setDangerBusy(true);
      try {
        const result = await executeMemberManagementAction({
          userId: user.id,
          action: actionId,
          reason,
          language,
        });
        if (!result.ok) {
          const extra =
            result.blockers && result.blockers.length > 0 ? `\n${result.blockers.join(", ")}` : "";
          await dibayAlert({
            title: `${result.message ?? result.error ?? t("admin_users_member_action_failed")}${extra}`,
          });
          return;
        }
        if (actionId === "purge" || actionId === "withdraw") {
          window.location.href = "/admin/users";
          return;
        }
        // 회원 제재 ↔ 사장님 매장 판매 연동 경고 (DEF-68)
        if (result.message) {
          await dibayAlert({ title: t("admin_users_member_action_done"), description: result.message });
        }
        onUpdated?.();
      } finally {
        setDangerBusy(false);
      }
    },
    [dangerBusy, onUpdated, user.id, user.nickname, user.display_name, user.username, t, language],
  );

  return (
    <div className={`${ADMIN_USERS_LITE_PAGE_BG} space-y-3 pb-6`} data-member-detail-control-center="1">
      <div className="sticky top-0 z-20 space-y-3 bg-sam-surface-muted pb-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <nav className="text-xs font-medium text-sam-muted" aria-label={t("admin_shell_breadcrumb")}>
            <span>{t("admin_users_lite_breadcrumb_members")}</span>
            <span className="mx-1.5 text-sam-meta">›</span>
            <AdminActionButton variant="quiet" size="sm" className="!h-auto !px-0 text-xs" onClick={goBackToList}>
              {t(MEMBER_DETAIL_BACK_LIST_KEY)}
            </AdminActionButton>
            <span className="mx-1.5 text-sam-meta">›</span>
            <span className="text-sam-fg">{t("admin_users_detail_title")}</span>
          </nav>
        </div>
        <AdminPageHeader
          titleKey="admin_users_detail_title"
          actions={{
            secondary: [
              fromPostId ? (
                <AdminActionLink key="post" href={`/admin/products/${fromPostId}`} variant="secondary">
                  {safeT("admin_users_back_to_post")}
                </AdminActionLink>
              ) : null,
              <AdminActionButton key="back" variant="secondary" onClick={goBackToList} data-member-detail-back="1">
                {t("admin_users_lite_back_to_list")}
              </AdminActionButton>,
            ],
          }}
        />
        <AdminMemberMasterHeader
          user={user}
          stores={stores}
          adminMembership={adminMembership}
          onUpdated={onUpdated}
          onOpenTab={(next) => selectTab(next)}
        />
        <AdminMemberAlertStrip user={user} stores={stores} />
        <div className="rounded-ui-rect border border-sam-border bg-sam-surface px-1" data-member-detail-tabs="1">
          <AdminTabs
            ariaLabel={t("admin_users_detail_title")}
            tabs={ADMIN_MEMBER_CC_TABS.map((id) => ({ id, label: t(MEMBER_DETAIL_TAB_LABEL_KEY[id]) }))}
            value={tab}
            syncUrl={false}
            onChange={(id) => selectTab(id as AdminMemberCcTab)}
            className="border-b-0"
          />
        </div>
      </div>

      {lazy.has("overview") ? (
        <div hidden={tab !== "overview"}>
          <AdminMemberOverviewPanel
            user={user}
            stores={stores}
            adminMembership={adminMembership}
            onOpenTab={(next) => selectTab(next as AdminMemberCcTab)}
          />
        </div>
      ) : null}

      {lazy.has("account") ? (
        <div hidden={tab !== "account"}>
          <AdminMemberAuthPanel user={user} />
        </div>
      ) : null}

      {lazy.has("store") ? (
        <div hidden={tab !== "store"}>
          <AdminMemberStorePanel stores={stores} />
        </div>
      ) : null}

      {lazy.has("community") ? (
        <div hidden={tab !== "community"}>
          <AdminMemberCommunityPanel
            userId={user.id}
            memberName={String(user.display_name || user.nickname || user.id)}
          />
        </div>
      ) : null}

      {lazy.has("trade") ? (
        <div hidden={tab !== "trade"}>
          <AdminMemberTradePanel userId={user.id} />
        </div>
      ) : null}

      {lazy.has("delivery") ? (
        <div hidden={tab !== "delivery"}>
          <AdminMemberDeliveryPanel userId={user.id} />
        </div>
      ) : null}

      {lazy.has("chat") ? (
        <div hidden={tab !== "chat"}>
          <AdminMemberChatPanel userId={user.id} />
        </div>
      ) : null}

      {lazy.has("reports") ? (
        <div hidden={tab !== "reports"}>
          <AdminMemberReportsPanel
            user={user}
            onOpenOps={() => selectTab("ops")}
          />
        </div>
      ) : null}

      {lazy.has("sanctions") ? (
        <div hidden={tab !== "sanctions"}>
          <AdminMemberSanctionsPanel userId={user.id} />
        </div>
      ) : null}

      {lazy.has("address") ? (
        <div hidden={tab !== "address"}>
          <AdminMemberAddressPanel userId={user.id} />
        </div>
      ) : null}

      {lazy.has("ops") ? (
        <div hidden={tab !== "ops"}>
          <AdminMemberOpsPanel
            userId={user.id}
            nickname={user.display_name || user.nickname || user.id}
            moderationStatus={user.moderation_status}
            onUpdated={onUpdated}
          />
        </div>
      ) : null}

      {lazy.has("points") ? (
        <div hidden={tab !== "points"}>
          <AdminUserPointsSection userId={user.id} />
        </div>
      ) : null}

      {lazy.has("trust") ? (
        <div hidden={tab !== "trust"}>
          <AdminUserTrustSection
            userId={user.id}
            readOnly={user.hasProfile === false}
            onUpdated={onUpdated}
          />
        </div>
      ) : null}

      <AdminMemberDangerZone
        actions={dangerActions}
        busy={dangerBusy}
        onAction={(id) => {
          void runDangerAction(id as MemberManagementActionId);
        }}
      />

    </div>
  );
}

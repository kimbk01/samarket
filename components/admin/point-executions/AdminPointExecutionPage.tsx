"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { pointBoardLabel, pointUserTypeLabel } from "@/components/admin/points/admin-points-notifications-i18n";

import { useState } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { MemberOpsListBody } from "@/components/admin/member-ops/MemberOpsListBody";
import { useMemberOpsPagedFetch } from "@/lib/admin/member-ops-list/use-member-ops-paged-fetch";
import { ADMIN_LIST_QUERY_DEFAULT_SIZE, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import { adminFetch } from "@/lib/admin/admin-fetch-client";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { useAdminPointExecutionData } from "@/hooks/useAdminPointExecutionData";
import { BOARD_OPTIONS } from "@/lib/point-policies/point-policy-utils";
import type { PointReclaimPolicy, PointRewardLog } from "@/lib/types/point-execution";
import {
  AdminPointExecutionFilterBar,
  POINT_EXECUTION_FILTER_EXTRAS,
  POINT_EXECUTION_STATUSES,
} from "./AdminPointExecutionFilterBar";
import { AdminPointExecutionTable } from "./AdminPointExecutionTable";
import { PointReclaimPolicyTable } from "./PointReclaimPolicyTable";
import { PointRewardLogList } from "./PointRewardLogList";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

type TabId = "executions" | "reclaim" | "logs";

type PendingRewardGrant = {
  boardKey: string;
  actionType: "write" | "comment";
  targetId: string;
  targetType: "post" | "comment";
  userId: string;
  userNickname: string;
  userType: "free" | "premium";
  /** 정책 미리보기 지급액 (잔액 0 기준 = 실제 지급 상한) */
  previewPoint: number;
};

export function AdminPointExecutionPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const tabs: { id: TabId; label: string }[] = [
    { id: "executions", label: t("admin_points_exec_tab_executions") },
    { id: "reclaim", label: t("admin_points_exec_tab_reclaim") },
    { id: "logs", label: t("admin_points_exec_tab_logs") },
  ];
  const [activeTab, setActiveTab] = useState<TabId>("executions");
  const lq = useAdminListQuery({ statuses: POINT_EXECUTION_STATUSES, extras: POINT_EXECUTION_FILTER_EXTRAS });
  const action = useAdminRouteAction("/admin/point-executions");
  /** 재감사 v2 §1-7·4-2: 회수 정책 = 돈 처리 → 재무 키 (서버 `requireAdminMoneyAction("pointReclaimPolicy")` 와 같은 판정) */
  const moneyAction = useAdminRouteAction(ADMIN_MONEY_ACTION_ROUTE);
  const [refresh, setRefresh] = useState(0);
  const [grantBusy, setGrantBusy] = useState(false);
  const toast = useAdminToast();
  const [reclaimBusy, setReclaimBusy] = useState(false);
  const [reclaimResult, setReclaimResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(
    null
  );

  const { executions, total, reclaimPolicies, loading, loaded, error } = useAdminPointExecutionData(
    `${lq.refreshKey}:${refresh}`,
    lq.apiQueryString
  );
  /** 보상 로그 탭 — 서버 페이지 (`view=logs`, 예전 200건 고정 상한 제거). 필터가 없어 쪽·크기만 화면 상태로 둔다. */
  const [logPage, setLogPage] = useState(1);
  const [logSize, setLogSize] = useState<AdminListPageSize>(ADMIN_LIST_QUERY_DEFAULT_SIZE);
  const logs = useMemberOpsPagedFetch<PointRewardLog>(
    activeTab === "logs"
      ? `/api/admin/point-executions?view=logs&limit=${logSize}&offset=${(logPage - 1) * logSize}`
      : null,
    "rewardLogs",
    refresh
  );

  const toggleReclaim = async (p: PointReclaimPolicy) => {
    if (reclaimBusy || !moneyAction.allowed) return;
    const nextLabel = p.isActive ? t("admin_points_status_inactive") : t("admin_points_status_active");
    const c = await confirmAdminAction({
      level: adminActionLevel("pointReclaimPolicy"),
      ko,
      title: t("admin_point_executions_change_reclaim_policy_status"),
      description: t("admin_point_executions_set_reclaim_policy", { nextLabel }),
      confirmLabel: adminCta("save", ko),
    });
    if (!c.ok) return;
    setReclaimBusy(true);
    setReclaimResult(null);
    try {
      const res = await adminFetch(`/api/admin/point-executions/reclaim/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !p.isActive, reason: c.reason }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || json.ok === false) {
        setReclaimResult({ ok: false, code: json.error ?? "update_failed" });
        return;
      }
      setReclaimResult({ ok: true, message: t("admin_saved") });
      setRefresh((r) => r + 1);
    } catch {
      setReclaimResult({ ok: false, code: "network_error" });
    } finally {
      setReclaimBusy(false);
    }
  };

  /**
   * V3-07: 실제 포인트가 지급된다 — 정책 미리보기로 지급액 확인 → 확인창(payout · L2)에서
   * 사유(2자 이상)를 받아 POST 본문 `reason` 으로 보낸다 (원장·감사 기록).
   */
  const handleTestExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const boardKey = (form.querySelector('[name="boardKey"]') as HTMLSelectElement)?.value ?? "general";
    const actionType = ((form.querySelector('[name="actionType"]') as HTMLSelectElement)?.value ?? "write") as "write" | "comment";
    const targetId = ((form.querySelector('[name="targetId"]') as HTMLInputElement)?.value ?? "").trim();
    const targetType = ((form.querySelector('[name="targetType"]') as HTMLSelectElement)?.value ?? "post") as "post" | "comment";
    const userId = (form.querySelector('[name="userId"]') as HTMLInputElement)?.value ?? "me";
    const userNickname = ((form.querySelector('[name="userNickname"]') as HTMLInputElement)?.value ?? "").trim();
    const userType = ((form.querySelector('[name="userType"]') as HTMLSelectElement)?.value ?? "free") as "free" | "premium";
    if (!userNickname) {
      toast.error(t("admin_point_executions_enter_target_nickname"));
      return;
    }
    if (!targetId) {
      toast.error(t("admin_point_executions_enter_post_comment_id"));
      return;
    }
    // 정책 미리보기 (잔액 0 기준 — 무상 한도 적용 전이라 실제 지급액의 상한)
    const simRes = await adminFetch("/api/admin/point-policies/simulate", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ boardKey, actionType, userType, currentPointBalance: 0 }),
    });
    const simJson = (await simRes.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      result?: { rewardPoint?: number } | null;
    };
    if (!simRes.ok || !simJson.ok) {
      toast.error(adminOperatorErrorMessage(simJson.error || "db_error", ko));
      return;
    }
    const previewPoint = Math.max(0, Math.trunc(Number(simJson.result?.rewardPoint ?? 0)));
    if (previewPoint < 1) {
      toast.error(t("admin_point_executions_current_policy_grants_0_points"));
      return;
    }
    const pendingGrant: PendingRewardGrant = {
      boardKey,
      actionType,
      targetId,
      targetType,
      userId,
      userNickname,
      userType,
      previewPoint,
    };
    const c = await confirmAdminAction({
      level: adminActionLevel("realPointGrant"),
      ko,
      title: t("admin_point_executions_grant_real_points"),
      // V3-07 — 대상 닉네임과 지급액을 그대로 다시 입력해야 실행된다.
      retypeValue: `${userNickname} ${previewPoint}`,
      description: t("admin_point_executions_up_p_will_actually_credited", { userNickname, userId, previewPoint }),
      confirmLabel: adminCta("payout", ko),
      reasonPlaceholder: t("admin_point_executions_reason"),
    });
    if (!c.ok || !c.reason) return;
    await confirmGrant(pendingGrant, c.reason);
  };

  const confirmGrant = async (pendingGrant: PendingRewardGrant, reason: string) => {
    setGrantBusy(true);
    try {
      const { previewPoint, ...rest } = pendingGrant;
      const res = await adminFetch("/api/admin/point-executions/reward", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rest, reason, confirmedPoint: previewPoint }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        outcome?: "granted" | "already_processed" | "blocked";
        execution?: { status?: string; finalPoint?: number; reason?: string } | null;
      };
      if (!res.ok || !json.ok) {
        toast.error(adminOperatorErrorMessage(json.error || "db_error", ko));
        return;
      }
      const ex = json.execution;
      if (json.outcome === "granted" && ex?.status === "success") {
        toast.success(t("admin_point_executions_granted_p", { userNickname: pendingGrant.userNickname, finalPoint: ex.finalPoint ?? 0 }));
      } else {
        toast.info(
          json.outcome === "already_processed"
            ? t("admin_point_executions_already_rewarded_post_comment_nothing_granted")
            : t("admin_point_executions_not_granted", { reason: ex?.reason ?? t("admin_point_executions_blocked") })
        );
      }
      setRefresh((r) => r + 1);
    } finally {
      setGrantBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_menu_points_execute" />

      <AdminTabs
        tabs={tabs}
        ariaLabel={t("admin_point_executions_point_execution_tabs")}
        value={activeTab}
        onChange={(id) => setActiveTab(id as TabId)}
        syncUrl={false}
      />

      {!action.allowed && action.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
          {t("admin_point_executions_actions_disabled", { reason: action.reason })}
        </p>
      ) : null}

      {activeTab === "executions" && (
        <>
          <AdminCard titleKey="admin_points_exec_card_test">
            <form onSubmit={handleTestExecute} className="flex flex-wrap items-end gap-2 sam-text-body">
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_th_board")}</label>
                <select name="boardKey" className="rounded border border-sam-border px-2 py-1.5" defaultValue="general">
                  {BOARD_OPTIONS.map((b) => (
                    <option key={b.key} value={b.key}>
                      {pointBoardLabel(t, b.key)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_th_action")}</label>
                <select name="actionType" className="rounded border border-sam-border px-2 py-1.5" defaultValue="write">
                  <option value="write">{t("admin_points_policy_th_write")}</option>
                  <option value="comment">{t("admin_points_policy_th_comment")}</option>
                </select>
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_exec_label_target_id")}</label>
                <input name="targetId" type="text" className="w-28 rounded border border-sam-border px-2 py-1.5" defaultValue="" required />
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_exec_label_target_type")}</label>
                <select name="targetType" className="rounded border border-sam-border px-2 py-1.5" defaultValue="post">
                  <option value="post">{t("admin_points_target_post")}</option>
                  <option value="comment">{t("admin_points_policy_th_comment")}</option>
                </select>
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_ph_user_id")}</label>
                <input name="userId" type="text" className="w-24 rounded border border-sam-border px-2 py-1.5" defaultValue="me" />
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">{t("admin_points_exec_label_nickname")}</label>
                <input
                  name="userNickname"
                  type="text"
                  className="w-24 rounded border border-sam-border px-2 py-1.5"
                  defaultValue={t("admin_points_test_nickname")}
                />
              </div>
              <div>
                <label className="mb-0.5 block sam-text-helper text-sam-muted">
                  {t("admin_points_th_user")} {t("admin_points_th_type")}
                </label>
                <select name="userType" className="rounded border border-sam-border px-2 py-1.5" defaultValue="free">
                  <option value="free">{pointUserTypeLabel(t, "free")}</option>
                  <option value="premium">{pointUserTypeLabel(t, "premium")}</option>
                </select>
              </div>
              <AdminActionButton type="submit" variant="primary" disabled={grantBusy || !action.allowed}>
                {t("admin_point_executions_grant_points")}
              </AdminActionButton>
            </form>
            <p className="mt-2 sam-text-helper text-sam-muted">
              {t("admin_point_executions_not_dry_run_real_points_credited")}
            </p>
          </AdminCard>
          <AdminCard titleKey="admin_points_exec_card_history">
            <div className="mb-3">
              <AdminPointExecutionFilterBar lq={lq} pending={loading} />
            </div>
            <MemberOpsListBody
              ko={ko}
              loading={loading}
              loaded={loaded}
              error={error}
              onRetry={lq.refresh}
              rowCount={executions.length}
              total={total}
              page={lq.query.page}
              size={lq.query.size}
              onPageChange={lq.setPage}
              onSizeChange={lq.setSize}
              isFiltered={lq.isFiltered}
              onReset={lq.reset}
              emptyMessage={t("admin_points_exec_history_empty")}
            >
              <AdminPointExecutionTable executions={executions} />
            </MemberOpsListBody>
          </AdminCard>
        </>
      )}

      {activeTab === "reclaim" && (
        <AdminCard titleKey="admin_points_exec_card_reclaim">
          {reclaimResult ? (
            <div className="mb-3">
              <AdminResultBanner ko={ko} result={reclaimResult} onClose={() => setReclaimResult(null)} />
            </div>
          ) : null}
          {error ? (
            <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={lq.refresh} />
          ) : null}
          {!loaded ? (
            error ? null : <AdminLoadingState ko={ko} />
          ) : reclaimPolicies.length === 0 ? (
            <AdminEmptyState ko={ko} message={t("admin_points_exec_reclaim_empty")} />
          ) : (
            <PointReclaimPolicyTable
              policies={reclaimPolicies}
              toggleDisabled={reclaimBusy || !moneyAction.allowed}
              onToggleActive={(p) => void toggleReclaim(p)}
            />
          )}
        </AdminCard>
      )}

      {activeTab === "logs" && (
        <AdminCard titleKey="admin_points_exec_card_logs">
          <MemberOpsListBody
            ko={ko}
            loading={logs.loading}
            loaded={logs.loaded}
            error={logs.error}
            onRetry={logs.reload}
            rowCount={logs.rows.length}
            total={logs.total}
            page={logPage}
            size={logSize}
            onPageChange={setLogPage}
            onSizeChange={(n) => {
              setLogSize(n);
              setLogPage(1);
            }}
            emptyMessage={t("admin_points_exec_logs_empty")}
          >
            <PointRewardLogList logs={logs.rows} />
          </MemberOpsListBody>
        </AdminCard>
      )}
    </div>
  );
}

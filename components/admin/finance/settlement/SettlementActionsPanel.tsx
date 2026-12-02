"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { financeAuditActionLabel, financeAuditTargetLabel } from "@/lib/admin/finance-audit-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  SETTLEMENT_ACTION_PAGE_SIZE,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  num,
  settlementActionAmount,
  settlementActionPermission,
  settlementActionSide,
  settlementActionUnit,
  settlementQuery,
  type SettlementActionGroup,
  type SettlementActionPage,
} from "@/lib/finance/settlement/settlement-contract";
import {
  SettlementPermissionCell,
  SettlementPager,
  SettlementTableBox,
  SideBadge,
  TD,
  TD_LEFT,
  TH,
  negClass,
  rowGoProps,
  useSettlementFetch,
} from "@/components/admin/finance/settlement/SettlementShared";

const OWN_ACTION_KEYS: Record<string, MessageKey> = {
  admin_point_credit: "admin_fin_settle_act_admin_point_credit",
  admin_point_debit: "admin_fin_settle_act_admin_point_debit",
  admin_point_adjust: "admin_fin_settle_act_admin_point_adjust",
  admin_point_reconcile: "admin_fin_settle_act_admin_point_reconcile",
  "coin_withdrawal.approve": "admin_fin_settle_act_coin_withdrawal_approve",
  "gift_certificate.store_payout": "admin_fin_settle_act_gift_store_payout",
  "gift_promo_obligation.settle": "admin_fin_settle_act_gift_promo_settle",
  "store_commission.refund_approve": "admin_fin_settle_act_commission_refund_approve",
  "store_commission.refund_reject": "admin_fin_settle_act_commission_refund_reject",
  "store_order.admin_complete_refund": "admin_fin_settle_act_order_admin_refund",
};

const ACTOR_KEYS: Record<string, MessageKey> = {
  admin: "admin_fin_settle_actor_admin",
  system: "admin_fin_settle_actor_system",
  user: "admin_fin_settle_actor_user",
};

function useActionLabel() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  return (action: string, targetType: string): string => {
    const shared = financeAuditActionLabel(action, targetType, ko);
    if (shared) return shared;
    if (targetType === "point_charge_request" && action === "reject") return t("admin_fin_settle_act_point_charge_reject");
    const own = OWN_ACTION_KEYS[action];
    return own ? t(own) : t("admin_fin_settle_act_other");
  };
}

function ActionListDrawer({ group, onClose }: { group: SettlementActionGroup | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const label = useActionLabel();
  const [offset, setOffset] = useState(0);
  const [prevGroup, setPrevGroup] = useState<SettlementActionGroup | null>(group);
  if (prevGroup !== group) {
    setPrevGroup(group);
    setOffset(0);
  }
  const { data, error, status, loading, reload } = useSettlementFetch<SettlementActionPage>(
    group
      ? settlementQuery({
          view: "actions",
          action: group.action,
          target_type: group.target_type,
          limit: SETTLEMENT_ACTION_PAGE_SIZE,
          offset,
        })
      : null
  );
  const amountUnit = group ? settlementActionUnit(group.action, group.target_type) : "PHP";

  return (
    <AdminDetailDrawer
      open={group != null}
      onClose={onClose}
      ko={ko}
      title={group ? t("admin_fin_settle_action_list_title", { action: label(group.action, group.target_type), n: formatSettlementInt(group.count) }) : ""}
    >
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <SettlementTableBox
          footer={
            <SettlementPager total={num(data.total)} offset={offset} pageSize={SETTLEMENT_ACTION_PAGE_SIZE} onOffset={setOffset} disabled={loading} />
          }
        >
          <thead>
            <tr className="bg-sam-app text-sam-fg">
              <th className={TH}>{t("admin_fin_settle_time_col")}</th>
              <th className={`${TH} !text-left`}>{t("admin_fin_settle_actor_col")}</th>
              <th className={`${TH} !text-left`}>{t("admin_fin_settle_target_col")}</th>
              <th className={TH}>{t("admin_fin_settle_amount_unit_col", { unit: amountUnit })}</th>
              <th className={`${TH} !text-left`}>{t("admin_fin_settle_reason_col")}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => {
              const amt = settlementActionAmount(r);
              return (
                <tr key={r.id} className="bg-sam-surface">
                  <td className={TD}>{formatAdminManilaDateTime(r.created_at)}</td>
                  <td className={TD_LEFT}>
                    {r.actor_name || t(ACTOR_KEYS[r.actor_type] ?? "admin_fin_settle_actor_admin")}
                  </td>
                  <td className={TD_LEFT}>
                    {financeAuditTargetLabel(r.target_type, ko) ?? r.target_type} · {formatAdminShortId(r.target_id)}
                  </td>
                  <td className={`${TD} ${amt ? negClass(amt.value) : ""}`}>
                    {!amt
                      ? "—"
                      : amt.decimals
                        ? formatSettlementPhp2(amt.value)
                        : amountUnit === "PHP"
                          ? formatSettlementPhp(amt.value)
                          : formatSettlementInt(amt.value, { signed: amountUnit === "P" })}
                  </td>
                  <td className={`${TD_LEFT} max-w-[320px] truncate`} title={r.reason ?? ""}>
                    {r.reason || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </SettlementTableBox>
      )}
    </AdminDetailDrawer>
  );
}

/** 관리자 조치 — 금액 관련 감사 기록을 조치별로 묶어 건수·최근 시각. 줄 → 건별 목록 */
export function SettlementActionsPanel({ page, error, status, onRetry }: {
  page: SettlementActionPage | null;
  error: string | null;
  status?: number;
  onRetry: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const label = useActionLabel();
  const [open, setOpen] = useState<SettlementActionGroup | null>(null);

  if (error) return <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={onRetry} />;
  if (!page) return <AdminLoadingState ko={ko} />;
  if (page.groups.length === 0) return <AdminEmptyState ko={ko} message={t("admin_fin_settle_actions_empty")} />;

  return (
    <div data-settlement-panel="actions">
      <SettlementTableBox>
        <thead>
          <tr className="bg-sam-app text-sam-fg">
            <th className={TH}>{t("admin_fin_settle_side_col")}</th>
            <th className={`${TH} !text-left`}>{t("admin_fin_settle_action_col")}</th>
            <th className={TH}>{t("admin_fin_settle_count_col")}</th>
            <th className={`${TH} !text-left`}>{t("admin_fin_settle_last_col")}</th>
            <th className={`${TH} !text-left`}>{t("admin_fin_settle_action_permission_col")}</th>
          </tr>
        </thead>
        <tbody>
          {page.groups.map((g) => {
            const side = settlementActionSide(g.action, g.target_type);
            return (
              <tr key={`${g.action}|${g.target_type}`} {...rowGoProps(() => setOpen(g))} data-settlement-action={g.action}>
                <td className={TD}>
                  <SideBadge side={side}>{t(side === "member" ? "admin_fin_settle_member" : "admin_fin_settle_store")}</SideBadge>
                </td>
                <td className={TD_LEFT}>{label(g.action, g.target_type)} ›</td>
                <td className={TD}>{formatSettlementInt(g.count)}</td>
                <td className={TD_LEFT}>{formatAdminManilaDateTime(g.last_at)}</td>
                <td className={TD_LEFT}>
                  <SettlementPermissionCell permission={settlementActionPermission(g.action, g.target_type)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </SettlementTableBox>
      <ActionListDrawer group={open} onClose={() => setOpen(null)} />
    </div>
  );
}

"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminEmptyState } from "@/components/admin/ui/AdminStateViews";
import {
  pointActionTypeLabel,
  pointBoardLabel,
  pointChargeStatusLabel,
  pointExecStatusLabel,
  pointExpireCycleLabel,
  pointExpireExecStatusLabel,
  pointLedgerTypeLabel,
  pointPaymentMethodLabel,
  pointRewardTypeLabel,
  pointUserTypeLabel,
} from "@/components/admin/points/admin-points-notifications-i18n";

import type { PointExpireLog } from "@/lib/types/point-expire";
import type { PointExpireLogActionType } from "@/lib/types/point-expire";
import { formatAdminManilaDate, formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";

interface AdminPointExpireLogListProps {
  logs: PointExpireLog[];
}

const EXPIRE_LOG_ACTION_KEYS: Record<
  PointExpireLogActionType,
  "admin_points_expire_log_preview" | "admin_points_expire_log_expire" | "admin_points_expire_log_rollback"
> = {
  preview: "admin_points_expire_log_preview",
  expire: "admin_points_expire_log_expire",
  rollback: "admin_points_expire_log_rollback",
};

export function AdminPointExpireLogList({ logs }: AdminPointExpireLogListProps) {
  const { t, language } = useI18n();

  if (logs.length === 0) {
    return <AdminEmptyState ko={language !== "en"} message={t("admin_points_expire_logs_empty")} />;
  }

  return (
    <AdminManagementTableViewport>
      <table className="w-full min-w-[560px] border-collapse sam-text-body">
        <thead>
          <tr className="border-b border-sam-border bg-sam-app">
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg"> {t("admin_points_th_type")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg"> {t("admin_points_th_user")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg"> {t("admin_points_expire_th_expired_p")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg"> {t("admin_points_expire_th_expire_date")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg"> {t("admin_points_th_datetime")}
            </th>
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <tr
              key={l.id}
              className="border-b border-sam-border-soft hover:bg-sam-app"
            >
              <td className="px-3 py-2.5 text-sam-fg">
                {t(EXPIRE_LOG_ACTION_KEYS[l.actionType])}
              </td>
              <td className="px-3 py-2.5 text-sam-fg">
                {l.userNickname} ({l.userId})
              </td>
              <td className="px-3 py-2.5 font-medium text-sam-fg">
                -{l.expiredPoint}P
              </td>
              <td className="px-3 py-2.5 sam-text-body-secondary text-sam-muted">
                {formatAdminManilaDate(l.expiresAt)}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 sam-text-body-secondary text-sam-muted">
                {formatAdminManilaDateTime(l.createdAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </AdminManagementTableViewport>
  );
}

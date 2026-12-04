"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MemberBenefitLog } from "@/lib/types/member-benefit";
import {
  MEMBER_TYPE_LABELS,
  MEMBER_BENEFIT_LOG_ACTION_LABELS,
} from "@/lib/member-benefits/member-benefit-utils";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";

interface AdminMemberBenefitLogListProps {
  logs: MemberBenefitLog[];
}

export function AdminMemberBenefitLogList({
  logs,
}: AdminMemberBenefitLogListProps) {
  const { t } = useI18n();
  if (logs.length === 0) {
    return (
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface py-12 text-center sam-text-body text-sam-muted">
        {t("admin_member_benefits_log_empty")}
      </div>
    );
  }

  return (
    <AdminManagementTableViewport>
      <table className="w-full min-w-[560px] border-collapse sam-text-body">
        <thead>
          <tr className="border-b border-sam-border bg-sam-app">
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg">
              {t("admin_member_benefits_col_user")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg">
              {t("admin_member_benefits_col_type")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg">
              {t("admin_member_benefits_col_action")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg">
              {t("admin_member_benefits_col_note")}
            </th>
            <th className="px-3 py-2.5 text-left font-medium text-sam-fg">
              {t("admin_member_benefits_col_time")}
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
                {l.userNickname} ({l.userId})
              </td>
              <td className="px-3 py-2.5 text-sam-fg">
                {MEMBER_TYPE_LABELS[l.memberType]}
              </td>
              <td className="px-3 py-2.5 text-sam-fg">
                {MEMBER_BENEFIT_LOG_ACTION_LABELS[l.actionType]}
              </td>
              <td className="max-w-[200px] truncate px-3 py-2.5 text-sam-muted">
                {l.note}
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

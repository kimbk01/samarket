"use client";


import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdminTransactionReviewLog } from "@/lib/admin-reviews/admin-transaction-review-logs";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { REVIEW_MODERATION_ACTION_KEYS } from "@/components/admin/i18n/admin-review-label-keys";

interface AdminReviewModerationLogListProps {
  /** 운영 기록(audit_logs)에서 읽은 조치 이력 — 재감사 v2 V-3 */
  logs: AdminTransactionReviewLog[];
}

export function AdminReviewModerationLogList({ logs }: AdminReviewModerationLogListProps) {
  const { t } = useI18n();
  if (logs.length === 0) {
    return (
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_review_empty_3")}</p>
    );
  }
  const sorted = [...logs].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return (
    <ul className="space-y-2">
      {sorted.map((log) => (
        <li
          key={log.id}
          className="flex flex-wrap items-center gap-2 border-b border-sam-border-soft pb-2 sam-text-body-secondary"
        >
          <span className="font-medium text-sam-fg">
            {log.action === "hide_by_trade_revert"
              ? t("admin_trade_v2_c_review_log_trade_revert")
              : REVIEW_MODERATION_ACTION_KEYS[log.action]
                ? t(REVIEW_MODERATION_ACTION_KEYS[log.action] as MessageKey)
                : t("admin_trade_label_unknown")}
          </span>
          <span className="text-sam-muted">
            {formatAdminManilaDateTime(log.createdAt)}
          </span>
          <span className="text-sam-muted">· {log.adminNickname}</span>
          {log.note && (
            <span className="w-full text-sam-muted">{t("admin_log_note_prefix")}: {log.note}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

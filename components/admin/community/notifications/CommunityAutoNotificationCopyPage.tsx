"use client";

/**
 * 정보 공유 › 알림 (공통) › 자동 알림 문구 — 보기 전용 (설계 v2 §5-2 · 시안 §4-9 · D5 「볼 화면 없음」).
 * 보내는 코드가 쓰는 문구 키(`community-auto-notification-keys.ts`)를 그대로 읽어 보여 준다. 문구 바꾸기는 저장 칸이 없어 하지 않는다.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { COMMUNITY_AUTO_NOTIFICATION_ROWS } from "@/lib/notifications/community-auto-notification-keys";

const TH = "px-3 py-2 text-left text-[12px] font-semibold text-sam-muted";
const TD = "px-3 py-2 align-top text-[13px] text-sam-fg [overflow-wrap:anywhere]";

export function CommunityAutoNotificationCopyPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-info-share-auto-notify="1">
      <AdminPageHeader titleKey="admin_info_share_auto_notify_title" descriptionKey="admin_info_share_auto_notify_desc" />
      <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg">
        {t("admin_info_share_auto_notify_edit_gap")}
      </p>
      <AdminManagementTableViewport>
        <table className="min-w-full border-collapse">
          <thead>
            <tr className="border-b border-sam-border bg-sam-surface-muted">
              <th className={TH}>{t("admin_info_share_auto_notify_col_to")}</th>
              <th className={TH}>{t("admin_info_share_auto_notify_col_title")}</th>
              <th className={TH}>{t("admin_info_share_auto_notify_col_body")}</th>
            </tr>
          </thead>
          <tbody>
            {COMMUNITY_AUTO_NOTIFICATION_ROWS.map((row) => (
              <tr key={row.id} className="border-b border-sam-border-soft">
                <td className={`${TD} whitespace-nowrap text-sam-muted`}>{t(row.audienceKey)}</td>
                <td className={TD}>{t(row.titleKey)}</td>
                <td className={TD}>{row.bodyKey ? t(row.bodyKey) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </AdminManagementTableViewport>
    </div>
  );
}

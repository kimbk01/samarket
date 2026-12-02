"use client";

import { Suspense } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminNotificationSoundSsotTable } from "@/components/admin/settings/AdminNotificationSoundSsotTable";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/**
 * 알림 › 알림음 (`/admin/notifications/sounds` · 알림 1단계 시안 ⑤).
 * 제목은 메뉴 이름 키 그대로(메뉴 이름이 바뀌면 함께 바뀜). 「업무 알림 소리 (내 계정)」는 머리줄 계정 메뉴로 옮김(감사 2-7).
 * 표는 `?tab=` 을 읽으므로 Suspense 안에서 그린다.
 */
export function AdminNotificationDomainsSettings() {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_menu_settings_notifications" description={t("admin_notif_snd_desc")} />
      <Suspense fallback={null}>
        <AdminNotificationSoundSsotTable />
      </Suspense>
    </div>
  );
}

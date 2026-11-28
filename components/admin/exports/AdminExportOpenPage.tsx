"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";

/**
 * 앱에서 누른 내려받기를 앱 안 브라우저에서 이어 받는 화면 (W2). 열리면 한 번 자동으로 내려받기를 시작하고,
 * 다시 받을 수 있게 버튼을 둔다. 대상은 서버에서 같은 사이트 `/api/admin/…` 로 검사한 값만 온다.
 */
export function AdminExportOpenPage({ target }: { target: string | null }) {
  const { t } = useI18n();
  const started = useRef(false);
  useEffect(() => {
    if (!target || started.current) return;
    started.current = true;
    window.location.assign(target);
  }, [target]);

  if (!target) {
    return (
      <div data-admin-export-open="invalid">
        <AdminPageHeader titleKey="admin_export_open_title" />
        <p className="sam-text-body text-sam-danger">{t("admin_export_open_invalid")}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3" data-admin-export-open="1">
      <AdminPageHeader titleKey="admin_export_open_title" descriptionKey="admin_export_open_desc" />
      <AdminActionButton
        variant="primary"
        onClick={() => window.location.assign(target)}
        data-admin-export-open-retry="1"
      >
        {t("admin_export_open_again")}
      </AdminActionButton>
    </div>
  );
}

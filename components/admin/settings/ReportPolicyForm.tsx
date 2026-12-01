"use client";

import type { AppSettings } from "@/lib/types/admin-settings";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/** 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 「대상당 최대 신고 수」는 읽는 코드 0곳이라 뺐다. */
interface ReportPolicyFormProps {
  values: Pick<AppSettings, "reportEnabled">;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function ReportPolicyForm({ values, onChange }: ReportPolicyFormProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-4">
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_settings_report_intro")}</p>
      <div>
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            id="reportEnabled"
            checked={values.reportEnabled}
            onChange={(e) => onChange("reportEnabled", e.target.checked)}
            className="rounded border-sam-border"
          />
          <label htmlFor="reportEnabled" className="sam-text-body text-sam-fg">
            {t("admin_settings_report_enabled")}
          </label>
        </div>
        <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_settings_scope_report_menu_only")}</p>
      </div>
    </div>
  );
}

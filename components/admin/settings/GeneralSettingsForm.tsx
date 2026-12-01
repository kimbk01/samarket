"use client";

import type { AppSettings } from "@/lib/types/admin-settings";
import {
  DEFAULT_LOCALE_OPTIONS,
  DEFAULT_CURRENCY_OPTIONS,
} from "@/lib/admin-settings/admin-settings-utils";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/**
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 사이트명(앱은 코드 상수 APP_PRODUCT_DISPLAY_NAME 사용)·알람 MP3(읽는 코드 0곳,
 * 실제 소리는 알림 › 알림음 설정)는 뺐다. 통화·숫자 형식은 가격 표시가 읽는다.
 */
interface GeneralSettingsFormProps {
  values: Pick<AppSettings, "defaultCurrency" | "defaultLocale">;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function GeneralSettingsForm({ values, onChange }: GeneralSettingsFormProps) {
  const { t } = useI18n();
  const currencyValue =
    DEFAULT_CURRENCY_OPTIONS.some((o) => o.value === values.defaultCurrency)
      ? values.defaultCurrency
      : DEFAULT_CURRENCY_OPTIONS[0].value;
  const localeValue =
    DEFAULT_LOCALE_OPTIONS.some((o) => o.value === values.defaultLocale)
      ? values.defaultLocale
      : DEFAULT_LOCALE_OPTIONS[0].value;

  return (
    <div className="space-y-4">
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_settings_general_intro")}</p>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {t("admin_settings_label_default_currency")}
        </label>
        <select
          value={currencyValue}
          onChange={(e) => onChange("defaultCurrency", e.target.value)}
          className="mt-1 w-full max-w-xs rounded border border-sam-border px-3 py-2 sam-text-body text-sam-fg"
        >
          {DEFAULT_CURRENCY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block sam-text-body-secondary font-medium text-sam-fg">
          {t("admin_settings_label_default_locale")}
        </label>
        <select
          value={localeValue}
          onChange={(e) => onChange("defaultLocale", e.target.value)}
          className="mt-1 w-full max-w-xs rounded border border-sam-border px-3 py-2 sam-text-body text-sam-fg"
        >
          {DEFAULT_LOCALE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

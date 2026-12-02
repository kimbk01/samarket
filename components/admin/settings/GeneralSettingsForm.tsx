"use client";

import type { AppSettings } from "@/lib/types/admin-settings";
import {
  DEFAULT_LOCALE_OPTIONS,
  DEFAULT_CURRENCY_OPTIONS,
  adminLocaleExampleLabel,
} from "@/lib/admin-settings/admin-settings-utils";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/**
 * 시스템 › 설정관리 「표시 형식·공통 정책」 (감사 v3 6-3 · 시안 v3 12절).
 * - 표시 형식: 가격 표시 통화 · 숫자 표시 형식(선택지 = 예시 가격)
 * - 공통 정책: 최대 메시지 길이(거래 채팅·그룹 채팅, 메신저 제외) · 신고 기능 사용(화면 메뉴만)
 * 사이트명·알람 MP3 는 감사 v2 에서 뺐다(앱이 읽지 않음).
 */
interface GeneralSettingsFormProps {
  values: Pick<AppSettings, "defaultCurrency" | "defaultLocale" | "maxMessageLength" | "reportEnabled">;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

const INPUT = "mt-1 w-full max-w-xs rounded-ui-rect border border-sam-border px-3 py-2 sam-text-body text-sam-fg";

export function GeneralSettingsForm({ values, onChange }: GeneralSettingsFormProps) {
  const { t } = useI18n();
  const currencyValue = DEFAULT_CURRENCY_OPTIONS.some((o) => o.value === values.defaultCurrency)
    ? values.defaultCurrency
    : DEFAULT_CURRENCY_OPTIONS[0]!.value;
  const localeValue = DEFAULT_LOCALE_OPTIONS.some((o) => o.value === values.defaultLocale)
    ? values.defaultLocale
    : DEFAULT_LOCALE_OPTIONS[0]!.value;

  return (
    <div className="space-y-6">
      <section className="space-y-4" data-admin-settings-section="display">
        <h3 className="sam-text-body font-semibold text-sam-fg">{t("admin_settings_section_display")}</h3>
        <p className="sam-text-body-secondary text-sam-muted">{t("admin_settings_general_intro")}</p>
        <div>
          <label htmlFor="defaultCurrency" className="block sam-text-body-secondary font-medium text-sam-fg">
            {t("admin_settings_label_default_currency")}
          </label>
          <select
            id="defaultCurrency"
            value={currencyValue}
            onChange={(e) => onChange("defaultCurrency", e.target.value)}
            className={INPUT}
          >
            {DEFAULT_CURRENCY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="defaultLocale" className="block sam-text-body-secondary font-medium text-sam-fg">
            {t("admin_settings_label_default_locale")}
          </label>
          <select
            id="defaultLocale"
            value={localeValue}
            onChange={(e) => onChange("defaultLocale", e.target.value)}
            className={INPUT}
          >
            {DEFAULT_LOCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {adminLocaleExampleLabel(opt.value, currencyValue)}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="space-y-4 border-t border-sam-border-soft pt-4" data-admin-settings-section="common">
        <h3 className="sam-text-body font-semibold text-sam-fg">{t("admin_settings_section_common")}</h3>
        <div>
          <label htmlFor="maxMessageLength" className="block sam-text-body-secondary font-medium text-sam-fg">
            {t("admin_settings_chat_max_length")}
          </label>
          <input
            id="maxMessageLength"
            type="number"
            min={1}
            value={values.maxMessageLength}
            onChange={(e) => onChange("maxMessageLength", Number(e.target.value) || 0)}
            className={INPUT}
          />
          <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_settings_scope_trade_chat_only")}</p>
        </div>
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
      </section>
    </div>
  );
}

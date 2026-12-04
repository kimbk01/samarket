"use client";

/**
 * 설정 변경 이력 — 서버 페이지 (`GET /api/admin/app-settings?part=change-logs`, R7).
 * 쪽·크기(20/50/100)는 주소에 보존, 「총 N건」 표시. 자체 이전/다음(30건 고정) 대체.
 */

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import type { SettingChangeLog } from "@/lib/types/admin-settings";
import type { AppSettings } from "@/lib/types/admin-settings";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_CURRENCY_OPTIONS,
  DEFAULT_LOCALE_OPTIONS,
  adminLocaleExampleLabel,
} from "@/lib/admin-settings/admin-settings-utils";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { AdminServerListFrame } from "@/components/admin/sync-list/AdminServerListFrame";
import { useAdminServerPage } from "@/components/admin/sync-list/useAdminServerPage";

const KEY_LABEL_KEYS: Partial<Record<keyof AppSettings, MessageKey>> = {
  siteName: "admin_settings_key_site_name",
  defaultCurrency: "admin_settings_key_default_currency",
  defaultLocale: "admin_settings_key_default_locale",
  alarmSoundDataUrl: "admin_settings_key_alarm_sound",
  productAutoExpireDays: "admin_settings_key_product_auto_expire",
  maxProductImages: "admin_settings_key_max_product_images",
  allowPriceOffer: "admin_settings_key_allow_price_offer",
  allowProductBoost: "admin_settings_key_allow_product_boost",
  boostCooldownHours: "admin_settings_key_boost_cooldown",
  chatEnabled: "admin_settings_key_chat_enabled",
  allowChatAfterSold: "admin_settings_key_allow_chat_after_sold",
  maxMessageLength: "admin_settings_key_max_message_length",
  reportEnabled: "admin_settings_key_report_enabled",
  maxReportsPerTarget: "admin_settings_key_max_reports_per_target",
  regionMultiSelectEnabled: "admin_settings_key_region_multi",
  maxSavedRegions: "admin_settings_key_max_saved_regions",
  homeRadiusKm: "admin_settings_key_home_radius_km",
  tradeRadiusOptionsKm: "admin_settings_key_trade_radius_options",
  tradeDefaultRadiusKm: "admin_settings_key_trade_default_radius",
};

interface SettingChangeLogListProps {
  /** 저장·초기화 후 다시 불러오기 신호 */
  refreshKey?: number;
}

export function SettingChangeLogList({ refreshKey = 0 }: SettingChangeLogListProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lq = useAdminListQuery();
  const page = useAdminServerPage<SettingChangeLog>(
    `/api/admin/app-settings?part=change-logs&${lq.apiQueryString}`,
    `${lq.refreshKey}#${refreshKey}`
  );
  const offset = (lq.query.page - 1) * lq.query.size;

  const getKeyLabel = (key: string): string => {
    const labelKey = KEY_LABEL_KEYS[key as keyof AppSettings];
    return labelKey ? t(labelKey) : key;
  };
  /** 값도 운영자 말로 (감사 v3 6-3 — true/false·PHP·en-PH 원문 대신 켜짐/꺼짐·통화 이름·예시 가격) */
  const formatValue = (key: string, raw: string): string => {
    const v = String(raw ?? "");
    if (v === "true") return t("admin_system_on");
    if (v === "false") return t("admin_system_off");
    if (key === "defaultCurrency") {
      const opt = DEFAULT_CURRENCY_OPTIONS.find((o) => o.value === v.toUpperCase());
      return opt ? t(opt.labelKey) : v;
    }
    if (key === "defaultLocale" && DEFAULT_LOCALE_OPTIONS.some((o) => o.value === v)) {
      return adminLocaleExampleLabel(v, DEFAULT_APP_SETTINGS.defaultCurrency);
    }
    if (key === "tradeDefaultRadiusKm") return v === "" || v === "null" ? t("admin_settings_region_trade_radius_all") : `${v}km`;
    if (key === "tradeRadiusOptionsKm") return v ? `${v.split(",").join(", ")} km` : v;
    return v;
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-sam-border-soft pb-3">
        <h3 className="sam-text-body font-semibold text-sam-fg">{t("admin_settings_changelog_heading")}</h3>
      </div>
      <AdminServerListFrame
        ko={ko}
        state={page}
        page={lq.query.page}
        size={lq.query.size}
        onPageChange={lq.setPage}
        onSizeChange={lq.setSize}
        onRetry={lq.refresh}
        emptyMessage={t("admin_settings_changelog_empty")}
      >
        {(logs) => (
      <AdminManagementTableViewport>
        <table className="w-full min-w-[640px] text-left sam-text-body-secondary">
          <thead>
            <tr className="border-b border-sam-border bg-sam-app">
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_no")}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_item")}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_old")}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_new")}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_admin")}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium text-sam-fg">
                {t("admin_settings_changelog_th_date")}
              </th>
            </tr>
          </thead>
          <tbody>
            {logs.map((log, i) => (
              <tr
                key={log.id}
                className="border-b border-sam-border-soft last:border-0 hover:bg-sam-app/50"
              >
                <td className="px-3 py-2.5 text-sam-muted">{offset + i + 1}</td>
                <td className="px-3 py-2.5 font-medium text-sam-fg">{getKeyLabel(log.key)}</td>
                <td className="max-w-[140px] truncate px-3 py-2.5 text-sam-muted" title={formatValue(log.key, log.oldValue)}>
                  {formatValue(log.key, log.oldValue)}
                </td>
                <td className="max-w-[140px] truncate px-3 py-2.5 text-sam-fg" title={formatValue(log.key, log.newValue)}>
                  {formatValue(log.key, log.newValue)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-sam-muted">{log.adminNickname}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-sam-muted">
                  {formatAdminManilaDateTime(log.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </AdminManagementTableViewport>
        )}
      </AdminServerListFrame>
    </div>
  );
}

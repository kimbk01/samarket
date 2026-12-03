"use client";

import { AdminSyncLoadGate } from "@/components/admin/AdminSyncLoadGate";
import { SYSTEM_DISPLAY_SETTINGS_KEYS } from "@/lib/admin-settings/admin-settings-utils";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { GeneralSettingsForm } from "./GeneralSettingsForm";
import { SettingChangeLogList } from "./SettingChangeLogList";
import { useAppSettingsSectionEditor } from "./useAppSettingsSectionEditor";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";

/**
 * 시스템 › 설정관리 = 「표시 형식·공통 정책」 1장 · 저장 버튼 1개 (감사 v3 6-3 · Owner 2026-12-02 「권장안대로 진행」).
 * 옮긴 칸: 구매 확정·평가·상품 등록·거래 채팅·거래 반경 → 마켓 › 거래 정책(/admin/trade/settings) ·
 * CREW REP 정책 → 회원·권한 › CREW REP 정책(/admin/users/crew-rep-policy).
 */
export function AdminSettingsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const ed = useAppSettingsSectionEditor(SYSTEM_DISPLAY_SETTINGS_KEYS);
  /** 어드민 감사 2단계 PM9 (2026-12-03) — 저장 = settings 권한(API app-settings PUT 과 같은 판정). 없으면 버튼을 끄고 이유를 보인다 */
  const action = useAdminRouteAction("/admin/settings");

  if (ed.loadState.status !== "ready") {
    return (
      <div className="space-y-4">
        <AdminPageHeader titleKey="admin_menu_settings_general" />
        <AdminSyncLoadGate state={ed.loadState} onRetry={ed.reload} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_menu_settings_general" />

      <AdminCard titleKey="admin_settings_display_common_title">
        {ed.source === "default" ? (
          <p className="mb-3 inline-block rounded-ui-rect bg-sam-warning-soft px-2 py-0.5 text-[12px] font-semibold text-sam-fg" data-admin-settings-default-badge="1">
            {t("admin_settings_default_unsaved_badge")}
          </p>
        ) : null}
        <GeneralSettingsForm values={ed.display} onChange={ed.handleChange} />

        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-sam-border-soft pt-4">
          {ed.isDirty && <span className="sam-text-body-secondary text-sam-warning">{t("admin_settings_unsaved")}</span>}
          <AdminActionButton variant="secondary" onClick={() => void ed.reset()} disabled={ed.saving || !action.allowed}>
            {adminCta("reset", ko)}
          </AdminActionButton>
          <AdminActionButton variant="primary" onClick={() => void ed.save()} disabled={!ed.isDirty || ed.saving || !action.allowed}>
            {adminCta("save", ko)}
          </AdminActionButton>
          {!action.allowed && action.reason ? (
            <span className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
              {action.reason}
            </span>
          ) : null}
        </div>
        {ed.result ? (
          <div className="mt-3">
            <AdminResultBanner ko={ko} result={ed.result} onClose={() => ed.setResult(null)} />
          </div>
        ) : null}
      </AdminCard>

      <AdminCard titleKey="admin_settings_changelog_title">
        <SettingChangeLogList refreshKey={ed.logRefreshKey} />
      </AdminCard>
    </div>
  );
}

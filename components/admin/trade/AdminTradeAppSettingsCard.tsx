"use client";

import { AdminCard } from "@/components/admin/AdminCard";
import { AdminSyncLoadGate } from "@/components/admin/AdminSyncLoadGate";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ProductPolicyForm } from "@/components/admin/settings/ProductPolicyForm";
import { ChatPolicyForm } from "@/components/admin/settings/ChatPolicyForm";
import { RegionPolicyForm } from "@/components/admin/settings/RegionPolicyForm";
import { useAppSettingsSectionEditor } from "@/components/admin/settings/useAppSettingsSectionEditor";
import { TRADE_APP_SETTINGS_KEYS } from "@/lib/admin-settings/admin-settings-utils";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";

/**
 * 마켓 › 거래 정책 「상품 등록」「거래 채팅」「거래 반경」 (감사 v3 6-3 · 시안 v3 12절 — 시스템 설정관리에서 옮김).
 * 저장 = 운영 설정 번들 API 그대로(`/api/admin/app-settings`) · 값 이전 0 · DB 변경 0.
 * 번들 행이 없으면 「기본값(저장 안 됨)」 배지 (기본값이 앱에 그대로 쓰이는 중).
 * 화면의 주 동작은 거래 상세 설정 「저장」 — 이 카드 저장은 보조 (화면당 primary 1개).
 */
export function AdminTradeAppSettingsCard() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const ed = useAppSettingsSectionEditor(TRADE_APP_SETTINGS_KEYS);

  if (ed.loadState.status !== "ready") {
    return (
      <AdminCard titleKey="admin_trade_settings_app_card_title">
        <AdminSyncLoadGate state={ed.loadState} onRetry={ed.reload} />
      </AdminCard>
    );
  }

  const section = (titleKey: Parameters<typeof t>[0], body: React.ReactNode, id: string, first = false) => (
    <section className={first ? "space-y-3" : "space-y-3 border-t border-sam-border-soft pt-4"} data-admin-trade-settings-section={id}>
      <h3 className="sam-text-body font-semibold text-sam-fg">{t(titleKey)}</h3>
      {body}
    </section>
  );

  return (
    <AdminCard titleKey="admin_trade_settings_app_card_title">
      {ed.source === "default" ? (
        <p
          className="mb-3 inline-block rounded-ui-rect bg-sam-warning-soft px-2 py-0.5 text-[12px] font-semibold text-sam-fg"
          data-admin-settings-default-badge="1"
        >
          {t("admin_settings_default_unsaved_badge")}
        </p>
      ) : null}
      <div className="space-y-4">
        {section(
          "admin_trade_settings_section_product",
          <ProductPolicyForm values={ed.display} onChange={ed.handleChange} />,
          "product",
          true
        )}
        {section("admin_trade_settings_section_chat", <ChatPolicyForm values={ed.display} onChange={ed.handleChange} />, "chat")}
        {section("admin_trade_settings_section_radius", <RegionPolicyForm values={ed.display} onChange={ed.handleChange} />, "radius")}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-sam-border-soft pt-4">
        {ed.isDirty && <span className="sam-text-body-secondary text-sam-warning">{t("admin_settings_unsaved")}</span>}
        <AdminActionButton variant="secondary" onClick={() => void ed.reset()} disabled={ed.saving}>
          {adminCta("reset", ko)}
        </AdminActionButton>
        <AdminActionButton variant="secondary" onClick={() => void ed.save()} disabled={!ed.isDirty || ed.saving}>
          {adminCta("save", ko)}
        </AdminActionButton>
      </div>
      {ed.result ? (
        <div className="mt-3">
          <AdminResultBanner ko={ko} result={ed.result} onClose={() => ed.setResult(null)} />
        </div>
      ) : null}
    </AdminCard>
  );
}

"use client";

import { AdminCard } from "@/components/admin/AdminCard";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ProductPolicyForm } from "@/components/admin/settings/ProductPolicyForm";
import { ChatPolicyForm } from "@/components/admin/settings/ChatPolicyForm";
import { RegionPolicyForm } from "@/components/admin/settings/RegionPolicyForm";
import type { AppSettings } from "@/lib/types/admin-settings";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";

/**
 * 마켓 › 거래 설정 「상품 등록」「거래 채팅」「거래 반경」 (감사 v3 6-3 — 시스템 설정관리에서 옮김).
 * 재감사 v2 G-2: 저장 버튼을 두지 않는다 — 화면 하단 「저장」 하나가 운영 설정 번들 API(`/api/admin/app-settings`)로 저장한다.
 * 「초기화」(기본값 복원 · 사유 + 재입력 확인)는 저장과 다른 동작이라 그대로 둔다.
 * 번들 행이 없으면 「기본값(저장 안 됨)」 배지 (기본값이 앱에 그대로 쓰이는 중).
 */
export function AdminTradeAppSettingsCard({
  values,
  onChange,
  source,
  busy,
  onReset,
}: {
  values: AppSettings;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  source: "db" | "default" | null;
  busy: boolean;
  onReset: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";

  const section = (titleKey: Parameters<typeof t>[0], body: React.ReactNode, id: string, first = false) => (
    <section className={first ? "space-y-3" : "space-y-3 border-t border-sam-border-soft pt-4"} data-admin-trade-settings-section={id}>
      <h3 className="sam-text-body font-semibold text-sam-fg">{t(titleKey)}</h3>
      {body}
    </section>
  );

  return (
    <AdminCard titleKey="admin_trade_settings_app_card_title">
      {source === "default" ? (
        <p
          className="mb-3 inline-block rounded-ui-rect bg-sam-warning-soft px-2 py-0.5 text-[12px] font-semibold text-sam-fg"
          data-admin-settings-default-badge="1"
        >
          {t("admin_settings_default_unsaved_badge")}
        </p>
      ) : null}
      <div className="space-y-4">
        {section("admin_trade_settings_section_product", <ProductPolicyForm values={values} onChange={onChange} />, "product", true)}
        {section("admin_trade_settings_section_chat", <ChatPolicyForm values={values} onChange={onChange} />, "chat")}
        {section("admin_trade_settings_section_radius", <RegionPolicyForm values={values} onChange={onChange} />, "radius")}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-sam-border-soft pt-4">
        <AdminActionButton variant="secondary" onClick={onReset} disabled={busy}>
          {adminCta("reset", ko)}
        </AdminActionButton>
      </div>
    </AdminCard>
  );
}

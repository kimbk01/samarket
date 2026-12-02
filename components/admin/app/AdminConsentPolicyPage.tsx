"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import type { MessageKey } from "@/lib/i18n/messages";

/** 동의 정책 표 — 모든 칸은 카탈로그 키 (플랫폼 감사 v3 §3-11 · 예전 required/Y/view/notice@feature 원문 제거). */
const ROWS: ReadonlyArray<{
  id: string;
  item: MessageKey;
  role: MessageKey;
  signup: MessageKey;
  my: MessageKey;
  reconsent: MessageKey;
}> = [
  {
    id: "terms",
    item: "admin_consent_v3_item_terms",
    role: "admin_consent_v3_role_required",
    signup: "admin_consent_v3_signup_yes",
    my: "admin_consent_v3_my_view",
    reconsent: "admin_consent_v3_reconsent_new_version",
  },
  {
    id: "privacy",
    item: "admin_consent_v3_item_privacy",
    role: "admin_consent_v3_role_required",
    signup: "admin_consent_v3_signup_yes",
    my: "admin_consent_v3_my_view",
    reconsent: "admin_consent_v3_reconsent_new_version",
  },
  {
    id: "age",
    item: "admin_consent_v3_item_age",
    role: "admin_consent_v3_role_required",
    signup: "admin_consent_v3_signup_yes",
    my: "admin_consent_v3_my_history",
    reconsent: "admin_consent_v3_reconsent_age",
  },
  {
    id: "marketing",
    item: "admin_consent_v3_item_marketing",
    role: "admin_consent_v3_role_optional",
    signup: "admin_consent_v3_signup_marketing",
    my: "admin_consent_v3_my_notification_settings",
    reconsent: "admin_consent_v3_reconsent_keep",
  },
  {
    id: "feature",
    item: "admin_consent_v3_item_feature",
    role: "admin_consent_v3_role_feature_notice",
    signup: "admin_consent_v3_signup_no",
    my: "admin_consent_v3_my_os_feature",
    reconsent: "admin_consent_v3_reconsent_no",
  },
  {
    id: "store_partner_terms",
    item: "admin_consent_v3_item_store_partner",
    role: "admin_consent_v3_role_required_store",
    signup: "admin_consent_v3_signup_store",
    my: "admin_consent_v3_my_store_agreement",
    reconsent: "admin_consent_v3_reconsent_store",
  },
];

/** 동의 정책 (조회 전용) — 항목별 필수·선택, 가입 때 묻는지, 내정보에서 어디서 보는지, 다시 묻는 조건. */
export function AdminConsentPolicyPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="sam-text-page-title font-semibold text-sam-fg">{t("admin_legal_consent_policy")}</h1>
        <AdminActionLink href="/admin/app/legal" variant="ghost" size="sm">
          {t("admin_app_legal_list")}
        </AdminActionLink>
      </div>
      <p className="rounded-ui-rect bg-sam-surface p-3 sam-text-body text-sam-muted">
        {t("admin_app_do_not_flip_required_optional_via")}
      </p>
      <div className="overflow-x-auto rounded-ui-rect border border-sam-border">
        <table className="min-w-full text-left text-[13px]">
          <thead className="bg-sam-surface-muted text-[12px] text-sam-muted">
            <tr>
              <th className="px-3 py-2">{t("admin_app_item")}</th>
              <th className="px-3 py-2">{t("admin_app_role")}</th>
              <th className="px-3 py-2">{t("admin_app_signup")}</th>
              <th className="px-3 py-2">{t("admin_app_my_info")}</th>
              <th className="px-3 py-2">{t("admin_app_reconsent")}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.id} className="border-t border-sam-border">
                <td className="px-3 py-2 font-medium">{t(r.item)}</td>
                <td className="px-3 py-2">{t(r.role)}</td>
                <td className="px-3 py-2">{t(r.signup)}</td>
                <td className="px-3 py-2">{t(r.my)}</td>
                <td className="px-3 py-2">{t(r.reconsent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

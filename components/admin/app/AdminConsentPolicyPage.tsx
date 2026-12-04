"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";
import {
  resolveCurrentConsentRequirements,
  type CurrentConsentRequirement,
} from "@/lib/legal/consent-policy-current";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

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
    reconsent: "admin_consent_v5c_reconsent_by_choice",
  },
  {
    id: "privacy",
    item: "admin_consent_v3_item_privacy",
    role: "admin_consent_v3_role_required",
    signup: "admin_consent_v3_signup_yes",
    my: "admin_consent_v3_my_view",
    reconsent: "admin_consent_v5c_reconsent_by_choice",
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
/**
 * 어드민 감사 5단계 PR6 — 이용약관·개인정보 줄의 「재동의」 칸은 고정 문구가 아니라 실제 선택값:
 * 지금 판과 게시 때 고른 개정 유형(재동의 필요 / 공지만). 마무리 R3 — 판은 언어 무관 버전 번호 기준이고,
 * 다시 동의 기준 판(가장 최근 「재동의」)을 함께 보인다. 판정 SSOT(DB `required_consent_versions`)와 같은 규칙.
 */
type CurrentState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ok"; terms: CurrentConsentRequirement | null; privacy: CurrentConsentRequirement | null };

function currentLine(
  cur: CurrentConsentRequirement | null,
  t: (key: MessageKey, vars?: Record<string, string>) => string
): string {
  if (!cur) return t("admin_consent_v5c_current_none");
  const baseline = cur.reconsentVersion
    ? t("admin_consent_r3_reconsent_baseline", { version: cur.reconsentVersion })
    : t("admin_consent_r3_reconsent_baseline_none");
  if (cur.consentRequirement === "reconsent") return t("admin_consent_v5c_current_reconsent", { version: cur.version });
  if (cur.consentRequirement === "notice") return `${t("admin_consent_v5c_current_notice", { version: cur.version })} · ${baseline}`;
  return `${t("admin_consent_v5c_current_unknown_type", { version: cur.version })} · ${baseline}`;
}

export function AdminConsentPolicyPage() {
  const { t } = useI18n();
  const [current, setCurrent] = useState<CurrentState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // 기존 Legal CMS 목록 API 재사용 (새 조회 경로 없음)
        const res = await fetch("/api/admin/app-legal-documents", { credentials: "include", cache: "no-store" });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; documents?: AppLegalDocumentRow[] };
        if (cancelled) return;
        if (!res.ok || !j.ok || !Array.isArray(j.documents)) {
          setCurrent({ status: "failed" });
          return;
        }
        setCurrent({ status: "ok", ...resolveCurrentConsentRequirements(j.documents) });
      } catch {
        if (!cancelled) setCurrent({ status: "failed" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const currentFor = (id: string): string | null => {
    if (id !== "terms" && id !== "privacy") return null;
    if (current.status === "loading") return t("common_loading");
    if (current.status === "failed") return t("admin_consent_v5c_current_load_failed");
    return currentLine(id === "terms" ? current.terms : current.privacy, t);
  };
  return (
    <div className="space-y-4">
      <AdminPageHeader
        titleKey="admin_legal_consent_policy"
        actions={{
          secondary: [
            <AdminActionLink key="list" href="/admin/app/legal" variant="ghost" size="sm">
              {t("admin_app_legal_list")}
            </AdminActionLink>,
          ],
        }}
      />
      <p className="rounded-ui-rect bg-sam-surface p-3 sam-text-body text-sam-muted">
        {t("admin_app_do_not_flip_required_optional_via")}
      </p>
      <p className="sam-text-body text-sam-muted" data-consent-basis="version">
        {t("admin_consent_r3_basis_note")}
      </p>
      <AdminManagementTableViewport>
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
                <td className="px-3 py-2">
                  {t(r.reconsent)}
                  {currentFor(r.id) ? (
                    <span className="mt-1 block text-[12px] text-sam-muted" data-consent-current={r.id}>
                      {currentFor(r.id)}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </AdminManagementTableViewport>
    </div>
  );
}

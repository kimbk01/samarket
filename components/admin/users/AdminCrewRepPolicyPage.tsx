"use client";

import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { CrewRepPolicyPanel } from "./CrewRepPolicyPanel";

/**
 * 회원·권한 › 「CREW REP 정책」 (감사 v3 결정 3 · Owner 2026-12-02 — 옛 시스템 › 설정관리 탭에서 옮김).
 * 저장할 설정 없음: 숫자는 정책 단일 정의(lib/trust/crew-rep-policy.ts)에서 바로 읽는다.
 * 회원별 점수·이력·조정은 회원 상세 CREW REP 영역(AdminUserTrustSection).
 */
export function AdminCrewRepPolicyPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-admin>
      <AdminPageHeader titleKey="admin_menu_users_crew_rep_policy" />
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_crew_rep_intro")}</p>
      <CrewRepPolicyPanel />
    </div>
  );
}

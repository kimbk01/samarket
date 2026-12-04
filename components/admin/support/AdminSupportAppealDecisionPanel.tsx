"use client";

/**
 * 고객센터 상세 — 이의제기 「받아들임 / 거절」 (어드민 감사 마무리 R2 · G7 · 설계 `docs/audit/admin-full-audit-2026-12-03.md` §15-1).
 * 참조 종류가 거래 제한·계정 조치·모임 제재인 문의에만 보인다. 판정이 있으면 결과만, 없으면 버튼 2개.
 * L3 확인(사유 + 문의 번호 재입력) → `POST /api/admin/support/cases/:id/appeal-decision` → 토스트 → 상세·목록 다시 읽기.
 */

import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  isSupportAppealReferenceType,
  supportAppealDecisionLabelKey,
  supportAppealErrorMessageKey,
  supportAppealResultMessageKey,
  type SupportAppealDecision,
  type SupportAppealDecisionResponse,
  type SupportAppealDecisionRow,
} from "@/lib/support/support-appeal-decision";

type Props = {
  caseId: string;
  publicCaseNo: string;
  referenceType: string | null | undefined;
  decision: SupportAppealDecisionRow | null;
  /** 판정 뒤(성공·이미 판정됨) 상세·목록을 다시 읽는다 */
  onDecided: (caseId: string) => void | Promise<void>;
};

export function AdminSupportAppealDecisionPanel({ caseId, publicCaseNo, referenceType, decision, onDecided }: Props) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const toast = useAdminToast();
  const [busy, setBusy] = useState(false);
  if (!isSupportAppealReferenceType(referenceType)) return null;

  const decide = async (choice: SupportAppealDecision) => {
    if (busy) return;
    const confirmed = await confirmAdminAction({
      action: "supportAppealDecide",
      ko,
      title: t(choice === "accept" ? "admin_support_appeal_accept_title" : "admin_support_appeal_reject_title"),
      description: t(choice === "accept" ? "admin_support_appeal_accept_desc" : "admin_support_appeal_reject_desc"),
      confirmLabel: t(choice === "accept" ? "admin_support_appeal_accept" : "admin_support_appeal_reject"),
      retypeValue: publicCaseNo || caseId,
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/support/cases/${encodeURIComponent(caseId)}/appeal-decision`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: choice, reason: confirmed.reason }),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<SupportAppealDecisionResponse> & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || json.ok !== true) {
        // 409 not_releasable = 제재가 아직 걸려 있어 판정하지 않음 — 이유별 안내, 문의·버튼은 그대로
        toast.error(t(supportAppealErrorMessageKey(json.error, json.notReleasedReason)));
        if (json.error === "conflict") await onDecided(caseId);
        return;
      }
      toast.success(t(supportAppealResultMessageKey({ decision: json.decision ?? choice, released: json.released === true })));
      if (json.sideEffectWarning) toast.info(t("admin_support_appeal_side_effect_warning"));
      await onDecided(caseId);
    } catch {
      toast.error(t("admin_support_appeal_error_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-3" data-admin-support-appeal-decision="1">
      <h3 className="text-xs font-semibold text-sam-muted">{t("admin_support_appeal_title")}</h3>
      {decision ? (
        <div className="mt-1 text-xs" data-admin-support-appeal-decided={decision.decision}>
          <p className="font-semibold">{t(supportAppealDecisionLabelKey(decision.decision))}</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sam-muted">{decision.reason}</p>
          <p className="mt-0.5 text-sam-muted">{formatAdminManilaDateTime(decision.decided_at)}</p>
        </div>
      ) : (
        <>
          <p className="mt-1 text-xs text-sam-muted">{t("admin_support_appeal_hint")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <AdminGuardedButton
              guardPath="/admin/support"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void decide("accept")}
              data-admin-support-appeal-action="accept"
            >
              {t("admin_support_appeal_accept")}
            </AdminGuardedButton>
            <AdminGuardedButton
              guardPath="/admin/support"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void decide("reject")}
              data-admin-support-appeal-action="reject"
            >
              {t("admin_support_appeal_reject")}
            </AdminGuardedButton>
          </div>
        </>
      )}
    </section>
  );
}

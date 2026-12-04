"use client";

/**
 * 광고 삭제·되살리기 — 목록·상세 공용 흐름 (`lib/admin/ads-console/delete-flow.ts`).
 * 삭제: 미리보기 → (결제한 광고의 종료하고 삭제면 운영 사유 / 광고주 사유 고르기 + 그 사유로 다시 미리보기) → 확인창(사유) → 실행.
 * 되살리기: 확인창(사유) → 실행. 확인은 공용 확인 엔진(`confirmAdminAction`)만 쓴다.
 */
import { useCallback, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import type { MessageKey } from "@/lib/i18n/messages";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import type { AdminAdDeleteFault } from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import {
  ADS_CONSOLE_ACTION_URL,
  ADS_CONSOLE_DELETE_FAULTS,
  adsConsoleDeleteBody,
  adsConsoleDeleteConfirmKey,
  adsConsoleDeleteFailureKey,
  adsConsoleDeleteIsPurge,
  adsConsoleDeletePlanOf,
  adsConsoleDeleteSummaryLines,
  adsConsoleUndeleteBody,
  type AdsConsoleDeletePlan,
  type AdsConsoleDeleteTarget,
} from "@/lib/admin/ads-console/delete-flow";
import { withAdsConsoleActionScope } from "@/lib/admin/ads-console/action-scope";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

const k = (s: string) => s as MessageKey;

export type AdsConsoleDeleteResult = { ok: true; message: string } | { ok: false; code: string; message?: string };

type FaultStep = {
  target: AdsConsoleDeleteTarget;
  fault: AdminAdDeleteFault | null;
  /** undefined = 계산 중 · null = 실패 */
  plan: AdsConsoleDeletePlan | null | undefined;
};

async function postAction(body: unknown): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await fetch(ADS_CONSOLE_ACTION_URL, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok && j.ok === true, status: res.status, body: j };
}

export function useAdsConsoleDelete({
  onDone,
  onResult,
  scope,
}: {
  /** 성공 뒤 (목록·상세 다시 읽기) */
  onDone: () => void | Promise<void>;
  onResult: (r: AdsConsoleDeleteResult) => void;
  /** 범위판(정보 공유) — 조치 요청에 범위를 붙여 서버가 범위 밖 광고를 거부하게 한다 (5단계 D1) */
  scope?: AdsConsoleLockedDomain;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang: "ko" | "en" = ko ? "ko" : "en";
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [faultStep, setFaultStep] = useState<FaultStep | null>(null);
  const seq = useRef(0);
  /** 재감사 v2 §4-1: 운영 귀책 종료·삭제 = 남은 기간 환급(돈 처리) → 재무 키 (서버 `requireAdminMoneyAction("adDeleteRefund")` 와 같은 판정) */
  const moneyGuard = useAdminWriteGuard(ADMIN_MONEY_ACTION_ROUTE);

  const titleOf = useCallback(
    (action: "delete" | "undelete", target: AdsConsoleDeleteTarget) =>
      t(k("ads_console_dialog_title"), {
        // 삭제됨 행의 삭제 = 영구 삭제
        action: t(k(action === "delete" && adsConsoleDeleteIsPurge(target) ? "ads_v4_a_action_purge" : `ads_console_action_${action}`)),
        title: target.title || t(k("ads_console_unnamed_ad")),
      }),
    [t]
  );

  const fail = useCallback(
    (body: Record<string, unknown>, status: number) => {
      const code = typeof body.error === "string" && body.error ? body.error : `http_${status}`;
      onResult({ ok: false, code, message: t(adsConsoleDeleteFailureKey(body)) });
    },
    [onResult, t]
  );

  const preview = useCallback(
    async (target: AdsConsoleDeleteTarget, fault: AdminAdDeleteFault | null) => {
      const r = await postAction(withAdsConsoleActionScope(adsConsoleDeleteBody(target, { preview: true, fault, lang }), scope));
      return { plan: r.ok ? adsConsoleDeletePlanOf(r.body) : null, r };
    },
    [lang, scope]
  );

  /** 확인창 → 실행 */
  const confirmAndRun = useCallback(
    async (target: AdsConsoleDeleteTarget, plan: AdsConsoleDeletePlan, fault: AdminAdDeleteFault | null) => {
      // 운영 귀책 삭제 = 환급(돈 처리) → 재무 키. 귀책은 확인 단계에서 고르므로 버튼이 아니라 여기서 이유를 보인다.
      if (fault === "operator" && !moneyGuard.allowed) {
        onResult({ ok: false, code: "forbidden", message: moneyGuard.reason ?? t("admin_access_no_permission_for_action") });
        return;
      }
      const confirmed = await confirmAdminAction({
        ko,
        action: "adDelete",
        destructive: true,
        title: titleOf("delete", target),
        description: adsConsoleDeleteSummaryLines(plan, fault, target.currency, t, lang).join("\n"),
        confirmLabel: t(adsConsoleDeleteConfirmKey(plan)),
        reasonPlaceholder: t(k("ads_console_dialog_reason_placeholder")),
      });
      if (!confirmed.ok) return;
      setPendingKey(`${target.kind}:${target.id}`);
      try {
        const r = await postAction(withAdsConsoleActionScope(adsConsoleDeleteBody(target, { preview: false, fault, reason: confirmed.reason ?? "", lang }), scope));
        if (!r.ok) {
          fail(r.body, r.status);
          if (r.status === 409) await onDone();
          return;
        }
        setFaultStep(null);
        onResult({ ok: true, message: t(k("ads_console_delete_done")) });
        await onDone();
      } catch {
        onResult({ ok: false, code: "network_error" });
      } finally {
        setPendingKey(null);
      }
    },
    [ko, titleOf, t, lang, fail, onResult, onDone, scope, moneyGuard]
  );

  const startDelete = useCallback(
    async (target: AdsConsoleDeleteTarget) => {
      const my = ++seq.current;
      setFaultStep(null);
      setPendingKey(`${target.kind}:${target.id}`);
      let first: Awaited<ReturnType<typeof preview>>;
      try {
        first = await preview(target, null);
      } catch {
        setPendingKey(null);
        onResult({ ok: false, code: "network_error" });
        return;
      }
      setPendingKey(null);
      if (my !== seq.current) return;
      if (!first.plan) {
        fail(first.r.body, first.r.status);
        return;
      }
      if (first.plan.needsFault) {
        // 결제한 광고의 종료하고 삭제 — 사유를 고른 뒤 그 사유로 환급을 다시 계산한다
        setFaultStep({ target, fault: null, plan: first.plan });
        return;
      }
      await confirmAndRun(target, first.plan, null);
    },
    [preview, fail, onResult, confirmAndRun]
  );

  const chooseFault = useCallback(
    async (fault: AdminAdDeleteFault) => {
      const step = faultStep;
      if (!step) return;
      const my = ++seq.current;
      setFaultStep({ ...step, fault, plan: undefined });
      try {
        const { plan } = await preview(step.target, fault);
        if (my !== seq.current) return;
        setFaultStep({ target: step.target, fault, plan });
      } catch {
        if (my !== seq.current) return;
        setFaultStep({ target: step.target, fault, plan: null });
      }
    },
    [faultStep, preview]
  );

  const startUndelete = useCallback(
    async (target: AdsConsoleDeleteTarget) => {
      const confirmed = await confirmAdminAction({
        ko,
        action: "adUndelete",
        title: titleOf("undelete", target),
        description: t(k("ads_console_undelete_desc")),
        confirmLabel: t(k("ads_console_action_undelete")),
        reasonPlaceholder: t(k("ads_console_dialog_reason_placeholder")),
      });
      if (!confirmed.ok) return;
      setPendingKey(`${target.kind}:${target.id}`);
      try {
        const r = await postAction(withAdsConsoleActionScope(adsConsoleUndeleteBody(target, confirmed.reason ?? "", lang), scope));
        if (!r.ok) {
          fail(r.body, r.status);
          if (r.status === 409) await onDone();
          return;
        }
        onResult({ ok: true, message: t(k("ads_console_undelete_done")) });
        await onDone();
      } catch {
        onResult({ ok: false, code: "network_error" });
      } finally {
        setPendingKey(null);
      }
    },
    [ko, titleOf, t, lang, fail, onResult, onDone, scope]
  );

  const cancel = useCallback(() => {
    seq.current++;
    setFaultStep(null);
  }, []);

  const panel = faultStep ? (
    <div
      className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3"
      data-ads-console-delete-fault={`${faultStep.target.kind}:${faultStep.target.id}`}
    >
      <div className="text-[14px] font-semibold text-sam-fg">
        {t(k("ads_console_delete_fault_title"))} · {faultStep.target.title || t(k("ads_console_unnamed_ad"))}
      </div>
      <div className="flex flex-wrap gap-2">
        {ADS_CONSOLE_DELETE_FAULTS.map((f) => (
          <AdminChipButton key={f} selected={faultStep.fault === f} onClick={() => void chooseFault(f)}>
            {t(k(`ads_console_end_reason_${f}`))}
          </AdminChipButton>
        ))}
      </div>
      <p className="text-[12px] text-sam-muted">{t(k("ads_console_delete_fault_hint"))}</p>
      {faultStep.fault ? (
        <p className="whitespace-pre-line text-[13px] text-sam-fg" data-ads-console-delete-preview="1">
          {faultStep.plan === undefined
            ? t(k("ads_console_delete_preview_loading"))
            : faultStep.plan === null
              ? t(k("ads_console_delete_preview_failed"))
              : adsConsoleDeleteSummaryLines(faultStep.plan, faultStep.fault, faultStep.target.currency, t, lang).join("\n")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <AdminActionButton
          size="sm"
          variant="danger"
          disabled={!faultStep.fault || !faultStep.plan || pendingKey != null}
          onClick={() => {
            if (faultStep.fault && faultStep.plan) void confirmAndRun(faultStep.target, faultStep.plan, faultStep.fault);
          }}
        >
          {t(k("ads_console_delete_next"))}
        </AdminActionButton>
        <AdminActionButton size="sm" variant="secondary" disabled={pendingKey != null} onClick={cancel}>
          {t(k("ads_console_c2_btn_cancel"))}
        </AdminActionButton>
      </div>
    </div>
  ) : null;

  return { startDelete, startUndelete, panel, pendingKey, cancel };
}

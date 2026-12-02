"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";

export type OpsTradePolicyValues = { buyerAutoConfirmDays: number; buyerReviewDeadlineDays: number };

/**
 * 저장 응답 → 화면 값 (최종 감사 D20). 서버가 범위(1~365)로 고친 값을 그대로 쓴다 — 보낸 값을 그대로 두면
 * 화면과 저장 값이 어긋난다. 응답에 숫자가 없으면 보낸 값.
 */
export function resolveSavedOpsTradePolicy(sent: OpsTradePolicyValues, response: unknown): OpsTradePolicyValues {
  const r = (response && typeof response === "object" ? response : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  return {
    buyerAutoConfirmDays: num(r.buyerAutoConfirmDays, sent.buyerAutoConfirmDays),
    buyerReviewDeadlineDays: num(r.buyerReviewDeadlineDays, sent.buyerReviewDeadlineDays),
  };
}

/**
 * 구매 확정·평가 기한 칸 (`ops_trade_policy` · `/api/admin/ops-trade-policy`).
 * 재감사 v2 G-2: 저장 버튼을 두지 않는다 — 마켓 › 거래 설정 화면 하단 「저장」 하나가 조회·저장을 맡는다.
 */
export function OpsTradePolicyPanel({
  values,
  onChange,
}: {
  values: OpsTradePolicyValues;
  onChange: (patch: Partial<OpsTradePolicyValues>) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-8 border-t border-sam-border pt-6" data-admin-trade-settings-section="confirm">
      <h3 className="sam-text-body font-semibold text-sam-fg">{t("admin_settings_trade_title")}</h3>
      <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_settings_trade_desc")}</p>
      <div className="mt-4 grid max-w-md gap-4 sm:grid-cols-2">
        <div>
          <label className="block sam-text-body-secondary font-medium text-sam-fg">
            {t("admin_settings_trade_auto_confirm_days")}
          </label>
          <input
            type="number"
            min={1}
            max={365}
            value={values.buyerAutoConfirmDays}
            onChange={(e) => onChange({ buyerAutoConfirmDays: Number(e.target.value) })}
            className="mt-1 w-full rounded-ui-rect border border-sam-border px-3 py-2 sam-text-body"
          />
        </div>
        <div>
          <label className="block sam-text-body-secondary font-medium text-sam-fg">
            {t("admin_settings_trade_review_deadline_days")}
          </label>
          <input
            type="number"
            min={1}
            max={365}
            value={values.buyerReviewDeadlineDays}
            onChange={(e) => onChange({ buyerReviewDeadlineDays: Number(e.target.value) })}
            className="mt-1 w-full rounded-ui-rect border border-sam-border px-3 py-2 sam-text-body"
          />
        </div>
      </div>
    </div>
  );
}

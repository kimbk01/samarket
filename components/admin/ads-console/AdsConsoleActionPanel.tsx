"use client";

/**
 * 광고 상세 조치 고르기 칸 (설계 plan.html v3 §5-1) — 돈이 움직이면 누르기 전 금액 미리보기.
 * 종료 = 사유 선택(운영 사유 → 남은 기간 환급 / 광고주 사유 → 0 · 정책 위반은 「제재 종료」 버튼) ·
 * 제재 종료 = 사유 코드 필수(환급 0, 광고주 알림) · 무료·유료 연장 = 일수 ·
 * 기간 수정(상위노출 「수정」) = 새 종료 시각(지금 종료보다 뒤 · 처음 종료일 + 90일까지) — 무료 연장·기간 수정은 「돈 움직임 없음」.
 * 처리 사유 입력·확인은 공용 확인 엔진(`confirmAdminAction`)이 한다 — 이 칸은 고르기만.
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  ADS_CONSOLE_END_REASONS,
  ADS_CONSOLE_SANCTION_REASONS,
  type AdsConsoleApiAction,
  type AdsConsoleEndReason,
  type AdsConsoleRow,
  type AdsConsoleSanctionReason,
} from "@/lib/admin/ads-console/types";
import { adsConsoleActionKey, formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { paidExtendPreviewMinor } from "@/lib/admin/ads-console/money-preview";
import { AD_SANCTION_REASON_LABEL_KEY } from "@/lib/ads/sanctions/sanction-contract";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";

/** 연장 상한·하루 금액 — 무료 연장 최대 = 처리 함수 상한 · 유료 연장 = 연장 정책 하루 금액 (undefined = 읽는 중) */
export type AdsConsoleExtendLimit = { maxDays: number | null; dayPriceMinor: number | null } | undefined;

const k = (s: string) => s as MessageKey;

export type AdsConsoleChoice = {
  endReason?: AdsConsoleEndReason;
  sanctionReason?: AdsConsoleSanctionReason;
  days?: number;
  /** 기간 수정 — 새 종료 시각 ISO */
  endAt?: string;
};

/** `datetime-local` 값(브라우저 시각) → ISO · 잘못된 값 = null */
export function periodInputToIso(v: string): string | null {
  const ms = Date.parse(String(v ?? "").trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** 기간 수정 입력 검사 — 지금 종료·지금 시각보다 뒤 · 상한(있으면) 이하 */
export function periodEditProblem(
  newEndIso: string | null,
  currentEndIso: string | null,
  capEndIso: string | null,
  nowMs: number = Date.now()
): "invalid" | "not_later" | "over_cap" | null {
  if (!newEndIso) return "invalid";
  const n = Date.parse(newEndIso);
  const cur = currentEndIso ? Date.parse(currentEndIso) : NaN;
  if (n <= nowMs || (Number.isFinite(cur) && n <= cur)) return "not_later";
  const cap = capEndIso ? Date.parse(capEndIso) : NaN;
  if (Number.isFinite(cap) && n > cap) return "over_cap";
  return null;
}

/** 고르기 칸이 필요한 조치 */
export function adsConsoleActionNeedsChoice(action: AdsConsoleApiAction, endHasRefundChoice: boolean): boolean {
  return (
    (action === "end" && endHasRefundChoice) ||
    action === "sanction_end" ||
    action === "extend_free" ||
    action === "extend_paid" ||
    action === "edit_period"
  );
}

/** 종료 미리보기 응답에서 환급액 — 계열마다 이름이 다르다(배달 refundAmount · 상위노출 refund_points · 피드 refundPoints) */
export function pickPreviewRefund(j: Record<string, unknown>): number | null {
  const preview = (j.preview ?? null) as Record<string, unknown> | null;
  for (const v of [preview?.refundAmount, j.refundAmount, j.refund_points, j.refundPoints, j.refund_amount]) {
    const n = Number(v);
    if (v != null && Number.isFinite(n)) return n;
  }
  return null;
}

export function AdsConsoleActionPanel({
  action,
  row,
  pending,
  previewRefund,
  onPreview,
  onCancel,
  onNext,
  extendLimit,
  periodCapEndAt = null,
}: {
  action: AdsConsoleApiAction;
  row: AdsConsoleRow;
  pending: boolean;
  /** 종료 환급 미리보기: undefined = 계산 중 · null = 실패 · 숫자 = 환급액 */
  previewRefund: number | null | undefined;
  onPreview: () => void;
  onCancel: () => void;
  onNext: (choice: AdsConsoleChoice, summary: string) => void;
  extendLimit?: AdsConsoleExtendLimit;
  /** 기간 수정 최대 종료 시각 (상위노출 · 서버 `admin_promotion_extend_cap`) */
  periodCapEndAt?: string | null;
}) {
  const { t, language } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const [endReason, setEndReason] = useState<AdsConsoleEndReason | null>(null);
  const [sanction, setSanction] = useState<AdsConsoleSanctionReason | null>(null);
  const [days, setDays] = useState("7");
  const [periodEnd, setPeriodEnd] = useState("");

  useEffect(() => {
    setEndReason(null);
    setSanction(null);
    setDays("7");
    setPeriodEnd("");
    if (action === "end") onPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  const actionLabel = t(
    action === "edit_period" ? k("ads_console_action_edit_period") : adsConsoleActionKey(action === "preview_end" ? "end" : action)
  );
  const periodIso = action === "edit_period" ? periodInputToIso(periodEnd) : null;
  const periodProblem = action === "edit_period" ? periodEditProblem(periodIso, row.endAt, periodCapEndAt) : null;
  const daysNum = Math.trunc(Number(days));
  const isExtend = action === "extend_free" || action === "extend_paid";
  const maxDays = extendLimit?.maxDays ?? null;
  const overMax = isExtend && maxDays != null && daysNum > maxDays;
  const paidMinor = action === "extend_paid" ? paidExtendPreviewMinor(extendLimit?.dayPriceMinor, daysNum) : null;
  const paidText =
    action !== "extend_paid"
      ? null
      : extendLimit === undefined
        ? t(k("ads_console_end_preview_loading"))
        : paidMinor == null
          ? t(k("ads_console_extend_paid_preview_unknown"))
          : t(k("ads_console_extend_paid_preview"), {
              days: daysNum,
              price: formatAdsConsoleMoney("cash", extendLimit?.dayPriceMinor ?? null, lang) ?? "—",
              amount: formatAdsConsoleMoney("cash", paidMinor, lang) ?? "—",
            });
  const ready =
    action === "end"
      ? endReason != null
      : action === "sanction_end"
        ? sanction != null
        : action === "edit_period"
          ? periodProblem == null
          : daysNum >= 1 && !overMax;
  const refundText =
    previewRefund === undefined
      ? t(k("ads_console_end_preview_loading"))
      : previewRefund === null
        ? t(k("ads_console_end_preview_failed"))
        : t(k("ads_console_end_preview"), { amount: formatAdsConsoleMoney(row.currency, previewRefund, lang) ?? String(previewRefund) });

  const summary = (): string => {
    if (action === "edit_period") {
      return [
        t(k("ads_console_period_edit_summary"), {
          before: formatAdminManilaDateTime(row.endAt),
          after: formatAdminManilaDateTime(periodIso),
        }),
        t(k("ads_console_money_none")),
      ].join("\n");
    }
    if (action === "end" && endReason) {
      return `${t(k("ads_console_end_choose"))}: ${t(k(`ads_console_end_reason_${endReason}`))} — ${
        endReason === "operator" ? refundText : t(k("ads_console_end_reason_advertiser_hint"))
      }`;
    }
    if (action === "sanction_end" && sanction) {
      return `${t(k("ads_console_sanction_choose"))}: ${t(AD_SANCTION_REASON_LABEL_KEY[sanction])} — ${t(k("ads_console_sanction_desc"))}`;
    }
    return [
      `${t(k("ads_console_extend_days"))}: ${daysNum} — ${t(
        k(action === "extend_paid" ? "ads_console_extend_paid_desc" : "ads_console_extend_free_desc")
      )}`,
      paidText,
      action === "extend_free" ? t(k("ads_console_money_none")) : null,
    ]
      .filter(Boolean)
      .join("\n");
  };

  return (
    <div className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-ads-console-choice={action}>
      <div className="text-[14px] font-semibold text-sam-fg">{actionLabel}</div>
      {action === "end" ? (
        <div className="space-y-2" data-ads-console-end-reason="1">
          <div className="text-[13px] font-medium text-sam-fg">{t(k("ads_console_end_choose"))}</div>
          <div className="flex flex-wrap gap-2">
            {ADS_CONSOLE_END_REASONS.filter((r) => r !== "policy").map((r) => (
              <AdminChipButton key={r} selected={endReason === r} onClick={() => setEndReason(r)}>
                {t(k(`ads_console_end_reason_${r}`))}
              </AdminChipButton>
            ))}
          </div>
          <p className="text-[12px] text-sam-muted">
            {endReason ? t(k(`ads_console_end_reason_${endReason}_hint`)) : t(k("ads_console_end_reason_policy_hint"))}
          </p>
          <p className="text-[13px] text-sam-fg" data-ads-console-refund-preview="1">
            {refundText}
          </p>
        </div>
      ) : null}
      {action === "sanction_end" ? (
        <div className="space-y-2" data-ads-console-sanction-reason="1">
          <div className="text-[13px] font-medium text-sam-fg">{t(k("ads_console_sanction_choose"))}</div>
          <div className="flex flex-wrap gap-2">
            {ADS_CONSOLE_SANCTION_REASONS.map((r) => (
              <AdminChipButton key={r} selected={sanction === r} onClick={() => setSanction(r)}>
                {t(AD_SANCTION_REASON_LABEL_KEY[r])}
              </AdminChipButton>
            ))}
          </div>
          <p className="text-[12px] text-sam-muted">{t(k("ads_console_sanction_desc"))}</p>
        </div>
      ) : null}
      {action === "edit_period" ? (
        <div className="space-y-1" data-ads-console-period-edit="1">
          <div className="text-[13px] text-sam-fg">
            {t(k("ads_console_period_edit_current"), { at: formatAdminManilaDateTime(row.endAt) })}
          </div>
          <label className="flex flex-wrap items-center gap-2 text-[13px] text-sam-fg">
            {t(k("ads_console_period_edit_new_end"))}
            <input
              type="datetime-local"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[14px]"
            />
          </label>
          <p className="text-[12px] text-sam-muted" data-ads-console-period-cap="1">
            {periodCapEndAt
              ? t(k("ads_console_period_edit_cap"), { at: formatAdminManilaDateTime(periodCapEndAt) })
              : t(k("ads_console_extend_max_unknown"))}
          </p>
          {periodEnd && periodProblem ? (
            <p className="text-[12px] text-sam-danger" role="alert">
              {t(k(`ads_console_period_edit_err_${periodProblem}`))}
            </p>
          ) : null}
          <p className="text-[13px] text-sam-fg" data-ads-console-money-none="1">
            {t(k("ads_console_money_none"))}
          </p>
        </div>
      ) : null}
      {isExtend ? (
        <div className="space-y-1" data-ads-console-extend="1">
          <label className="flex flex-wrap items-center gap-2 text-[13px] text-sam-fg">
            {t(k("ads_console_extend_days"))}
            <input
              type="number"
              min={1}
              max={maxDays ?? undefined}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="h-10 w-24 rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[14px]"
            />
            <span className="text-[12px] text-sam-muted" data-ads-console-extend-max="1">
              {extendLimit === undefined
                ? t(k("ads_console_end_preview_loading"))
                : maxDays != null
                  ? t(k("ads_console_extend_max"), { n: maxDays })
                  : t(k("ads_console_extend_max_unknown"))}
            </span>
          </label>
          <p className="text-[12px] text-sam-muted">
            {t(k(action === "extend_paid" ? "ads_console_extend_paid_desc" : "ads_console_extend_free_desc"))}
          </p>
          {overMax && maxDays != null ? (
            <p className="text-[12px] text-sam-danger" role="alert">
              {t(k("ads_console_extend_over_max"), { n: maxDays })}
            </p>
          ) : null}
          {paidText ? (
            <p className="text-[13px] text-sam-fg" data-ads-console-paid-preview="1">
              {paidText}
            </p>
          ) : null}
          {action === "extend_free" ? (
            <p className="text-[13px] text-sam-fg" data-ads-console-money-none="1">
              {t(k("ads_console_money_none"))}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <AdminActionButton
          size="sm"
          variant={action === "end" || action === "sanction_end" ? "danger" : "primary"}
          disabled={!ready || pending}
          onClick={() =>
            onNext(
              {
                endReason: endReason ?? undefined,
                sanctionReason: sanction ?? undefined,
                days: action === "extend_free" || action === "extend_paid" ? daysNum : undefined,
                endAt: action === "edit_period" ? (periodIso ?? undefined) : undefined,
              },
              summary()
            )
          }
        >
          {actionLabel}
        </AdminActionButton>
        <AdminActionButton size="sm" variant="secondary" disabled={pending} onClick={onCancel}>
          {t(k("ads_console_c2_btn_cancel"))}
        </AdminActionButton>
      </div>
    </div>
  );
}

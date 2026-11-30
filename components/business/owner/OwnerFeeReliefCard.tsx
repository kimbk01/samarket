"use client";

/**
 * 사장님 — 수수료 감면 카드 (정산 맨 위 · 시안 E) + 같은 응답을 읽는 훅 (홈 띠 · 시안 F).
 * 출처: GET /api/me/stores/[storeId]/fee-relief → `store_fee_relief_schedule` + `store_fee_relief_summary`
 * (이번 달 · 부과일 기준 · 사장님 정산 원장 기본 기간과 같은 범위). 금액은 DB 값 그대로 표시만.
 * 감면 대상 = 그 기간에 조리를 시작한 주문 (게시 약관 제4조).
 */
import { useEffect, useState } from "react";
import {
  feeReliefAppliedPercent,
  feeReliefName,
  formatReliefEndInclusive,
  formatReliefStart,
  formatReliefWindow,
  type FeeReliefSchedule,
  type FeeReliefSummary,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  feeReliefCardVisible,
  feeReliefCurrentUntil,
  feeReliefScheduleLines,
} from "@/lib/stores/fee-relief/fee-relief-owner-display";
import { formatManilaDateTime } from "@/lib/stores/commission/store-commission-ledger-query";
import { formatCashMinor, type CommissionLang } from "@/components/stores/commission/StoreCommissionLedgerParts";
import { translateBy } from "@/lib/i18n/translate-by";

export type OwnerFeeReliefData = {
  schedule: FeeReliefSchedule;
  summary: FeeReliefSummary;
  period: { fromIso: string | null; toIso: string | null };
  asOf: string;
};

type FeeReliefResponse = {
  ok?: boolean;
  available?: boolean;
  schedule?: FeeReliefSchedule;
  summary?: FeeReliefSummary;
  period?: { fromIso: string | null; toIso: string | null };
  asOf?: string;
};

/** 한 번만 읽는다 (폴링 없음). 감면 기능이 아직 없거나 실패하면 null → 카드·띠를 그리지 않는다. */
export function useOwnerFeeRelief(storeId: string | null | undefined): OwnerFeeReliefData | null {
  const [data, setData] = useState<OwnerFeeReliefData | null>(null);
  useEffect(() => {
    const sid = String(storeId ?? "").trim();
    setData(null);
    if (!sid) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/me/stores/${encodeURIComponent(sid)}/fee-relief`, { credentials: "include" });
        if (!res.ok) return;
        const json = (await res.json()) as FeeReliefResponse;
        if (cancelled || !json.ok || json.available === false || !json.schedule || !json.summary) return;
        setData({
          schedule: json.schedule,
          summary: json.summary,
          period: json.period ?? { fromIso: null, toIso: null },
          asOf: json.asOf ?? "",
        });
      } catch {
        /* 카드 없이 둔다 — 원장·합계는 따로 보인다 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId]);
  return data;
}

function monthDay(s: string): string {
  return s.length >= 10 ? s.slice(5, 10) : s;
}

export function OwnerFeeReliefCard({
  data,
  lang,
  onShowReliefRows,
}: {
  data: OwnerFeeReliefData;
  lang: CommissionLang;
  /** [감면 내역만] — 아래 표를 감면 행만으로 (`with_relief`) */
  onShowReliefRows?: () => void;
}) {
  const { schedule, summary, period } = data;
  if (!feeReliefCardVisible(schedule)) return null;
  const cur = schedule.current;
  const until = feeReliefCurrentUntil(schedule);
  const lines = feeReliefScheduleLines(schedule);
  const totals = summary.totals;
  const normal = schedule.normalFeePercent;
  const curApplied = cur ? feeReliefAppliedPercent(cur.kind, cur.reliefFeePercent, normal) : null;
  const fromLabel = period.fromIso ? monthDay(formatReliefStart(period.fromIso)) : "—";
  const toLabel = period.toIso ? monthDay(formatReliefEndInclusive(period.toIso)) : "—";
  const asOf = data.asOf ? formatManilaDateTime(data.asOf).slice(11) : "";

  return (
    <div className="space-y-2" data-owner-fee-relief-card="1">
      {cur ? (
        <div className="rounded-ui-rect bg-sam-primary px-3 py-3 text-sam-on-primary" data-owner-fee-relief-current={cur.id}>
          <p className="sam-text-helper text-sam-on-primary">{feeReliefName(cur, lang)}</p>
          <p className="mt-0.5 text-[24px] font-extrabold leading-tight tabular-nums">
            {cur.kind === "free"
              ? translateBy(lang, "fee_relief_card_free", undefined, "en")
              : translateBy(lang, "fee_relief_card_rate", { pct: curApplied ?? "—" }, "en")}
            {normal != null && curApplied != null && curApplied !== normal ? (
              <span className="ml-1.5 text-[14px] font-semibold line-through opacity-80">{`${normal}%`}</span>
            ) : null}
          </p>
          <p className="mt-0.5 sam-text-helper text-sam-on-primary">
            {translateBy(lang, "fee_relief_card_window", { window: formatReliefWindow(cur.startsAt, until ?? cur.endsAt) }, "en")}
          </p>
          <div className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-sam-on-primary/25 pt-2 sam-text-helper text-sam-on-primary">
            <span>{translateBy(lang, "fee_relief_card_saved_month", { from: fromLabel, to: toLabel }, "en")}</span>
            <b className="tabular-nums" data-owner-fee-relief-net={totals.netReliefMinor}>
              {formatCashMinor(totals.netReliefMinor)}
            </b>
            <span className="text-sam-on-primary">
              {totals.reliefVoidedCount > 0
                ? translateBy(
                    lang,
                    "fee_relief_card_counts",
                    { n: totals.count, m: totals.reliefVoidedCount, amount: formatCashMinor(totals.reliefVoidedMinor) },
                    "en"
                  )
                : translateBy(lang, "fee_relief_card_counts_plain", { n: totals.count }, "en")}
            </span>
            <span className="text-sam-on-primary">{asOf ? translateBy(lang, "fee_relief_card_asof", { time: asOf }, "en") : null}</span>
          </div>
          {onShowReliefRows && totals.count > 0 ? (
            <button
              type="button"
              className="mt-2 inline-flex min-h-11 items-center rounded-full border border-sam-on-primary/60 px-3 sam-text-helper font-semibold text-sam-on-primary active:bg-sam-on-primary/10"
              onClick={onShowReliefRows}
              data-owner-fee-relief-filter="1"
            >
              {translateBy(lang, "fee_relief_filter_with_relief", undefined, "en")}
            </button>
          ) : null}
        </div>
      ) : null}
      {lines.length > 0 ? (
        <div className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2" data-owner-fee-relief-next="1">
          <p className="sam-text-helper font-semibold text-sam-fg">{translateBy(lang, "fee_relief_next_title", undefined, "en")}</p>
          <ul className="mt-1 space-y-0.5 sam-text-helper text-sam-muted">
            {lines.map((l) => (
              <li key={`${l.from}-${l.relief?.id ?? "normal"}`}>
                {l.relief
                  ? translateBy(
                      lang,
                      "fee_relief_next_relief",
                      {
                        window: formatReliefWindow(l.from, l.until ?? l.relief.endsAt),
                        pct: l.appliedPercent ?? "—",
                        name: feeReliefName(l.relief, lang),
                      },
                      "en"
                    )
                  : l.appliedPercent != null
                    ? translateBy(lang, "fee_relief_next_normal", { from: formatReliefStart(l.from), pct: l.appliedPercent }, "en")
                    : translateBy(lang, "fee_relief_next_normal_unknown", { from: formatReliefStart(l.from) }, "en")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

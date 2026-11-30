"use client";

/**
 * 사장님 — 수수료 감면 카드 (정산 맨 위 · 시안 E) + 같은 응답을 읽는 훅 (홈 띠 · 시안 F).
 * 출처: GET /api/me/stores/[storeId]/fee-relief → `store_fee_relief_schedule` + `store_fee_relief_summary`
 * (이번 달 · 부과일 기준 · 사장님 정산 원장 기본 기간과 같은 범위). 금액은 DB 값 그대로 표시만.
 * 감면 대상 = 그 기간에 조리를 시작한 주문 (게시 약관 제4조).
 */
import { useEffect, useState } from "react";
import {
  feeReliefName,
  formatReliefEndInclusive,
  formatReliefStart,
  formatReliefWindow,
  type FeeReliefSchedule,
  type FeeReliefSummary,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  feeReliefAppliedFeeLabel,
  feeReliefCardVisible,
  feeReliefCurrentUntil,
  feeReliefNormalFeeLabel,
  feeReliefScheduleLines,
} from "@/lib/stores/fee-relief/fee-relief-owner-display";
import { formatManilaDateTime } from "@/lib/stores/commission/store-commission-ledger-query";
import { formatCashMinor, type CommissionLang } from "@/components/stores/commission/StoreCommissionLedgerParts";
import { translateBy } from "@/lib/i18n/translate-by";

export type OwnerFeeReliefData = {
  schedule: FeeReliefSchedule;
  /** 일정만 읽었을 때(홈 띠) null */
  summary: FeeReliefSummary | null;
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

export type OwnerFeeReliefState = {
  data: OwnerFeeReliefData | null;
  /** 불러오기 실패 (네트워크·서버 오류) — 정산 화면은 안내와 [다시 시도]를 보여 준다. 감면 기능이 없으면 실패 아님 */
  failed: boolean;
  retry: () => void;
};

/**
 * 한 번만 읽는다 (폴링 없음). part = "schedule" 이면 수수료 일정만(홈 띠 — 합계 조회 없음), "full" 이면 일정 + 이번 달 합계.
 */
export function useOwnerFeeRelief(storeId: string | null | undefined, part: "full" | "schedule" = "full"): OwnerFeeReliefState {
  const [data, setData] = useState<OwnerFeeReliefData | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const sid = String(storeId ?? "").trim();
    setData(null);
    setFailed(false);
    if (!sid) return;
    let cancelled = false;
    void (async () => {
      try {
        const qs = part === "schedule" ? "?part=schedule" : "";
        const res = await fetch(`/api/me/stores/${encodeURIComponent(sid)}/fee-relief${qs}`, { credentials: "include" });
        const json = (await res.json().catch(() => null)) as FeeReliefResponse | null;
        if (cancelled) return;
        if (!res.ok || !json || !json.ok) {
          setFailed(true);
          return;
        }
        if (json.available === false || !json.schedule) return;
        setData({
          schedule: json.schedule,
          summary: json.summary ?? null,
          period: json.period ?? { fromIso: null, toIso: null },
          asOf: json.asOf ?? "",
        });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, part, attempt]);
  return { data, failed, retry: () => setAttempt((n) => n + 1) };
}

/** 정산 화면 — 감면 정보를 못 불러왔을 때 한 줄 안내 + [다시 시도] (카드가 조용히 사라지지 않게) */
export function OwnerFeeReliefLoadFailed({ lang, onRetry }: { lang: CommissionLang; onRetry: () => void }) {
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-helper text-sam-fg"
      role="status"
      data-owner-fee-relief-failed="1"
    >
      <span className="min-w-0">{translateBy(lang, "fee_relief_load_failed", undefined, "en")}</span>
      <button
        type="button"
        className="inline-flex min-h-11 shrink-0 items-center rounded-ui-rect border border-sam-border px-3 font-semibold text-sam-fg active:bg-sam-app"
        onClick={onRetry}
      >
        {translateBy(lang, "fee_relief_retry", undefined, "en")}
      </button>
    </div>
  );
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
  const deliveryPart = (pct: number) => translateBy(lang, "fee_relief_fee_delivery_part", { pct }, "en");
  const lines = feeReliefScheduleLines(schedule, deliveryPart);
  const totals = summary?.totals ?? null;
  // 관리자 허브·홈 띠와 같은 표기 함수 (요율 + 고정 수수료)
  const normalFee = feeReliefNormalFeeLabel(schedule, deliveryPart);
  const curFee = cur ? feeReliefAppliedFeeLabel(cur, schedule, deliveryPart) : null;
  const fromLabel = period.fromIso ? monthDay(formatReliefStart(period.fromIso)) : "—";
  const toLabel = period.toIso ? monthDay(formatReliefEndInclusive(period.toIso)) : "—";
  const asOf = data.asOf ? formatManilaDateTime(data.asOf).slice(11) : "";

  return (
    <div className="space-y-2" data-owner-fee-relief-card="1">
      {cur ? (
        <div className="rounded-ui-rect bg-sam-primary px-3 py-3 text-sam-on-primary" data-owner-fee-relief-current={cur.id}>
          <p className="sam-text-helper text-sam-on-primary">{feeReliefName(cur, lang)}</p>
          <p className="mt-0.5 text-[24px] font-extrabold leading-tight tabular-nums">
            {translateBy(lang, "fee_relief_card_fee", { fee: curFee ?? "—" }, "en")}
            {normalFee != null && curFee != null && curFee !== normalFee ? (
              <span className="ml-1.5 text-[14px] font-semibold line-through opacity-80">{normalFee}</span>
            ) : null}
          </p>
          <p className="mt-0.5 sam-text-helper text-sam-on-primary">
            {translateBy(lang, "fee_relief_card_window", { window: formatReliefWindow(cur.startsAt, until ?? cur.endsAt) }, "en")}
          </p>
          {totals ? (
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
          ) : null}
          {onShowReliefRows && totals && totals.count > 0 ? (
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
                        fee: l.appliedFee ?? "—",
                        name: feeReliefName(l.relief, lang),
                      },
                      "en"
                    )
                  : l.appliedFee != null
                    ? translateBy(lang, "fee_relief_next_normal", { from: formatReliefStart(l.from), fee: l.appliedFee }, "en")
                    : translateBy(lang, "fee_relief_next_normal_unknown", { from: formatReliefStart(l.from) }, "en")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

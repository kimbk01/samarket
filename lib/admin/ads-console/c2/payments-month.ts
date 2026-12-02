/**
 * 광고·배너 › 결제·환불 내역 — 위 「이번 달 합계」 줄 · CSV 내려받기 (광고 설계 v4 6-9 · 2026-12-01).
 * 순수 함수 (서버 합계 `payments-month-server.ts` · CSV 라우트 · 화면 · 시험 공용).
 * 합계 규칙: 나감 = 차감 + 유료 연장 · 돌려줌 = 환불 + 환급 · 순수입 = 나감 − 돌려줌. 보류·보류 해제는 돈이 확정되지 않아 빼고 건수만 센다.
 */
import { classifyCashLedgerRow, classifyPointLedgerRow, type AdPaymentRow, type AdPaymentType } from "@/lib/admin/ads-console/c2/payments-model";

export type AdPaymentMonthTotals = {
  /** 차감 + 유료 연장 (양수) */
  spent: number;
  /** 환불 + 환급 (양수) */
  returned: number;
  /** spent − returned */
  net: number;
  /** 보류 건수 (돈 확정 전) */
  holdCount: number;
  rowCount: number;
};

export type AdPaymentMonthSummary = {
  /** YYYY-MM (PHT) */
  month: string;
  point: AdPaymentMonthTotals;
  /** Cash = minor */
  cash: AdPaymentMonthTotals;
  /** 읽기 상한에 닿아 합계가 일부일 수 있음 — 화면이 「일부만 셈」을 보인다 */
  truncated: boolean;
};

export const AD_PAYMENTS_MONTH_ROW_CAP = 5000;

const EMPTY: AdPaymentMonthTotals = { spent: 0, returned: 0, net: 0, holdCount: 0, rowCount: 0 };

/** 종류별 금액을 합계에 더한다 */
export function addToMonthTotals(acc: AdPaymentMonthTotals, type: AdPaymentType | null, amount: number): AdPaymentMonthTotals {
  if (!type) return acc;
  const abs = Math.abs(Number(amount) || 0);
  const next = { ...acc, rowCount: acc.rowCount + 1 };
  if (type === "deduct" || type === "paid_extend") next.spent += abs;
  else if (type === "refund" || type === "partial_refund") next.returned += abs;
  else if (type === "hold") next.holdCount += 1;
  next.net = next.spent - next.returned;
  return next;
}

export function sumPointLedgerRows(
  rows: ReadonlyArray<{ entry_type: string; amount: number; related_type: string; related_id: string }>
): AdPaymentMonthTotals {
  return rows.reduce((acc, r) => addToMonthTotals(acc, classifyPointLedgerRow(r), r.amount), { ...EMPTY });
}

export function sumCashLedgerRows(rows: ReadonlyArray<{ entry_kind: string; amount_minor: number; meta?: unknown }>): AdPaymentMonthTotals {
  return rows.reduce((acc, r) => addToMonthTotals(acc, classifyCashLedgerRow(r), r.amount_minor), { ...EMPTY });
}

/** PHT 기준 달 — `YYYY-MM` 이면 그 달, 아니면 지금 달. 범위 = [그 달 1일 0시 PHT, 다음 달 1일 0시 PHT) */
export function phtMonthRange(month: string | null | undefined, now: number = Date.now()): { month: string; fromIso: string; toIso: string } {
  let y: number;
  let m: number;
  const s = String(month ?? "").trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) {
    y = Number(s.slice(0, 4));
    m = Number(s.slice(5, 7));
  } else {
    const pht = new Date(now + 8 * 3_600_000);
    y = pht.getUTCFullYear();
    m = pht.getUTCMonth() + 1;
  }
  const from = Date.UTC(y, m - 1, 1) - 8 * 3_600_000;
  const to = Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1) - 8 * 3_600_000;
  return { month: `${y}-${String(m).padStart(2, "0")}`, fromIso: new Date(from).toISOString(), toIso: new Date(to).toISOString() };
}

/** CSV 한 칸 — 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다. 수식으로 읽히는 첫 글자(= + - @)는 앞에 ' 를 붙인다 */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type AdPaymentCsvLabels = {
  header: readonly string[];
  classOf: (subjectType: AdPaymentRow["subjectType"]) => string;
  currencyOf: (c: AdPaymentRow["currency"]) => string;
  typeOf: (t: AdPaymentType) => string;
  kindOf: (kind: string | null) => string;
  timeOf: (iso: string) => string;
};

/** 결제·환불 행 → CSV 글 (엑셀이 한글을 읽게 BOM 포함). 금액: 포인트 = 개수 · Cash = 정수 PHP */
export function adPaymentsCsv(rows: readonly AdPaymentRow[], l: AdPaymentCsvLabels): string {
  const lines = [l.header.map(csvCell).join(",")];
  for (const r of rows) {
    const amount = r.currency === "POINT" ? String(r.signedAmount) : String(Math.round(r.signedAmount / 100));
    lines.push(
      [
        l.timeOf(r.at),
        l.classOf(r.subjectType),
        r.subjectName ?? r.subjectId,
        l.currencyOf(r.currency),
        l.typeOf(r.type),
        amount,
        l.kindOf(r.adKind),
        r.adId ?? "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

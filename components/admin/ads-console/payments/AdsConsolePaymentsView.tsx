"use client";

/**
 * 광고·배너 › 결제·환불 내역 (설계 plan.html v3 §4 · 시안 8-5).
 * 광고로 움직인 포인트·Cash 만: 차감 · 보류 · 보류 해제 · 환불 · 환급 · 유료 연장.
 * 첫 칸 = 광고주 구분 (설계 2절 — 모든 목록 첫 칸). 행 → 광고 상세 / 회원 포인트 내역 / 매장 Cash 내역.
 * 거름 = 주소 쿼리 `?currency=`·`?type=`·`?from=`·`?to=`·`?page=`·`?size=` (광고 현황 수입 카드가 같은 거름으로 연다).
 * 읽기 = `GET /api/admin/ads-console/payments` (서버 페이지·서버 건수 · 읽기 전용).
 * 광고 설계 v4 6-9 (2026-12-01): 위에 「이번 달 합계」 줄(`/payments/summary` — 차감·환불/환급·순수입, 포인트·Cash 따로) ·
 * 「CSV 내려받기」(`/payments/csv` — 지금 거름 그대로, 최대 2,000행).
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { actionClassName } from "@/components/admin/ui/AdminActionButton";
import type { AdPaymentMonthSummary } from "@/lib/admin/ads-console/c2/payments-month";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import {
  AD_PAYMENT_TYPES,
  adPaymentSubjectHref,
  isAdPaymentType,
  type AdPaymentRow,
} from "@/lib/admin/ads-console/c2/payments-model";
import { adsConsoleAdvertiserClassOf, adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import { adsConsoleClassKey, adsConsoleCurrencyKey, formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { C2_PAY_TYPE_LABEL, c2KindLabelKey } from "@/lib/admin/ads-console/c2/labels";
import {
  ADS_CONSOLE_DATE_FIELD,
  ADS_CONSOLE_PAGE_CLASS,
  AdsConsoleFilterField,
  AdsConsoleFilterPanel,
  AdsConsoleFilterRow,
  useAdsConsoleUrlParams,
} from "@/components/admin/ads-console/AdsConsoleFilters";

/** 날짜 칸은 입력이 멈춘 뒤에만 다시 읽는다 (달력 화살표·키 입력마다 서버 조회 금지) */
const DATE_REFETCH_DEBOUNCE_MS = 400;

/** 결제 단위 거름 (광고 결제는 포인트·Cash 만 — 무료는 돈 기록 없음) */
const PAY_CURRENCIES = ["point", "cash"] as const;
type PayCurrency = (typeof PAY_CURRENCIES)[number];
const PAGE_SIZES: readonly AdminListPageSize[] = [20, 50, 100];

type PageData = { rows: AdPaymentRow[]; total: number; pointTotal: number; cashTotal: number };

export function AdsConsolePaymentsView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const { sp, setParams } = useAdsConsoleUrlParams();
  const curParam = sp.get("currency");
  const currency: PayCurrency | null = curParam === "point" || curParam === "cash" ? curParam : null;
  const typeParam = sp.get("type");
  const type = isAdPaymentType(typeParam) ? typeParam : null;
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const sizeParam = Number(sp.get("size")) as AdminListPageSize;
  const size: AdminListPageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : 50;
  const [fromDraft, setFromDraft] = useState(from);
  const [toDraft, setToDraft] = useState(to);
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);

  /** 거름·쪽을 빠르게 바꾸면 앞 요청을 끊고, 늦게 온 옛 응답이 새 결과를 덮지 않게 한다 (전체 광고 목록과 같은 방식) */
  const inflightRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inflightRef.current?.abort();
    const ctrl = new AbortController();
    inflightRef.current = ctrl;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ currency: currency ?? "all", limit: String(size), offset: String((page - 1) * size) });
    if (type) qs.set("type", type);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    try {
      const res = await fetch(`/api/admin/ads-console/payments?${qs.toString()}`, {
        credentials: "include",
        cache: "no-store",
        signal: ctrl.signal,
      });
      const j = (await res.json().catch(() => ({}))) as Partial<PageData> & { ok?: boolean; error?: string };
      if (ctrl.signal.aborted) return;
      if (!res.ok || !j.ok) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        return;
      }
      setData({ rows: j.rows ?? [], total: j.total ?? 0, pointTotal: j.pointTotal ?? 0, cashTotal: j.cashTotal ?? 0 });
    } catch {
      if (ctrl.signal.aborted) return;
      setError({ code: "network_error" });
    } finally {
      if (inflightRef.current === ctrl) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, [currency, type, from, to, page, size]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => inflightRef.current?.abort(), []);

  /** 이번 달 합계 — 화면을 열 때 한 번 (거름과 무관한 그 달 전체) */
  const [month, setMonth] = useState<AdPaymentMonthSummary | null>(null);
  const [monthFailed, setMonthFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/admin/ads-console/payments/summary", { credentials: "include", cache: "no-store", signal: ctrl.signal });
        const j = (await res.json().catch(() => ({}))) as Partial<AdPaymentMonthSummary> & { ok?: boolean };
        if (ctrl.signal.aborted) return;
        if (!res.ok || !j.ok || !j.point || !j.cash || !j.month) {
          setMonthFailed(true);
          return;
        }
        setMonth({ month: j.month, point: j.point, cash: j.cash, truncated: j.truncated === true });
      } catch {
        if (!ctrl.signal.aborted) setMonthFailed(true);
      }
    })();
    return () => ctrl.abort();
  }, []);

  const csvHref = (() => {
    const qs = new URLSearchParams({ currency: currency ?? "all", lang });
    if (type) qs.set("type", type);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    return `/api/admin/ads-console/payments/csv?${qs.toString()}`;
  })();

  // 주소가 바뀌면(뒤로 가기·링크) 날짜 칸도 따라간다
  useEffect(() => {
    setFromDraft(from);
    setToDraft(to);
  }, [from, to]);

  useEffect(() => {
    if (fromDraft === from && toDraft === to) return;
    const id = window.setTimeout(() => {
      setParams({ from: fromDraft || null, to: toDraft || null });
    }, DATE_REFETCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [fromDraft, toDraft, from, to, setParams]);

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-payments="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <AdminPageHeader titleKey="ads_console_c2_payments_title" descriptionKey="ads_console_c2_payments_desc" />
        </div>
        {/* 주 버튼 없음 (설계 6-9) — 내려받기는 보조 버튼 */}
        <a href={csvHref} download className={actionClassName("secondary", "", "md")} data-ads-console-payments-csv="1">
          {t("ads_v4_f_payments_csv")}
        </a>
      </div>
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px]" data-ads-console-payments-month="1">
        {month ? (
          <>
            <p className="font-semibold text-sam-fg">{t("ads_v4_f_payments_month_title", { month: month.month })}</p>
            {(["point", "cash"] as const).map((c) => {
              const m = month[c];
              const f = (n: number) => formatAdsConsoleMoney(c, n, lang) ?? "0";
              return (
                <p key={c} className="tabular-nums text-sam-fg" data-ads-console-payments-month-row={c}>
                  <span className="text-sam-muted">{t(adsConsoleCurrencyKey(c))}</span>{" "}
                  {t("ads_v4_f_payments_month_line", {
                    spent: f(m.spent),
                    returned: f(m.returned),
                    net: f(m.net),
                    holds: m.holdCount,
                  })}
                </p>
              );
            })}
            {month.truncated ? <p className="text-[12px] text-sam-warning">{t("ads_v4_f_payments_month_truncated")}</p> : null}
          </>
        ) : monthFailed ? (
          <p className="text-sam-muted">{t("ads_v4_f_payments_month_failed")}</p>
        ) : (
          <p className="text-sam-muted">{t("ads_v4_f_payments_month_loading")}</p>
        )}
      </div>
      <AdsConsoleFilterPanel>
        <AdsConsoleFilterRow
          labelKey="ads_console_filter_currency"
          value={currency}
          options={PAY_CURRENCIES}
          optionKey={adsConsoleCurrencyKey}
          onChange={(v) => setParams({ currency: v })}
        />
        <AdsConsoleFilterRow
          labelKey="ads_console_c2_filter_type"
          value={type}
          options={AD_PAYMENT_TYPES}
          optionKey={(ty) => C2_PAY_TYPE_LABEL[ty]}
          onChange={(v) => setParams({ type: v })}
        />
        <AdsConsoleFilterField labelKey="ads_console_c2_filter_period">
          <input
            type="date"
            className={ADS_CONSOLE_DATE_FIELD}
            value={fromDraft}
            onChange={(e) => setFromDraft(e.target.value)}
            aria-label={t("ads_console_c2_filter_from")}
          />
          <span className="text-sam-muted">~</span>
          <input
            type="date"
            className={ADS_CONSOLE_DATE_FIELD}
            value={toDraft}
            onChange={(e) => setToDraft(e.target.value)}
            aria-label={t("ads_console_c2_filter_to")}
          />
        </AdsConsoleFilterField>
      </AdsConsoleFilterPanel>
      {data ? (
        <p className="text-[12px] text-sam-muted" data-ads-console-payments-counts="1">
          {t("ads_console_c2_payments_counts", { total: data.total, point: data.pointTotal, cash: data.cashTotal })}
        </p>
      ) : null}
      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void load()} />
      ) : loading && !data ? (
        <AdminLoadingState ko={ko} />
      ) : !data || data.rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_console_c2_payments_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[56rem] border-collapse text-left text-[13px]" data-ads-console-payments-table="1">
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_class")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_advertiser")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_time")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_currency")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_type")}</th>
                <th className="px-3 py-2 text-right font-semibold">{t("ads_console_c2_col_amount")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_ad")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const cur = r.currency === "POINT" ? "point" : "cash";
                return (
                  <tr key={r.id} className="border-t border-sam-border" data-ads-console-payment-row={r.type}>
                    <td className="px-3 py-2">{t(adsConsoleClassKey(adsConsoleAdvertiserClassOf(r.subjectType)))}</td>
                    <td className="px-3 py-2">
                      <Link href={adPaymentSubjectHref(r)} className="text-sam-fg underline">
                        {r.subjectName || t(r.subjectType === "member" ? "ads_console_c2_adv_unnamed" : "ads_console_c2_store_unnamed")}
                      </Link>
                      <p className="text-[12px] text-sam-muted">
                        {t(r.subjectType === "member" ? "ads_console_c2_payments_point_history" : "ads_console_c2_payments_cash_history")}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-[12px] text-sam-muted">{formatAdminManilaDateTime(r.at)}</td>
                    <td className="px-3 py-2">{t(adsConsoleCurrencyKey(cur))}</td>
                    <td className="px-3 py-2">{t(C2_PAY_TYPE_LABEL[r.type])}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-sam-fg">
                      {r.signedAmount < 0 ? "−" : r.signedAmount > 0 ? "+" : ""}
                      {formatAdsConsoleMoney(cur, Math.abs(r.signedAmount), lang) ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      {r.adKind && r.adId ? (
                        <Link href={adsConsoleDetailHref(r.adKind, r.adId)} className="text-sam-fg underline">
                          {t(c2KindLabelKey(r.adKind))}
                        </Link>
                      ) : (
                        <span className="text-sam-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {data && data.total > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={Math.min(data.total, 2000)}
          onPageChange={(p) => setParams({ page: String(p) })}
          onSizeChange={(s) => setParams({ size: String(s), page: null })}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}

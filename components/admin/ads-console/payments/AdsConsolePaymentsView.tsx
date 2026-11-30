"use client";

/**
 * 광고·배너 › 결제·환불 내역 (설계 plan.html v3 §4 · 시안 8-5).
 * 광고로 움직인 포인트·Cash 만: 차감 · 보류 · 보류 해제 · 환불 · 환급 · 유료 연장.
 * 거름: 결제 단위(포인트·Cash) · 종류 · 기간(PHT). 행 → 광고 상세 / 회원 포인트 내역 / 매장 Cash 내역.
 * 읽기 = `GET /api/admin/ads-console/payments` (서버 페이지·서버 건수 · 읽기 전용).
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import {
  AD_PAYMENT_TYPES,
  adPaymentSubjectHref,
  type AdPaymentCurrencyFilter,
  type AdPaymentRow,
  type AdPaymentType,
} from "@/lib/admin/ads-console/c2/payments-model";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/c2/approval-rows";
import { formatAdMoney } from "@/lib/admin/ads-console/c2/ad-money";
import { C2_PAY_TYPE_LABEL, c2KindLabelKey } from "@/lib/admin/ads-console/c2/labels";
import type { MessageKey } from "@/lib/i18n/messages";

const CURRENCY_CHIPS: ReadonlyArray<{ id: AdPaymentCurrencyFilter; label: MessageKey }> = [
  { id: "all", label: "ads_console_c2_filter_all" },
  { id: "point", label: "ads_console_c2_currency_point" },
  { id: "cash", label: "ads_console_c2_currency_cash" },
];

const DATE_FIELD = "rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1 text-[13px] text-sam-fg";

type PageData = { rows: AdPaymentRow[]; total: number; pointTotal: number; cashTotal: number };

export function AdsConsolePaymentsView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [currency, setCurrency] = useState<AdPaymentCurrencyFilter>("all");
  const [type, setType] = useState<AdPaymentType | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<AdminListPageSize>(50);
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ currency, limit: String(size), offset: String((page - 1) * size) });
    if (type !== "all") qs.set("type", type);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    try {
      const res = await fetch(`/api/admin/ads-console/payments?${qs.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as Partial<PageData> & { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        return;
      }
      setData({ rows: j.rows ?? [], total: j.total ?? 0, pointTotal: j.pointTotal ?? 0, cashTotal: j.cashTotal ?? 0 });
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [currency, type, from, to, page, size]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };

  return (
    <div className="space-y-4 p-4" data-ads-console-payments="1">
      <AdminPageHeader titleKey="ads_console_c2_payments_title" descriptionKey="ads_console_c2_payments_desc" />
      <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3" role="search">
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[12px] font-semibold text-sam-muted">{t("ads_console_c2_filter_currency")}</span>
          {CURRENCY_CHIPS.map((c) => (
            <AdminChipButton key={c.id} selected={currency === c.id} onClick={() => resetPage(setCurrency)(c.id)}>
              {t(c.label)}
            </AdminChipButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[12px] font-semibold text-sam-muted">{t("ads_console_c2_filter_type")}</span>
          <AdminChipButton selected={type === "all"} onClick={() => resetPage(setType)("all")}>
            {t("ads_console_c2_filter_all")}
          </AdminChipButton>
          {AD_PAYMENT_TYPES.map((ty) => (
            <AdminChipButton key={ty} selected={type === ty} onClick={() => resetPage(setType)(ty)}>
              {t(C2_PAY_TYPE_LABEL[ty])}
            </AdminChipButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-[12px] font-semibold text-sam-muted">{t("ads_console_c2_filter_period")}</span>
          <input type="date" className={DATE_FIELD} value={from} onChange={(e) => resetPage(setFrom)(e.target.value)} aria-label={t("ads_console_c2_filter_from")} />
          <span className="text-sam-muted">~</span>
          <input type="date" className={DATE_FIELD} value={to} onChange={(e) => resetPage(setTo)(e.target.value)} aria-label={t("ads_console_c2_filter_to")} />
        </div>
      </div>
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
        <div className="overflow-x-auto rounded-ui-rect border border-sam-border bg-sam-surface">
          <table className="w-full min-w-[52rem] border-collapse text-left text-[13px]" data-ads-console-payments-table="1">
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_time")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_currency")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_type")}</th>
                <th className="px-3 py-2 text-right font-semibold">{t("ads_console_c2_col_amount")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_advertiser")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_ad")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-sam-border" data-ads-console-payment-row={r.type}>
                  <td className="px-3 py-2 text-[12px] text-sam-muted">{formatAdminManilaDateTime(r.at)}</td>
                  <td className="px-3 py-2">
                    {r.currency === "POINT" ? t("ads_console_c2_currency_point") : t("ads_console_c2_currency_cash")}
                  </td>
                  <td className="px-3 py-2">{t(C2_PAY_TYPE_LABEL[r.type])}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-sam-fg">
                    {r.signedAmount < 0 ? "−" : r.signedAmount > 0 ? "+" : ""}
                    {formatAdMoney(r.currency, r.signedAmount)}
                  </td>
                  <td className="px-3 py-2">
                    <Link href={adPaymentSubjectHref(r)} className="text-sam-fg underline">
                      {r.subjectName || t(r.subjectType === "member" ? "ads_console_c2_adv_unnamed" : "ads_console_c2_store_unnamed")}
                    </Link>
                    <p className="text-[12px] text-sam-muted">
                      {t(r.subjectType === "member" ? "ads_console_c2_payments_point_history" : "ads_console_c2_payments_cash_history")}
                    </p>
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
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={Math.min(data.total, 2000)}
          onPageChange={setPage}
          onSizeChange={(s) => {
            setSize(s);
            setPage(1);
          }}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}

"use client";

import { formatFinanceAmount } from "@/lib/finance/presentation";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { giftRecognitionStateKey } from "@/lib/gift-certificate/admin-gift-audit-labels";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { buildAdminGiftOpsHref } from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { Sam } from "@/lib/ui/css-vars";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminGiftRailPayoutForm } from "@/components/admin/gift/panels/AdminGiftRailPayoutForm";
import { AdminGiftListSearch } from "@/components/admin/gift/panels/AdminGiftListSearch";
import { buildAdminGiftListQuery } from "@/lib/gift-certificate/admin-gift-list-page";
import { ADMIN_LIST_QUERY_DEFAULT_SIZE, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type RevenueSummary = {
  pendingGross: number;
  pendingPlatformFee: number;
  pendingMerchantNet: number;
  recognizedGross: number;
  recognizedPlatformFee: number;
  recognizedMerchantNet: number;
  outstandingGiftValue: number;
  details?: Array<{
    storeName: string;
    publicGiftNumber: string;
    giftScope?: "STORE" | "PLATFORM";
    instanceId: string;
    orderNo: string | null;
    orderId: string;
    gross: number;
    platformFee: number;
    merchantNet: number;
    recognitionState: string;
    recognizedAt: string | null;
    orderStatus: string | null;
  }>;
};

type StoreRow = {
  storeId: string;
  storeName: string;
  ownerLabel: string;
  redeemedGross: number;
  pendingMerchantNet: number;
  recognizedMerchantNet: number;
  availableRevenue: number;
  cashOutHold: number;
  cashOutRequested: number;
  cashOutPaid: number;
  storeCashConversionPending: number;
  storeCashConverted: number;
  storeCashBalance: number;
  openRecoveryAmount: number;
};

type StoreDetail = StoreRow & {
  adminValue: Record<string, number>;
  ownerValue: Record<string, number>;
  parityOk: boolean;
};

function kpi(label: string, value: number, testId: string) {
  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-admin-gift-kpi={testId}>
      <p className="text-xs text-sam-muted">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums">{formatAdminPhp(value)}</p>
    </div>
  );
}

export function AdminGiftRevenuePanel({ storeId }: { storeId: string }) {
  const { safeT, language } = useI18n();
  const [summary, setSummary] = useState<RevenueSummary | null>(null);
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [detail, setDetail] = useState<StoreDetail | null>(null);
  const [state, setState] = useState<"loading" | "error" | "empty" | "data">("loading");
  /** 수익 상세 서버 페이지 (R7) — 전체 건수는 서버 total. */
  const [detailPage, setDetailPage] = useState(1);
  const [detailSize, setDetailSize] = useState<AdminListPageSize>(ADMIN_LIST_QUERY_DEFAULT_SIZE);
  const [detailTotal, setDetailTotal] = useState(0);
  /** 매장별 금액 서버 쪽 넘김·검색 (플랫폼 감사 v3 §3-4 — 예전 앞 100곳만) */
  const [storeQ, setStoreQ] = useState("");
  const [storePage, setStorePage] = useState(1);
  /** 매장별 금액은 서버가 쪽 크기 20 으로 고정 (매장마다 질의 9번) — 크기 고르기 없음 */
  const storeSize: AdminListPageSize = 20;
  const [storeTotal, setStoreTotal] = useState(0);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const offset = (detailPage - 1) * detailSize;
      const [revRes, storesRes, detailRes] = await Promise.all([
        fetch(`/api/admin/gift-certificates/revenue?detail=1&limit=${detailSize}&offset=${offset}`, {
          credentials: "include",
          cache: "no-store",
        }),
        fetch(`/api/admin/gift-certificates/stores?${buildAdminGiftListQuery({ page: storePage, size: storeSize, q: storeQ })}`, {
          credentials: "include",
          cache: "no-store",
        }),
        storeId
          ? fetch(`/api/admin/gift-certificates/stores?storeId=${encodeURIComponent(storeId)}`, {
              credentials: "include",
              cache: "no-store",
            })
          : Promise.resolve(null),
      ]);
      const revJson = (await revRes.json()) as { ok?: boolean; total?: number } & Partial<RevenueSummary>;
      const storesJson = (await storesRes.json()) as { ok?: boolean; stores?: StoreRow[]; total?: number };
      if (!revRes.ok || !revJson.ok || !storesRes.ok || !storesJson.ok) {
        setState("error");
        return;
      }
      setSummary({
        pendingGross: Math.trunc(Number(revJson.pendingGross) || 0),
        pendingPlatformFee: Math.trunc(Number(revJson.pendingPlatformFee) || 0),
        pendingMerchantNet: Math.trunc(Number(revJson.pendingMerchantNet) || 0),
        recognizedGross: Math.trunc(Number(revJson.recognizedGross) || 0),
        recognizedPlatformFee: Math.trunc(Number(revJson.recognizedPlatformFee) || 0),
        recognizedMerchantNet: Math.trunc(Number(revJson.recognizedMerchantNet) || 0),
        outstandingGiftValue: Math.trunc(Number(revJson.outstandingGiftValue) || 0),
        details: revJson.details ?? [],
      });
      setDetailTotal(Math.max(0, Math.trunc(Number(revJson.total) || 0)));
      setStores(storesJson.stores ?? []);
      setStoreTotal(typeof storesJson.total === "number" ? storesJson.total : (storesJson.stores ?? []).length);
      if (detailRes) {
        const dJson = (await detailRes.json()) as { ok?: boolean; store?: StoreDetail };
        setDetail(dJson.ok && dJson.store ? dJson.store : null);
      } else {
        setDetail(null);
      }
      setState((storesJson.stores ?? []).length === 0 && !(revJson.details ?? []).length ? "empty" : "data");
    } catch {
      setState("error");
    }
  }, [storeId, detailPage, detailSize, storePage, storeSize, storeQ]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6" data-admin-gift-revenue-ops="1">
      {state === "loading" ? <p className="text-sm text-sam-muted">…</p> : null}
      {state === "error" ? (
        <div className="space-y-2">
          <p className="text-sm text-sam-danger">
            {safeT("gift_ops_rev_error")}
          </p>
          <AdminActionButton type="button" variant="secondary" onClick={() => void load()}>
            {adminCta("refresh", language !== "en")}
          </AdminActionButton>
        </div>
      ) : null}

      {summary ? (
        <>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-sam-muted">{safeT("gift_ops_h_pending")}</h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {kpi(safeT("gift_ops_kpi_pending_gross"), summary.pendingGross, "pending-gross")}
              {kpi(safeT("gift_ops_kpi_pending_fee"), summary.pendingPlatformFee, "pending-fee")}
              {kpi(safeT("gift_ops_kpi_pending_net"), summary.pendingMerchantNet, "pending-net")}
            </div>
          </section>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-sam-muted">{safeT("gift_ops_h_recognized")}</h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {kpi(safeT("gift_ops_kpi_recognized_gross"), summary.recognizedGross, "rec-gross")}
              {kpi(safeT("gift_ops_kpi_recognized_fee"), summary.recognizedPlatformFee, "rec-fee")}
              {kpi(safeT("gift_ops_kpi_recognized_net"), summary.recognizedMerchantNet, "rec-net")}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {kpi(safeT("gift_ops_kpi_outstanding"), summary.outstandingGiftValue, "outstanding")}
            </div>
            <p className="text-xs text-sam-muted">
              {safeT("gift_ops_rev_note")}
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">
              {safeT("gift_ops_rev_rows")}
            </h2>
            {(summary.details ?? []).length === 0 ? (
              <p className="text-sm text-sam-muted">—</p>
            ) : (
              <AdminManagementTableViewport frame="none">
                <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-sam-border text-xs text-sam-muted">
                      <th className="px-2 py-2">{safeT("gift_ops_h_type")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_field_store")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_gift_no")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_order")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_gross")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_fee")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_net")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_revenue_state")}</th>
                      <th className="px-2 py-2">{safeT("gift_ops_h_recognized_at")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summary.details ?? []).map((r, i) => (
                      <tr key={`${r.orderId}-${i}`} className="border-b border-sam-border/60">
                        <td className="px-2 py-2 text-xs">
                          {r.giftScope === "PLATFORM" ? "DIBAY" : safeT("gift_ops_scope_store_short")}
                        </td>
                        <td className="px-2 py-2">{r.storeName}</td>
                        <td className="px-2 py-2 font-mono text-xs">{r.publicGiftNumber || "—"}</td>
                        <td className="px-2 py-2">{r.orderNo || formatAdminShortId(r.orderId)}</td>
                        <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.gross)}</td>
                        <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.platformFee)}</td>
                        <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.merchantNet)}</td>
                        <td className="px-2 py-2">{safeT(giftRecognitionStateKey(r.recognitionState))}</td>
                        <td className="px-2 py-2 text-xs text-sam-muted">
                          {r.recognizedAt ? formatAdminManilaDateTime(r.recognizedAt) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            )}
            <AdminPagination
              ko={language !== "en"}
              page={detailPage}
              size={detailSize}
              total={detailTotal}
              onPageChange={setDetailPage}
              onSizeChange={(size) => {
                setDetailSize(size);
                setDetailPage(1);
              }}
              disabled={state === "loading"}
            />
          </section>
        </>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">
          {safeT("gift_ops_store_settle")}
        </h2>
        <AdminGiftListSearch
          ko={language !== "en"}
          value={storeQ}
          placeholder={safeT("gift_ops_history_search_ph")}
          onSubmit={(next) => {
            setStorePage(1);
            setStoreQ(next);
          }}
        />
        {state === "empty" ? (
          <p className="text-sm text-sam-muted">
            {safeT("gift_ops_store_empty")}
          </p>
        ) : null}
        <AdminManagementTableViewport frame="none">
          <table className="w-full min-w-[1100px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-sam-border text-xs text-sam-muted">
                <th className="px-2 py-2">{safeT("gift_ops_field_store")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_owner")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_gross")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_pending_net")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_recognized_net")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_available")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_cash_out")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_converted")}</th>
                <th className="px-2 py-2">{safeT("gift_ops_h_recovery")}</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {stores.map((s) => (
                <tr key={s.storeId} className="border-b border-sam-border/60" data-store-id={s.storeId}>
                  <td className="px-2 py-2 font-semibold">{s.storeName || "—"}</td>
                  <td className="px-2 py-2">{s.ownerLabel || "—"}</td>
                  <td className="px-2 py-2 tabular-nums">{formatAdminPhp(s.redeemedGross)}</td>
                  <td className="px-2 py-2 tabular-nums">{formatAdminPhp(s.pendingMerchantNet)}</td>
                  <td className="px-2 py-2 tabular-nums">{formatAdminPhp(s.recognizedMerchantNet)}</td>
                  <td className="px-2 py-2 tabular-nums">{formatAdminPhp(s.availableRevenue)}</td>
                  <td className="px-2 py-2 text-xs">
                    {formatAdminPhp(s.cashOutRequested)} / {formatAdminPhp(s.cashOutPaid)}
                  </td>
                  <td className="px-2 py-2 text-xs">
                    {formatFinanceAmount({ wallet: "CASH", amount: s.storeCashConversionPending })} /{" "}
                    {formatFinanceAmount({ wallet: "CASH", amount: s.storeCashBalance })}
                  </td>
                  <td className="px-2 py-2 tabular-nums">{formatAdminPhp(s.openRecoveryAmount)}</td>
                  <td className="px-2 py-2">
                    <Link
                      href={buildAdminGiftOpsHref({
                        tab: "settlement",
                        extra: { storeId: s.storeId },
                      })}
                      className={`${Sam.btn.secondary} inline-flex min-h-[36px] items-center px-3 text-xs`}
                    >
                      {safeT("gift_ops_cta_store")}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
        {stores.length > 0 ? (
          <AdminPagination
            ko={language !== "en"}
            page={storePage}
            size={storeSize}
            total={storeTotal}
            onPageChange={setStorePage}
          />
        ) : null}
      </section>

      {detail ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-admin-gift-store-parity="1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              {detail.storeName} · {detail.ownerLabel}
            </h3>
            <Link href={buildAdminGiftOpsHref({ tab: "settlement" })} className={`${Sam.btn.secondary} min-h-[36px] px-3 text-sm`}>
              {safeT("gift_ops_close_detail")}
            </Link>
          </div>
          <p className={`text-sm font-semibold ${detail.parityOk ? "text-sam-success" : "text-sam-danger"}`}>
            {detail.parityOk
              ? safeT("gift_ops_parity_ok")
              : safeT("gift_ops_parity_fail")}
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <h4 className="text-xs font-semibold text-sam-muted">{safeT("gift_ops_h_admin_view")}</h4>
              <ul className="mt-1 space-y-1 text-sm tabular-nums">
                {Object.entries(detail.adminValue).map(([k, v]) => (
                  <li key={k}>
                    {k}: {formatAdminPhp(v)}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold text-sam-muted">{safeT("gift_ops_h_owner_view")}</h4>
              <ul className="mt-1 space-y-1 text-sm tabular-nums">
                {Object.entries(detail.ownerValue).map(([k, v]) => (
                  <li key={k}>
                    {k}: {formatAdminPhp(v)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <AdminGiftRailPayoutForm storeId={detail.storeId} onPaid={() => void load()} />
          <details className="text-xs text-sam-muted">
            <summary>
              {safeT("gift_ops_technical")}
            </summary>
            <p className="mt-1 break-all font-mono">{detail.storeId}</p>
          </details>
        </section>
      ) : null}
    </div>
  );
}

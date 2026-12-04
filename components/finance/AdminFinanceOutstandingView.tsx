"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { financeOrderHref, financeStoreHref, parseFinanceFilters } from "@/lib/finance/routes";
import { formatFinanceAmount } from "@/lib/finance/presentation";
import { MemberOpsListBody } from "@/components/admin/member-ops/MemberOpsListBody";
import { useMemberOpsPagedFetch } from "@/lib/admin/member-ops-list/use-member-ops-paged-fetch";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminFinancePeriodSums } from "@/components/finance/AdminFinancePeriodSums";
import {
  obligationStatusLabel,
  outstandingSumCells,
  readOutstandingSums,
} from "@/lib/finance/admin-finance-period-sums";

/**
 * 정산-6 (DUP-5 · DIPICK 감사 v2 2026-12-02): 같은 표(`store_sale_fee_obligations`)의 기준 화면 = DIPICK 「수수료 내역·검토」.
 * 매장별 미납 = `tab=cash`(그 화면 「미납」 카드가 여는 탭) · 미납 주문 = `tab=ledger&state=outstanding`.
 * 둘 다 `store_id` 로 매장 한 곳만 거른다 (AdminStoreCommissionLedgerPage 가 읽는 주소 조건 그대로).
 */
export function dipickCommissionHref(view: "cash" | "unpaid_orders" | "store", storeId?: string | null): string {
  const qs = new URLSearchParams();
  if (view === "cash") qs.set("tab", "cash");
  if (view === "unpaid_orders") {
    qs.set("tab", "ledger");
    qs.set("state", "outstanding");
  }
  const sid = (storeId ?? "").trim();
  if (sid) qs.set("store_id", sid);
  const q = qs.toString();
  return q ? `/admin/store-settlements?${q}` : "/admin/store-settlements";
}

const FIELD =
  "h-10 rounded-ui-rect border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] px-2.5 text-[16px] text-[var(--admin-console-fg)]";
const LABEL = "flex flex-col gap-1 text-[12px] font-medium text-[var(--admin-console-muted)]";

type ObligationRow = {
  id: string;
  store_id: string;
  store_name?: string | null;
  order_id: string;
  /** 부과 수수료 (원래) — 옛 행은 null 일 수 있다. */
  original_fee_due_minor?: number | null;
  /** Fee Due = 순수수료 (환급·미납 취소 뒤). */
  fee_due_minor: number;
  fee_paid_minor: number;
  fee_outstanding_minor: number;
  status: string;
  created_at: string;
};

/**
 * Fee / outstanding operational list.
 * Columns map to canonical obligation fields only — no invented aggregates.
 */
export function AdminFinanceOutstandingView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const sp = useSearchParams();
  const filters = useMemo(() => parseFinanceFilters(new URLSearchParams(sp.toString())), [sp]);
  /** 쪽·크기 + 매장 조건(`storeId` — API 가 받는 유일한 조건, 진입 링크 키 그대로)을 주소에. 서버 페이지 + 총 건수. */
  const lq = useAdminListQuery<"storeId">({ extras: ["storeId"] });
  /** 매장 ID 입력 — 「조회」/Enter 때 적용. 주소가 바뀌면 다시 맞춘다. */
  const [storeDraft, setStoreDraft] = useState({ key: lq.query.extras.storeId, value: lq.query.extras.storeId });
  let storeInput = storeDraft;
  if (storeDraft.key !== lq.query.extras.storeId) {
    storeInput = { key: lq.query.extras.storeId, value: lq.query.extras.storeId };
    setStoreDraft(storeInput);
  }
  const apiQs = useMemo(() => {
    const qs = new URLSearchParams(lq.apiQueryString);
    if (filters.storeId) qs.set("storeId", filters.storeId);
    return qs.toString();
  }, [lq.apiQueryString, filters.storeId]);
  const list = useMemberOpsPagedFetch<ObligationRow>(`/api/admin/finance/outstanding?${apiQs}`, "rows", lq.refreshKey);
  const rows = list.rows;
  /** C-1 — 같은 조건 전체 합계(쪽과 무관). 조회 중·실패 때는 숨긴다(이전 매장 값이 보이지 않게). */
  const sums = !list.loading && !list.error ? readOutstandingSums(list.json?.sums) : null;

  return (
    <div className="space-y-4" data-admin-finance-outstanding="1">
      <FinanceAdminNav ko={ko} />
      <h2 className="text-[16px] font-semibold text-sam-fg">{t("admin_finance_fees_outstanding")}</h2>
      <p className="sam-text-helper text-sam-muted">
        {t("admin_finance_row_opens_ordermoneychain_store_name_comes")}
      </p>
      <p className="sam-text-helper text-sam-muted" data-admin-finance-fee-due-is-net="1">
        {t("admin_fin_cons_fee_due_is_net")}
      </p>
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2"
        data-admin-finance-outstanding-dipick-link="1"
      >
        <span className="sam-text-helper text-sam-muted">{t("admin_dipick_v2_fin_outstanding_canonical_note")}</span>
        <Link
          href={dipickCommissionHref("cash", filters.storeId)}
          className="sam-text-helper font-semibold text-signature underline underline-offset-2"
        >
          {t("admin_dipick_v2_fin_open_dipick_unpaid_stores")}
        </Link>
        <Link
          href={dipickCommissionHref("unpaid_orders", filters.storeId)}
          className="sam-text-helper font-semibold text-signature underline underline-offset-2"
        >
          {t("admin_dipick_v2_fin_open_dipick_unpaid_orders")}
        </Link>
      </div>
      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={() => lq.setExtra("storeId", storeInput.value.trim())}
        onReset={lq.reset}
        pending={list.loading}
        showPeriod={false}
        showSearch={false}
      >
        <label className={LABEL}>
          {t("admin_finance_store_id_empty_all_open")}
          <input
            className={`${FIELD} min-w-[14rem]`}
            value={storeInput.value}
            onChange={(e) => setStoreDraft({ ...storeInput, value: e.target.value })}
            name="storeId"
          />
        </label>
      </AdminFilterBar>
      {sums ? (
        <AdminFinancePeriodSums
          ko={ko}
          title={t("admin_finance_totals")}
          range={null}
          basis={
            // 어드민 감사 5단계 G4: 목록·합계 = 수수료 내역의 「미납」 상태 하나 (매장 지정도 그 매장의 미납만)
            filters.storeId
              ? t("admin_s5a_finance_outstanding_of_this_store")
              : t("admin_finance_all_stores_open")
          }
          cells={outstandingSumCells(sums, ko)}
        />
      ) : null}
      <MemberOpsListBody
        ko={ko}
        loading={list.loading}
        loaded={list.loaded}
        error={list.error}
        onRetry={lq.refresh}
        rowCount={rows.length}
        total={list.total}
        page={lq.query.page}
        size={lq.query.size}
        onPageChange={lq.setPage}
        onSizeChange={lq.setSize}
        emptyMessage={t("admin_finance_no_outstanding_fees")}
      >
      <AdminManagementTableViewport>
        <table className="w-full min-w-[62rem] text-left sam-text-body-secondary">
          <thead className="border-b border-sam-border sam-text-xxs text-sam-muted">
            <tr>
              <th className="px-3 py-2">{t("admin_finance_date")}</th>
              <th className="px-3 py-2">{t("admin_biz_ops_th_store")}</th>
              <th className="px-3 py-2">{t("finance_order")}</th>
              <th className="px-3 py-2 text-right">{t("fee_relief_charged_fee")}</th>
              <th className="px-3 py-2 text-right">{t("admin_finance_fee_due")}</th>
              <th className="px-3 py-2 text-right">{t("admin_finance_cash_paid")}</th>
              <th className="px-3 py-2 text-right">{t("admin_finance_outstanding_created")}</th>
              <th className="px-3 py-2 text-right">{t("admin_finance_collected")}</th>
              <th className="px-3 py-2 text-right">{t("admin_finance_remaining")}</th>
              <th className="px-3 py-2">{t("admin_biz_label_status")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sam-border-soft">
            {rows.map((r) => {
              const orderHref = financeOrderHref(r.order_id, { ...filters, storeId: r.store_id });
              const storeHref = financeStoreHref(r.store_id, filters);
              // Canonical mapping: due / paid / remaining.
              // F-2 (Owner 「관리자 회계 용어 변경 금지」) — R8-f 에서 지운 「Outstanding Created」(= Fee Due)·
              // 「Outstanding Collected」(= Cash Paid) 두 열 복원. Created ≈ due (initial obligation).
              // R7-b — Cash(센타보) = 소수점 2자리.
              const due = r.fee_due_minor;
              // S1 — 부과 = 원래 부과(`original_fee_due_minor`). 없는 옛 행은 「—」 (Fee Due 로 대신하지 않음).
              const charged = r.original_fee_due_minor ?? null;
              const paid = r.fee_paid_minor;
              const remaining = r.fee_outstanding_minor;
              return (
                <tr
                  key={r.id}
                  className="cursor-pointer hover:bg-sam-app"
                  tabIndex={0}
                  role="link"
                  onClick={() => router.push(orderHref)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      router.push(orderHref);
                    }
                  }}
                  data-finance-outstanding-row={r.id}
                >
                  <td className="px-3 py-2 sam-text-xxs whitespace-nowrap">
                    {r.created_at ? formatAdminManilaDateTime(r.created_at) : "—"}
                  </td>
                  <td className="px-3 py-2">
                    <Link
                      href={storeHref}
                      className="font-semibold text-signature hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="block">{r.store_name || t("admin_biz_ops_th_store")}</span>
                      <span className="block font-mono text-[12px] text-sam-muted">
                        {r.store_id.slice(0, 8)}…
                      </span>
                    </Link>
                    <Link
                      href={dipickCommissionHref("store", r.store_id)}
                      className="mt-0.5 block text-[12px] text-signature underline underline-offset-2"
                      onClick={(e) => e.stopPropagation()}
                      data-finance-outstanding-dipick-store={r.store_id}
                    >
                      {t("admin_dipick_v2_fin_row_store_commission")}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <Link
                      href={orderHref}
                      className="font-semibold text-signature hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {r.order_id.slice(0, 8)}…
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {charged == null ? "—" : formatFinanceAmount({ wallet: "CASH", amount: charged, isMinor: true })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatFinanceAmount({ wallet: "CASH", amount: due, isMinor: true })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatFinanceAmount({ wallet: "CASH", amount: paid, isMinor: true })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatFinanceAmount({ wallet: "CASH", amount: due, isMinor: true })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatFinanceAmount({ wallet: "CASH", amount: paid, isMinor: true })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {formatFinanceAmount({ wallet: "CASH", amount: remaining, isMinor: true })}
                  </td>
                  <td className="px-3 py-2">{obligationStatusLabel(r.status, ko)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </AdminManagementTableViewport>
      </MemberOpsListBody>
    </div>
  );
}

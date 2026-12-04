"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CurrencyBadge } from "@/components/currency/CurrencyBadge";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminFormSheet, AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { financeStoreHref } from "@/lib/finance/routes";
import { financeStatusLabel, formatFinanceAmount } from "@/lib/finance/presentation";
import { coinWithdrawalStatusDisplay, financeLabelText } from "@/lib/finance/finance-display-labels";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import { AdminTechId, formatAdminShortIdEllipsis } from "@/components/admin/ui/AdminTechId";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { MemberOpsListBody } from "@/components/admin/member-ops/MemberOpsListBody";
import { useMemberOpsPagedFetch } from "@/lib/admin/member-ops-list/use-member-ops-paged-fetch";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { AdminRequestPeriodSummaryLine } from "@/components/admin/finance/AdminRequestPeriodSummaryLine";
import type { AdminRequestPeriodSummary } from "@/lib/admin/finance/admin-request-period-summary";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";

type WithdrawalRow = {
  id: string;
  store_id: string;
  owner_user_id?: string | null;
  amount: number;
  status: string;
  destination_type: string;
  account_name: string;
  account_number?: string | null;
  bank_name?: string | null;
  source_kind?: string | null;
  created_at: string;
  paid_at?: string | null;
  paid_by?: string | null;
  /** 처리 관리자 닉네임 (API) */
  admin_actor_name?: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  approved_by?: string | null;
  rejection_reason?: string | null;
  payout_reference?: string | null;
  store_name?: string | null;
  /** H-11 — 사장님 표시 이름 (profiles). 없으면 null → 짧은 번호 표시. */
  owner_name?: string | null;
};

type PendingAct = {
  requestId: string;
  action: "reject" | "mark_paid";
  amount: number;
  /** mark_paid: 요청 행의 지급 수단(gcash/bank) — RPC p_payout_method */
  payoutMethod?: string;
  /** 송금 대상 (매장 · 수단 · 계좌번호 · 예금주) — 지급 화면에서 다시 확인 */
  payee?: string;
};

const WITHDRAWAL_STATUSES = ["REQUESTED", "PAID", "REJECTED"] as const;

/**
 * Coin withdrawal ops list — reject | mark_paid only (no approve invent).
 * R7: 상태 조건은 주소(`?status=`)에 남고, 서버 페이지(limit/offset + 총 건수). 예전 100건 고정 상한 제거.
 */
export function AdminCoinWithdrawalsPanel() {
  /** 재감사 v2 §4-1·1-4: 지급·반려 = 돈 처리 → 재무 키 (서버 `requireAdminMoneyAction` 과 같은 판정) — 없으면 버튼을 끄고 이유를 보인다 */
  const moneyGuard = useAdminWriteGuard(ADMIN_MONEY_ACTION_ROUTE);
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const searchParams = useSearchParams();
  const focusRequestId = (searchParams.get("coinWithdrawalRequestId") ?? "").trim();
  const lq = useAdminListQuery({ statuses: WITHDRAWAL_STATUSES });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PendingAct | null>(null);
  const apiQs = useMemo(() => {
    const qs = new URLSearchParams(lq.apiQueryString);
    if (!qs.get("status")) qs.set("status", "all");
    // Support deep-link may target a decided row — 서버가 `focus` 로 함께 돌려준다.
    if (focusRequestId) qs.set("focusId", focusRequestId);
    return qs.toString();
  }, [lq.apiQueryString, focusRequestId]);
  // H-10 — 기간(from/to, 신청 시각) 전체 합계를 서버에서 함께 계산.
  // P-5 — `summary=1` 은 처음·기간 변경·새로고침(다시 시도·처리 후 재조회) 때만. 쪽·상태만 바뀌면 목록만 요청한다.
  const list = useMemberOpsPagedFetch<WithdrawalRow>(`/api/admin/coin-withdrawals?${apiQs}`, "requests", lq.refreshKey, {
    once: { key: `${lq.query.from}\u0000${lq.query.to}`, query: "summary=1" },
  });
  const loading = list.loading;
  const rows = useMemo(() => {
    const focus = (list.json?.focus ?? null) as WithdrawalRow | null;
    if (!focus) return list.rows;
    return [focus, ...list.rows.filter((r) => r.id !== focus.id)];
  }, [list.rows, list.json]);
  const load = list.reload;
  /** R8-g — 합계를 다시 받는 중·실패 시 이전 조건의 기간 합계를 남기지 않는다. 쪽 이동 중에는 받은 합계를 그대로 둔다. */
  const periodSummary =
    list.oncePending || list.error
      ? null
      : ((list.onceJson?.periodSummary ?? null) as AdminRequestPeriodSummary | null);

  useEffect(() => {
    if (!focusRequestId || loading) return;
    const el = document.querySelector(
      `[data-finance-withdrawal-row="${CSS.escape(focusRequestId)}"]`
    );
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [focusRequestId, loading, rows]);

  const act = async (
    requestId: string,
    action: "reject" | "mark_paid",
    reason: string,
    payout?: { method: string; reference: string }
  ) => {
    if (action === "mark_paid" && (!payout?.reference.trim() || !payout?.method.trim())) {
      setError(
        safeT("admin_api_err_payout_reference_required")
      );
      return;
    }
    setBusyId(requestId);
    setError("");
    try {
      const res = await fetch("/api/admin/coin-withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "mark_paid" && payout
            ? {
                action,
                requestId,
                payoutMethod: payout.method.trim(),
                payoutReference: payout.reference.trim(),
                reason,
              }
            : { action, requestId, reason }
        ),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        if (json.error === "payout_reference_required") {
          setError(
            safeT("admin_api_err_payout_reference_required")
          );
          return;
        }
        setError(
          safeT("admin_store_finance_withdrawals_action_failed")
        );
        return;
      }
      setPending(null);
      emitAdminQueueChanged("coin_withdrawals");
      load();
    } catch {
      setError(
        safeT("common_network_error")
      );
    } finally {
      setBusyId(null);
    }
  };

  /** 출금 반려 = reject(L2): 확인 + 사유 → API `reason` → 감사 기록. */
  const askReject = async (requestId: string, amount: number, who: string) => {
    const c = await confirmAdminAction({
      level: adminActionLevel("reject"),
      ko,
      title: t("admin_finance_reject_this_withdrawal"),
      description: t("admin_finance_reject_withdrawal_desc", { who, amount: formatAdminNumber(amount) }),
      confirmLabel: t("admin_finance_reject_withdrawal"),
      destructive: true,
    });
    if (!c.ok || !c.reason) return;
    await act(requestId, "reject", c.reason);
  };

  /**
   * 출금 지급 완료 = payout(L2). 지급 참조번호는 폼 대화상자(아래)에서 받고,
   * 이어서 확인 + 사유를 받아 함께 API 로 보낸다 (감사 기록에 사유 저장).
   */
  const askMarkPaid = async (target: PendingAct, reference: string) => {
    setPending(null);
    const c = await confirmAdminAction({
      level: adminActionLevel("payout"),
      ko,
      title: t("admin_finance_mark_this_withdrawal_as_paid"),
      description: t("admin_finance_mark_paid_desc", {
        amount: formatAdminNumber(target.amount),
        reference: reference.trim(),
      }),
      confirmLabel: t("admin_finance_mark_paid"),
    });
    if (!c.ok || !c.reason) return;
    await act(target.requestId, "mark_paid", c.reason, {
      method: target.payoutMethod ?? "",
      reference,
    });
  };

  return (
    <section className="space-y-3" data-admin-coin-withdrawals-panel="1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CurrencyBadge currency="coin" />
          <h2 className="text-[16px] font-semibold text-sam-fg">
            {safeT("admin_store_finance_withdrawals")}
          </h2>
        </div>
      </div>
      <AdminFilterBar
        ko={ko}
        requireCompletePeriod
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        pending={loading}
        showSearch={false}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          options: [
            { value: "REQUESTED", label: t("admin_finance_requested") },
            { value: "PAID", label: t("admin_finance_paid") },
            { value: "REJECTED", label: t("admin_biz_log_reject") },
          ],
        }}
      />
      <AdminRequestPeriodSummaryLine
        ko={ko}
        summary={periodSummary}
        formatAmount={(n) => formatFinanceAmount({ wallet: "COIN", amount: n })}
        approvedLabel={catalogPair("admin_stores_settlements_payout_paid")}
      />
      <p className="sam-text-helper text-sam-muted">
        {t("admin_finance_send_the_payout_first_then_mark")}
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-2 text-[14px] text-sam-fg"
        >
          {error}
        </p>
      ) : null}
      <MemberOpsListBody
        ko={ko}
        loading={loading}
        loaded={list.loaded}
        error={list.error}
        onRetry={lq.refresh}
        rowCount={rows.length}
        total={list.total}
        page={lq.query.page}
        size={lq.query.size}
        onPageChange={lq.setPage}
        onSizeChange={lq.setSize}
        isFiltered={lq.isFiltered}
        onReset={lq.reset}
        emptyMessage={safeT("admin_store_finance_withdrawals_empty")}
      >
        <AdminManagementTableViewport>
          <table className="w-full min-w-[56rem] text-left sam-text-body-secondary">
            <thead className="border-b border-sam-border sam-text-xxs text-sam-muted">
              <tr>
                <th className="px-3 py-2">{t("admin_finance_requested_pht")}</th>
                <th className="px-3 py-2">{t("admin_biz_ops_th_store")}</th>
                <th className="px-3 py-2">{t("admin_finance_owner")}</th>
                <th className="px-3 py-2 text-right">{t("admin_finance_coin")}</th>
                <th className="px-3 py-2">{t("admin_finance_payout_account")}</th>
                <th className="px-3 py-2">{t("admin_biz_label_status")}</th>
                <th className="px-3 py-2">{t("admin_finance_processed_pht")}</th>
                <th className="px-3 py-2">{t("admin_finance_processed_by")}</th>
                <th className="px-3 py-2">{t("admin_finance_request_id")}</th>
                <th className="px-3 py-2">{t("admin_finance_actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sam-border-soft">
              {rows.map((r) => {
                // 송금에 필요한 수단·은행·계좌번호·예금주를 모두 표시 (실기 2026-11-03: 계좌번호가 목록에 없었음)
                const payoutLabel = [
                  r.destination_type === "gcash" ? "GCash" : r.bank_name || t("admin_finance_bank_transfer"),
                  r.account_number || "—",
                  r.account_name,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const adminActor = r.paid_by || r.rejected_by || r.approved_by || null;
                return (
                  <tr
                    key={r.id}
                    data-finance-withdrawal-row={r.id}
                    data-finance-withdrawal-focus={
                      focusRequestId && r.id === focusRequestId ? "1" : undefined
                    }
                    className={
                      focusRequestId && r.id === focusRequestId
                        ? "bg-[var(--currency-coin-bg)]"
                        : undefined
                    }
                  >
                    <td className="px-3 py-2 sam-text-xxs whitespace-nowrap">
                      {r.created_at ? formatAdminManilaDateTime(r.created_at) : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={financeStoreHref(r.store_id)}
                        className="font-semibold text-signature hover:underline"
                      >
                        {r.store_name || formatAdminShortIdEllipsis(r.store_id)}
                      </Link>
                    </td>
                    <td className="px-3 py-2" data-finance-withdrawal-owner="1">
                      {r.owner_name ? (
                        <>
                          <span className="font-semibold text-sam-fg">{r.owner_name}</span>
                          <span className="block font-mono sam-text-xxs text-sam-muted">
                            <AdminTechId id={r.owner_user_id} />
                          </span>
                        </>
                      ) : (
                        <span className="font-mono text-[12px]">
                          <AdminTechId id={r.owner_user_id} />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {formatFinanceAmount({ wallet: "COIN", amount: r.amount })}
                    </td>
                    <td className="px-3 py-2 sam-text-xxs">{payoutLabel}</td>
                    <td className="px-3 py-2">
                      {(() => {
                        const st = coinWithdrawalStatusDisplay(r.status);
                        return st ? financeLabelText(st, ko) : financeStatusLabel(r.status, ko);
                      })()}
                      {String(r.status).toUpperCase() === "REJECTED" && r.rejection_reason ? (
                        <span className="block sam-text-xxs text-sam-muted">
                          {t("admin_finance_reason")}: {r.rejection_reason}
                        </span>
                      ) : null}
                      {String(r.status).toUpperCase() === "PAID" && r.payout_reference ? (
                        <span className="block sam-text-xxs text-sam-muted">
                          {t("admin_finance_ref")}: {r.payout_reference}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 sam-text-xxs">
                      {r.paid_at
                        ? formatAdminManilaDateTime(r.paid_at)
                        : r.rejected_at
                          ? formatAdminManilaDateTime(r.rejected_at)
                          : "—"}
                    </td>
                    <td className="px-3 py-2 text-[12px]" data-finance-withdrawal-admin-actor="1">
                      {r.admin_actor_name ? (
                        <>
                          <span className="font-semibold text-sam-fg">{r.admin_actor_name}</span>
                          <span className="block font-mono sam-text-xxs text-sam-muted">
                            <AdminTechId id={adminActor} />
                          </span>
                        </>
                      ) : (
                        <span className="font-mono">
                          <AdminTechId id={adminActor} />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px]"><AdminTechId id={r.id} /></td>
                    <td className="px-3 py-2">
                      {String(r.status).toUpperCase() === "REQUESTED" ? (
                        <div className="flex flex-wrap gap-2">
                          <AdminActionButton
                            variant="secondary"
                            size="sm"
                            {...moneyGuard.buttonProps}
                            disabled={busyId === r.id || moneyGuard.buttonProps.disabled}
                            onClick={() =>
                              moneyGuard.allowed &&
                              void askReject(
                                r.id,
                                r.amount,
                                `${r.store_name || formatAdminShortIdEllipsis(r.store_id)} · ${payoutLabel}`
                              )
                            }
                            data-finance-cta="reject-withdrawal"
                          >
                            {adminCta("reject", ko)}
                          </AdminActionButton>
                          <AdminActionButton
                            variant="secondary"
                            size="sm"
                            {...moneyGuard.buttonProps}
                            disabled={busyId === r.id || moneyGuard.buttonProps.disabled}
                            onClick={() =>
                              moneyGuard.allowed &&
                              setPending({
                                requestId: r.id,
                                action: "mark_paid",
                                amount: r.amount,
                                payoutMethod: r.destination_type,
                                payee: `${r.store_name || formatAdminShortIdEllipsis(r.store_id)} · ${payoutLabel}`,
                              })
                            }
                            data-finance-cta="mark-withdrawal-paid"
                          >
                            {t("admin_finance_mark_paid_2")}
                          </AdminActionButton>
                        </div>
                      ) : (
                        <span className="sam-text-xxs text-sam-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      </MemberOpsListBody>


      {pending ? (
        <PayoutReferenceSheet
          amount={pending.amount}
          payoutMethod={pending.payoutMethod}
          payee={pending.payee}
          busy={busyId === pending.requestId}
          onCancel={() => setPending(null)}
          onContinue={(reference) => void askMarkPaid(pending, reference)}
        />
      ) : null}
    </section>
  );
}

/**
 * 지급 완료 입력 폼 — 지급 참조번호(필수)만 받는다. 실행 확인 + 사유는 이어서 `confirmAdminAction`(payout L2).
 */
function PayoutReferenceSheet({
  amount,
  payoutMethod,
  payee,
  busy,
  onCancel,
  onContinue,
}: {
  amount: number;
  payoutMethod?: string;
  payee?: string;
  busy: boolean;
  onCancel: () => void;
  onContinue: (reference: string) => void;
}) {
  const { t } = useI18n();
  const [reference, setReference] = useState("");
  const ready = reference.trim().length > 0;
  const methodLabel = payoutMethod === "gcash" ? "GCash" : t("admin_finance_bank_transfer");
  return (
    <AdminFormSheet
      title={t("admin_finance_mark_withdrawal_paid")}
      subtitle={`${payee ? `${payee} · ` : ""}${t("admin_finance_mark_paid_sheet_subtitle", { amount: formatAdminNumber(amount) })}`}
      onClose={busy ? () => undefined : onCancel}
      dismissible={!busy}
      maxWidthClass="max-w-md"
      footer={
        <AdminFormSheetSaveBar
          onCancel={onCancel}
          saving={busy}
          saveDisabled={!ready}
          saveLabel={t("admin_finance_mark_paid")}
          onSave={() => onContinue(reference.trim())}
          saveData={{ "data-finance-payout-reference-continue": "1" }}
        />
      }
    >
      <label className="block space-y-1 text-[13px] text-sam-fg">
        <span className="font-medium">
          {t("admin_finance_payout_reference_label", { method: methodLabel })}
        </span>
        <input
          required
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder={t("admin_finance_transaction_id_transfer_note_etc")}
          className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[14px] text-sam-fg"
          data-finance-payout-reference-input="mark_paid"
        />
      </label>
    </AdminFormSheet>
  );
}

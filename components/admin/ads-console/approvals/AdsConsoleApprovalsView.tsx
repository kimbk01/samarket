"use client";

/**
 * 광고·배너 › 승인 대기 (설계 plan.html v3 §4 · §5-1 「승인 대기」 줄 · 시안 8-3).
 * 승인이 필요한 광고 전부를 한 목록에: 피드 배너 회원 신청 · DIPICK 배너·매장 홍보 · 매장 팝업 · 검토 요청된 팝업/당겨서 새로고침.
 * 목록에서 바로 승인 · 반려(사유 필수) · 수정 요청 — 누르기 전에 돈 움직임(보류 해제 / 차감 확정 / Cash 전액 환불)을 보여 준다.
 * 읽기 = 기존 원장 `/api/admin/ads-control-plane?status=pending` · 조치 = `POST /api/admin/ads-console/action` (impl-spec §3).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AdsActionItem } from "@/lib/admin/ads-control-plane/types";
import {
  approvalActionBody,
  approvalReasonRequired,
  toApprovalRows,
  type ApprovalAction,
  type ApprovalRow,
} from "@/lib/admin/ads-console/c2/approval-rows";
import { formatAdMoney, type ApprovalMoneyEffect } from "@/lib/admin/ads-console/c2/ad-money";
import { C2_ADVERTISER_CLASS_LABEL, c2KindLabelKey, c2LedgerDomainLabelKey } from "@/lib/admin/ads-console/c2/labels";
import type { MessageKey } from "@/lib/i18n/messages";

const APPROVE_EFFECT_KEY: Record<ApprovalMoneyEffect, MessageKey> = {
  point_capture: "ads_console_c2_money_approve_point_capture",
  point_release: "ads_console_c2_money_none",
  cash_refund_full: "ads_console_c2_money_none",
  already_paid: "ads_console_c2_money_approve_already_paid",
  cash_capture: "ads_console_c2_money_approve_cash_capture",
  none: "ads_console_c2_money_none",
};
const REJECT_EFFECT_KEY: Record<ApprovalMoneyEffect, MessageKey> = {
  point_capture: "ads_console_c2_money_none",
  point_release: "ads_console_c2_money_reject_point_release",
  cash_refund_full: "ads_console_c2_money_reject_cash_refund",
  already_paid: "ads_console_c2_money_none",
  cash_capture: "ads_console_c2_money_none",
  none: "ads_console_c2_money_none",
};

type Pending = { row: ApprovalRow; action: ApprovalAction } | null;

export function AdsConsoleApprovalsView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [items, setItems] = useState<AdsActionItem[] | null>(null);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ads-control-plane?mode=all&status=pending&limit=100", {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        plane?: { applications?: AdsActionItem[] };
        applications?: AdsActionItem[];
      };
      if (!res.ok || j.ok === false) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        setItems(null);
        return;
      }
      setItems(j.plane?.applications ?? j.applications ?? []);
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (items ? toApprovalRows(items) : []), [items]);

  const moneyLine = (row: ApprovalRow, action: ApprovalAction): string => {
    if (action === "request_changes") return t("ads_console_c2_money_request_changes");
    const effect = action === "approve" ? row.money.approve : row.money.reject;
    const key = action === "approve" ? APPROVE_EFFECT_KEY[effect] : REJECT_EFFECT_KEY[effect];
    if (key !== "ads_console_c2_money_none" && row.money.amount == null) return t("ads_console_c2_money_unknown");
    return t(key, { amount: formatAdMoney(row.money.currency, row.money.amount) });
  };

  /** 확인 엔진 하나(`confirmAdminAction`) — 다른 어드민 화면과 같은 확인 단계·사유 규칙 */
  const ask = async (row: ApprovalRow, action: ApprovalAction) => {
    if (busy) return;
    const confirmed = await confirmAdminAction({
      ko,
      action: action === "approve" ? "approve" : "reject",
      destructive: action === "reject",
      title: t(dialogTitleKey[action]),
      description: moneyLine(row, action),
      confirmLabel: t(actionLabelKey[action]),
      reasonPlaceholder:
        action === "request_changes" ? t("ads_console_c2_reason_request_changes") : t("ads_console_c2_reason_reject"),
    });
    if (!confirmed.ok) return;
    const reason = (confirmed.reason ?? "").trim();
    if (approvalReasonRequired(action) && !reason) {
      setResult({ ok: false, code: "reason_required" });
      return;
    }
    await submit({ row, action }, reason);
  };

  const submit = async (target: NonNullable<Pending>, reason: string) => {
    if (busy) return;
    const pending = target;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/ads-console/action", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(approvalActionBody(pending.row, pending.action, reason)),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || j.ok === false) {
        setResult({ ok: false, code: j.error ?? (res.status === 404 ? "not_found" : "action_failed") });
      } else {
        setResult({ ok: true, message: t("ads_console_c2_done") });
        emitAdminQueueChanged();
        await load();
      }
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  const dialogTitleKey: Record<ApprovalAction, MessageKey> = {
    approve: "ads_console_c2_confirm_approve",
    reject: "ads_console_c2_confirm_reject",
    request_changes: "ads_console_c2_confirm_request_changes",
  };
  const actionLabelKey: Record<ApprovalAction, MessageKey> = {
    approve: "ads_console_c2_btn_approve",
    reject: "ads_console_c2_btn_reject",
    request_changes: "ads_console_c2_btn_request_changes",
  };

  return (
    <div className="space-y-4 p-4" data-ads-console-approvals="1">
      <AdminPageHeader titleKey="ads_console_c2_approvals_title" descriptionKey="ads_console_c2_approvals_desc" />
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loading && !items ? (
        <AdminLoadingState ko={ko} />
      ) : error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_console_c2_approvals_empty")} />
      ) : (
        <div className="overflow-x-auto rounded-ui-rect border border-sam-border bg-sam-surface">
          <table className="w-full min-w-[60rem] border-collapse text-left text-[13px]" data-ads-console-approvals-table="1">
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_advertiser_class")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_advertiser")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_kind_place")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_period")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_requested_at")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_money")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={`${row.kind}:${row.id}`}
                  className="border-t border-sam-border align-top"
                  data-ads-console-approval-row={row.kind}
                >
                  <td className="px-3 py-2">{t(C2_ADVERTISER_CLASS_LABEL[row.advertiserClass])}</td>
                  <td className="px-3 py-2 text-sam-fg">
                    {row.advertiserClass === "operator"
                      ? t("ads_console_c2_adv_operator_name")
                      : row.advertiserName || t("ads_console_c2_adv_unnamed")}
                  </td>
                  <td className="px-3 py-2">
                    <Link href={row.detailHref} className="font-semibold text-sam-fg underline">
                      {row.title || t(c2KindLabelKey(row.kind))}
                    </Link>
                    <p className="text-[12px] text-sam-muted">
                      {t(c2KindLabelKey(row.kind))} · {t(c2LedgerDomainLabelKey(row.ledgerDomain))}
                      {row.locationTargetName ? ` · ${row.locationTargetName}` : ""}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-[12px] text-sam-muted">
                    {row.startAt || row.endAt
                      ? `${formatAdminManilaDateTime(row.startAt)} ~ ${formatAdminManilaDateTime(row.endAt)}`
                      : t("ads_console_c2_period_from_approval")}
                  </td>
                  <td className="px-3 py-2 text-[12px] text-sam-muted">{formatAdminManilaDateTime(row.requestedAt)}</td>
                  <td className="px-3 py-2 text-[12px]" data-ads-console-approval-money="1">
                    <p className="font-semibold text-sam-fg">
                      {row.money.currency === "NONE" ? t("ads_console_c2_free") : formatAdMoney(row.money.currency, row.money.amount)}
                    </p>
                    <p className="text-sam-muted">{moneyLine(row, "approve")}</p>
                    <p className="text-sam-muted">{moneyLine(row, "reject")}</p>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {(["approve", "reject", "request_changes"] as const).map((a) => (
                        <AdminActionButton
                          key={a}
                          size="sm"
                          variant={a === "approve" ? "primary" : a === "reject" ? "danger" : "secondary"}
                          disabled={busy}
                          onClick={() => void ask(row, a)}
                          data-ads-console-approval-action={a}
                        >
                          {t(actionLabelKey[a])}
                        </AdminActionButton>
                      ))}
                      <AdminActionLink href={row.detailHref} size="sm" variant="ghost">
                        {t("ads_console_c2_btn_detail")}
                      </AdminActionLink>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

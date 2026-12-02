"use client";

/**
 * 감면 상세 (시안 C) — 규칙 머리(기간·사유·변경 기록) · 이 감면 전체 다섯 숫자 · 매장별 표(합계 행).
 * 행 → 그 매장 정산 원장 「감면 내역만」. CTA: 진행 중 = [끝 시각 변경]·[중지](위험·사유·2단계),
 * 예정 = [끝 시각 변경]·[감면 취소], 끝남·중지·취소 = 없음. revision 이 다르면(409) 다시 덮어쓰지 않는다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { feeReliefSystemReason } from "@/lib/stores/fee-relief/fee-relief-contract";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { DibayDialog } from "@/components/ui/dibay-overlay";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import {
  feeReliefName,
  formatReliefEndInclusive,
  formatReliefInstant,
  formatReliefWindow,
  manilaEndDayToExclusiveIso,
  type FeeReliefLogEntry,
  type FeeReliefSummary,
  type FeeReliefUpdateAction,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  RELIEF_LOG_KEY,
  ReliefKpiGrid,
  ReliefStatusChip,
  reliefAsOfTime,
  reliefKindLabel,
  reliefLedgerHref,
  reliefMinusMoney,
  reliefMoney,
  reliefScopeLabel,
  type ReliefCategoryOption,
  type ReliefRuleRow,
  type ReliefTopicOption,
} from "./fee-relief-ui";
import { adminFeeReliefErrorKey } from "./admin-fee-relief-error";

type DetailResponse = {
  ok: boolean;
  error?: string;
  viewer?: { canEdit?: boolean };
  asOf?: string;
  rule?: ReliefRuleRow;
  logs?: Array<FeeReliefLogEntry & { actorName?: string | null }>;
  summary?: FeeReliefSummary | null;
  summaryError?: string | null;
};

const inputCls = "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-sm text-sam-fg";

export function AdminFeeReliefDetail({
  id,
  categories,
  topics,
  canEdit,
  onBack,
}: {
  id: string;
  categories: readonly ReliefCategoryOption[];
  topics: readonly ReliefTopicOption[];
  canEdit: boolean;
  onBack: () => void;
}) {
  const { t, language } = useI18n();
  /** 시스템 사유(이관·자동 처리)는 문구로, 관리자가 쓴 사유는 그대로 */
  const reasonText = (reason: string): string => {
    const sys = feeReliefSystemReason(reason);
    return sys ? t(sys.key, sys.vars) : reason;
  };
  const lang = language === "en" ? "en" : "ko";
  const router = useRouter();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<FeeReliefUpdateAction | null>(null);
  const [newEndDay, setNewEndDay] = useState("");
  const [reason, setReason] = useState("");
  const [stopArmed, setStopArmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<{ code: string; signedPromiseEnd?: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/fee-reliefs/${encodeURIComponent(id)}`, { cache: "no-store" });
      const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as DetailResponse;
      if (!json.ok || !json.rule) {
        setLoadError(json.error ?? "load_failed");
        return;
      }
      setData(json);
    } catch {
      setLoadError("network");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const openMode = (m: FeeReliefUpdateAction) => {
    setMode(m);
    setReason("");
    setNewEndDay("");
    setStopArmed(false);
    setActionError(null);
    setNotice(null);
  };
  const closeMode = () => {
    if (busyRef.current) return;
    setMode(null);
    setStopArmed(false);
  };

  const rule = data?.rule ?? null;
  const writable = canEdit && data?.viewer?.canEdit === true;

  const submit = async () => {
    if (!rule || !mode || busyRef.current) return;
    if (mode === "stop" && !stopArmed) {
      setStopArmed(true);
      return;
    }
    busyRef.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/fee-reliefs/${encodeURIComponent(rule.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: rule.revision,
          action: mode,
          newEndDay: mode === "change_end" ? newEndDay : null,
          reason: reason.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as {
        ok: boolean;
        error?: string;
        signedPromiseEnd?: string | null;
      };
      if (!json.ok) {
        setActionError({ code: json.error ?? "server_error", signedPromiseEnd: json.signedPromiseEnd ?? null });
        setStopArmed(false);
        // 409: 다른 관리자가 먼저 바꿈 — 다시 저장하지 않고 최신 상태만 읽는다
        if (res.status === 409) void load();
        return;
      }
      setMode(null);
      setStopArmed(false);
      setNotice(t("admin_fee_relief_saved"));
      await load();
    } catch {
      // 최종 감사 T-8: 연결 실패는 「잘못된 입력」 이 아니다.
      setActionError({ code: "network" });
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const reasonOk = reason.trim().length >= 2;
  const newEndIso = newEndDay ? manilaEndDayToExclusiveIso(newEndDay) : null;
  const submitDisabled = !reasonOk || (mode === "change_end" && !newEndIso);
  const errorText = actionError
    ? `${t(adminFeeReliefErrorKey(actionError.code === "super_admin_only" ? "forbidden" : actionError.code))}${
        actionError.signedPromiseEnd
          ? ` · ${t("admin_fee_relief_signed_promise", { date: formatReliefEndInclusive(actionError.signedPromiseEnd) })}`
          : ""
      }`
    : null;

  const byStore = data?.summary?.byStore ?? [];
  const totals = data?.summary?.totals ?? null;

  return (
    <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-fee-relief-tab="detail">
      <AdminActionButton variant="ghost" size="sm" className="!px-0" onClick={onBack}>
        {t("admin_fee_relief_back_to_list")}
      </AdminActionButton>

      {loadError && !rule ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
          <span>
            {loadError === "load_failed" || loadError.startsWith("http_")
              ? t("admin_fee_relief_load_failed")
              : t(adminFeeReliefErrorKey(loadError))}
          </span>
          <AdminActionButton variant="secondary" size="sm" onClick={() => void load()}>
            {t("admin_fee_relief_retry")}
          </AdminActionButton>
        </div>
      ) : null}

      {loading && !rule ? <p className="py-6 text-center text-sm text-sam-muted">{t("admin_fee_relief_preview_loading")}</p> : null}

      {rule ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-sam-fg">
                {feeReliefName(rule, lang)}
                <ReliefStatusChip status={rule.status} t={t} />
                {rule.isLaunchPromise ? (
                  <span className="rounded-ui-rect bg-sam-success-soft px-1.5 py-0.5 sam-text-xxs font-semibold text-sam-success">
                    {t("admin_fee_relief_launch_badge")}
                  </span>
                ) : null}
              </h2>
              <p className="sam-text-helper text-sam-muted">
                {reliefKindLabel(t, rule)} · {reliefScopeLabel(t, rule, categories, topics)}
              </p>
              <p className="sam-text-helper font-semibold text-sam-fg" data-fee-relief-window="1">
                {t("fee_relief_card_window", { window: formatReliefWindow(rule.startsAt, rule.endsAt) })}
              </p>
              {rule.reason ? <p className="sam-text-helper text-sam-muted">{t("admin_fee_relief_reason_line", { reason: reasonText(rule.reason) })}</p> : null}
            </div>
            {writable && (rule.status === "active" || rule.status === "scheduled") ? (
              <div className="flex flex-wrap gap-2">
                <AdminActionButton variant="secondary" onClick={() => openMode("change_end")}>
                  {t("admin_fee_relief_cta_change_end")}
                </AdminActionButton>
                {rule.status === "active" ? (
                  <AdminActionButton variant="danger" onClick={() => openMode("stop")}>
                    {t("admin_fee_relief_cta_stop")}
                  </AdminActionButton>
                ) : (
                  <AdminActionButton variant="danger" onClick={() => openMode("cancel")}>
                    {t("admin_fee_relief_cta_cancel_rule")}
                  </AdminActionButton>
                )}
              </div>
            ) : null}
          </div>

          {notice ? (
            <p className="rounded-ui-rect bg-sam-success-soft px-3 py-2 sam-text-helper text-sam-success" role="status">
              {notice}
            </p>
          ) : null}
          {errorText && !mode ? (
            <p className="rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
              {errorText}
            </p>
          ) : null}

          <p className="flex flex-wrap items-center gap-x-3 sam-text-xxs text-sam-muted">
            <span>{t("admin_fee_relief_whole_title")}</span>
            {data?.asOf ? <span>{t("admin_fee_relief_as_of", { time: reliefAsOfTime(data.asOf) })}</span> : null}
          </p>
          <ReliefKpiGrid t={t} totals={totals} whole />

          {data?.summaryError ? (
            <div
              className="flex flex-wrap items-center gap-2 rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger"
              role="alert"
              data-fee-relief-summary-error="1"
            >
              <span>{t(adminFeeReliefErrorKey(data.summaryError))}</span>
              <AdminActionButton variant="secondary" size="sm" onClick={() => void load()}>
                {t("admin_fee_relief_retry")}
              </AdminActionButton>
            </div>
          ) : byStore.length === 0 ? (
            <p className="py-4 text-center text-sm text-sam-muted">{t("admin_fee_relief_no_orders")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-left sam-text-body-secondary">
                <thead className="border-b border-sam-border-soft bg-sam-app text-sam-muted">
                  <tr>
                    <th className="px-3 py-2">{t("admin_fee_relief_th_store")}</th>
                    <th className="px-3 py-2">{t("admin_fee_relief_th_category")}</th>
                    <th className="px-3 py-2 text-right">{t("admin_fee_relief_th_orders")}</th>
                    <th className="px-3 py-2 text-right">{t("fee_relief_standard_fee")}</th>
                    <th className="px-3 py-2 text-right">{t("fee_relief_charged_fee")}</th>
                    <th className="px-3 py-2 text-right">{t("fee_relief_amount")}</th>
                    <th className="px-3 py-2 text-right">{t("fee_relief_voided")}</th>
                    <th className="px-3 py-2 text-right">{t("fee_relief_net")}</th>
                  </tr>
                </thead>
                <tbody>
                  {byStore.map((s) => {
                    const href = reliefLedgerHref(s.storeId);
                    return (
                      <tr
                        key={s.storeId}
                        className="cursor-pointer border-b border-sam-border-soft hover:bg-sam-surface-muted"
                        onClick={() => router.push(href)}
                        data-fee-relief-store-row={s.storeId}
                      >
                        <td className="px-3 py-2">
                          <a
                            href={href}
                            className="font-semibold text-sam-fg hover:underline"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              router.push(href);
                            }}
                          >
                            {s.storeName || formatAdminShortId(s.storeId)}
                          </a>
                        </td>
                        <td className="px-3 py-2">{(lang === "en" ? s.categoryNameEn || s.categoryName : s.categoryName || s.categoryNameEn) ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAdminNumber(s.count)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(s.standardFeeMinor)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(s.feeChargedMinor)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(s.reliefMinor)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {reliefMinusMoney(s.reliefVoidedMinor)}
                          {s.reliefVoidedCount > 0 ? ` ${t("admin_fee_relief_voided_count", { n: s.reliefVoidedCount })}` : ""}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{reliefMoney(s.netReliefMinor)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                {totals ? (
                  <tfoot className="bg-sam-app font-semibold">
                    <tr>
                      <td className="px-3 py-2">{t("admin_fee_relief_total_row", { n: totals.storeCount })}</td>
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2 text-right tabular-nums">{formatAdminNumber(totals.count)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(totals.standardFeeMinor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(totals.feeChargedMinor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{reliefMoney(totals.reliefMinor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {reliefMinusMoney(totals.reliefVoidedMinor)}
                        {totals.reliefVoidedCount > 0 ? ` ${t("admin_fee_relief_voided_count", { n: totals.reliefVoidedCount })}` : ""}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-sam-success">{reliefMoney(totals.netReliefMinor)}</td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
              <p className="mt-1 sam-text-helper text-sam-muted" data-fee-relief-store-link-note="1">
                {t("admin_fee_relief_store_link_note")}
              </p>
            </div>
          )}
          <p className="sam-text-xxs text-sam-muted">{t("admin_fee_relief_store_row_hint")}</p>
          <p className="rounded-ui-rect bg-sam-info-soft px-3 py-2 sam-text-xxs text-sam-fg">{t("admin_fee_relief_detail_info")}</p>

          <div>
            <h3 className="mb-1.5 text-sm font-semibold text-sam-fg">{t("admin_fee_relief_logs_title")}</h3>
            {(data?.logs ?? []).length === 0 ? (
              <p className="sam-text-helper text-sam-muted">{t("admin_fee_relief_logs_empty")}</p>
            ) : (
              <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border" data-fee-relief-logs="1">
                {(data?.logs ?? []).map((l) => (
                  <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 sam-text-helper">
                    <span className="tabular-nums text-sam-muted">{formatReliefInstant(l.createdAt)}</span>
                    <span className="font-semibold text-sam-fg">{t(RELIEF_LOG_KEY[l.action] ?? "admin_fee_relief_log_create")}</span>
                    {l.action !== "create" && (l.beforeEndsAt || l.afterEndsAt) ? (
                      <span className="tabular-nums text-sam-fg">
                        {formatReliefEndInclusive(l.beforeEndsAt)} → {formatReliefEndInclusive(l.afterEndsAt)}
                      </span>
                    ) : null}
                    {l.actorName ? <span className="text-sam-muted">{l.actorName}</span> : null}
                    {l.reason ? <span className="text-sam-muted">{reasonText(l.reason)}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}

      {rule && mode ? (
        <DibayDialog
          open
          onClose={closeMode}
          dismissible={!submitting}
          title={
            mode === "change_end"
              ? t("admin_fee_relief_change_end_title")
              : mode === "stop"
                ? t("admin_fee_relief_stop_title")
                : t("admin_fee_relief_cancel_title")
          }
          description={
            mode === "change_end"
              ? t("admin_fee_relief_change_end_note")
              : mode === "stop"
                ? t("admin_fee_relief_stop_note")
                : t("admin_fee_relief_cancel_note")
          }
          actions={[
            { key: "back", label: t("admin_fee_relief_back"), roleTone: "secondary", onClick: closeMode, disabled: submitting },
            {
              key: "submit",
              label:
                mode === "stop"
                  ? stopArmed
                    ? t("admin_fee_relief_stop_submit_final")
                    : t("admin_fee_relief_stop_submit")
                  : mode === "cancel"
                    ? t("admin_fee_relief_cta_cancel_rule")
                    : t("admin_fee_relief_save"),
              roleTone: mode === "change_end" ? "primary" : "destructive",
              onClick: () => void submit(),
              disabled: submitDisabled,
              loading: submitting,
            },
          ]}
        >
          <div className="mt-3 space-y-3" data-fee-relief-action={mode}>
            <p className="sam-text-helper text-sam-muted">
              {feeReliefName(rule, lang)} · {t("fee_relief_card_window", { window: formatReliefWindow(rule.startsAt, rule.endsAt) })}
            </p>
            {mode === "change_end" ? (
              <label className="block">
                <span className="mb-1 block sam-text-helper font-semibold text-sam-fg">{t("admin_fee_relief_f_new_end")}</span>
                <input className={`${inputCls} w-auto`} type="date" value={newEndDay} onChange={(e) => setNewEndDay(e.target.value)} />
                {newEndIso ? (
                  <span className="mt-1 block sam-text-xxs text-sam-fg">
                    {t("fee_relief_card_window", { window: formatReliefWindow(rule.startsAt, newEndIso) })}
                  </span>
                ) : null}
              </label>
            ) : null}
            <label className="block">
              <span className="mb-1 block sam-text-helper font-semibold text-sam-fg">{t("admin_fee_relief_f_reason")}</span>
              <input
                className={inputCls}
                value={reason}
                maxLength={500}
                onChange={(e) => {
                  setReason(e.target.value);
                  setStopArmed(false);
                }}
              />
            </label>
            {mode === "stop" && stopArmed ? (
              <p className="rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper font-semibold text-sam-danger" role="alert">
                {t("admin_fee_relief_stop_again")}
              </p>
            ) : null}
            {errorText ? (
              <p className="rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
                {errorText}
              </p>
            ) : null}
          </div>
        </DibayDialog>
      ) : null}
    </section>
  );
}

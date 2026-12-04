"use client";

import { adminServerErrorCode } from "@/lib/admin/operator-ux/admin-server-error-code";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { businessCcBackToStoreHref } from "@/lib/admin-business/business-control-center-links";
import { parseAdminStoreReportFocusRequestId } from "@/lib/admin/admin-ops-deeplink";
import { ADMIN_OPS_RETURN_TO_PARAM, withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import { translateBy } from "@/lib/i18n/translate-by";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminModerationExtraSelect } from "@/components/admin/business/AdminModerationExtraSelect";
import {
  ADMIN_STORE_REPORT_REASONS,
  ADMIN_STORE_REPORT_STATUSES,
  adminStoreReportActionAllowed,
  type AdminStoreReportActionType,
} from "@/lib/admin-business/admin-store-moderation-list";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type Row = {
  id: string;
  reporter_user_id: string;
  reporter_label?: string | null;
  target_type: string;
  target_id: string;
  store_id: string;
  store_name: string;
  product_title: string | null;
  /** T-10: 리뷰 신고 — 리뷰 내용 앞부분·지금 상태 */
  review_excerpt?: string | null;
  review_status?: string | null;
  reason_type: string;
  message: string;
  status: string;
  action_type: string | null;
  action_memo: string | null;
  reviewed_at: string | null;
  created_at: string;
};

const REASON_LABELS: Record<string, MessageKey> = {
  spam: "admin_stores_report_reason_spam",
  fraud: "admin_stores_report_reason_fraud",
  illegal: "admin_stores_report_reason_illegal",
  harassment: "admin_stores_report_reason_harassment",
  misleading: "admin_stores_report_reason_misleading",
  other: "admin_stores_report_reason_other",
};

function reasonLabel(raw: string, ko: boolean): string {
  const hit = REASON_LABELS[String(raw ?? "").trim()];
  // 감사 v2 매장-11: 모르는 사유 = 신고 사유 「기타」 키 (정산 지급 방식 키를 빌려 쓰지 않는다)
  return translateBy(ko ? "ko" : "en", hit ?? "admin_stores_report_reason_other");
}

/**
 * 목록 조건 = 주소 (`store_id` 딥링크 · `status` · `q` · `from`/`to` · `reason` · `page` · `size`).
 * `status=open` = 관리자 처리 대기 카드가 여는 보기 (카드 숫자와 같은 조건 · 감사 2026-11-24).
 * 감사 v2 매장-8: 상태·기간·검색(매장·내용)·사유 거름.
 */
/** N-2 (DIPICK 최종 감사): 기본 상태 = 미처리(open) — 사이드바 숫자(미처리만)와 같은 목록. 「전체」 는 `status=` 로 남는다. */
const LIST_CONFIG = {
  extras: ["store_id", "reason"] as const,
  statuses: ADMIN_STORE_REPORT_STATUSES,
  defaults: { status: "open" },
};

/** 감사 v2 매장-9 · 최종 감사 T-10: 처리 = 기각 · 상품 차단(상품 신고) · 매장 정지(매장 신고) · 리뷰 숨김(리뷰 신고) */
type ReportDecision = "dismiss" | AdminStoreReportActionType;
const DECISION_COPY: Record<ReportDecision, { label: MessageKey; title: MessageKey; desc?: MessageKey; ok: MessageKey }> = {
  dismiss: {
    label: "admin_stores_reports_dismiss",
    title: "admin_stores_dismiss_this_report",
    ok: "admin_stores_report_dismissed",
  },
  block_product: {
    label: "admin_dipick_v2_report_action_block_product",
    title: "admin_dipick_v2_report_action_block_product_title",
    desc: "admin_dipick_v2_report_action_block_product_desc",
    ok: "admin_dipick_v2_report_action_block_product_ok",
  },
  suspend_store: {
    label: "admin_dipick_v2_report_action_suspend_store",
    title: "admin_dipick_v2_report_action_suspend_store_title",
    desc: "admin_dipick_v2_report_action_suspend_store_desc",
    ok: "admin_dipick_v2_report_action_suspend_store_ok",
  },
  hide_review: {
    label: "admin_dfb_report_action_hide_review",
    title: "admin_dfb_report_action_hide_review_title",
    desc: "admin_dfb_report_action_hide_review_desc",
    ok: "admin_dfb_report_action_hide_review_ok",
  },
};

/** 신고 대상 이름 — 모르는 대상은 「기타 신고」 (매장 신고로 잘못 보이지 않게). */
function reportTargetLabel(r: Row, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  if (r.target_type === "product") {
    return t("admin_stores_product_report", { product_title: r.product_title ? ` · ${r.product_title}` : "" });
  }
  if (r.target_type === "review") return t("admin_dfb_report_target_review");
  if (r.target_type === "store") return t("admin_stores_store_report");
  return t("admin_dfb_report_target_other");
}

const REPORT_ACTIONS: readonly AdminStoreReportActionType[] = ["block_product", "suspend_store", "hide_review"];

export function AdminStoreReportsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const searchParams = useSearchParams();
  const lq = useAdminListQuery(LIST_CONFIG);
  const storeIdFilter = lq.query.extras.store_id.trim();
  const openOnly = lq.query.status === "open";
  const apiQs = lq.apiQueryString;
  const [total, setTotal] = useState(0);
  const focusRequestId = parseAdminStoreReportFocusRequestId(searchParams);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string; message?: string } | null>(
    null
  );
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  // 재감사 D-2: 매장 상세에서 돌아올 때 지금 화면의 검색·거름·쪽 조건을 그대로 (store_id 만 남기던 결함)
  const spKey = (() => {
    const sp = new URLSearchParams(searchParams?.toString() ?? "");
    sp.delete(ADMIN_OPS_RETURN_TO_PARAM); // 매장 상세를 오갈 때 복귀 주소가 겹겹이 쌓이지 않게
    return sp.toString();
  })();
  const returnToHere = spKey ? `/admin/store-reports?${spKey}` : "/admin/store-reports";

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/store-reports?${apiQs}`, { credentials: "include" });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        // 실패해도 직전 목록은 지우지 않는다 (§8-5).
        // E-11: 서버 원인 코드(table_missing·supabase_unconfigured·forbidden…)를 그대로 둔다.
        setLoadError({ code: adminServerErrorCode(json, res.status), status: res.status });
        return;
      }
      setRows(json.reports ?? []);
      setTotal(Number(json.total) || 0);
    } catch {
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [apiQs]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey 는 같은 조건 다시 불러오기 포함
  }, [lq.refreshKey]);

  // 딥링크 강조 신고가 지금 쪽에 없으면 그 신고가 있는 쪽으로 한 번 옮긴다 (첫 쪽 밖 신고도 강조).
  const focusPagedRef = useRef<string | null>(null);
  useEffect(() => {
    const id = focusRequestId.trim();
    if (!id || loading || loadError || focusPagedRef.current === id) return;
    if (rows.some((r) => r.id === id)) {
      focusPagedRef.current = id;
      return;
    }
    focusPagedRef.current = id;
    const qs = new URLSearchParams({ focus_position: id });
    if (storeIdFilter) qs.set("store_id", storeIdFilter);
    if (lq.query.status) qs.set("status", lq.query.status);
    void fetch(`/api/admin/store-reports?${qs.toString()}`, { credentials: "include" })
      .then((res) => res.json().catch(() => null))
      .then((json: { ok?: boolean; position?: number | null } | null) => {
        if (!json?.ok || typeof json.position !== "number") return;
        const page = Math.floor(json.position / lq.query.size) + 1;
        if (page !== lq.query.page) lq.setPage(page);
      })
      .catch(() => undefined);
  }, [focusRequestId, rows, loading, loadError, storeIdFilter, lq]);

  useEffect(() => {
    const id = focusRequestId.trim();
    if (!id) return;
    const el = rowRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("ring-2", "ring-sam-warning");
      const timeoutId = window.setTimeout(() => {
        el.classList.remove("ring-2", "ring-sam-warning");
      }, 2500);
      return () => window.clearTimeout(timeoutId);
    }
  }, [focusRequestId, rows]);

  /** 기각 / 조치(상품 차단·매장 정지) — L2 (사유 = action_memo). 조치는 서버가 실제 동작을 실행한 뒤 신고를 종결한다. */
  async function patchStatus(r: Row, decision: ReportDecision) {
    const actioned = decision !== "dismiss";
    const copy = DECISION_COPY[decision];
    const confirmed = await confirmAdminAction({
      level: adminActionLevel(decision === "dismiss" ? "reject" : "sanction"),
      ko,
      title: t(copy.title),
      description: copy.desc ? t(copy.desc) : undefined,
      confirmLabel: t(copy.label),
      destructive: true,
    });
    if (!confirmed.ok) return;
    setBusyId(r.id);
    setResult(null);
    try {
      const res = await fetch(`/api/admin/store-reports/${encodeURIComponent(r.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: actioned ? "actioned" : "dismissed",
          action_memo: confirmed.reason,
          action_type: decision,
        }),
      });
      const json = await res.json().catch(() => null);
      if (json?.error === "action_failed_report_closed") {
        // E-9: 조치는 못 했는데 신고는 처리됨으로 남음 — 사실 그대로 알리고 목록을 다시 읽는다.
        setResult({ ok: false, code: "action_failed_report_closed", message: t("admin_dfb_report_action_failed_report_closed") });
        await load();
        return;
      }
      if (!json?.ok) {
        const code =
          json?.error === "product_deleted"
            ? "product_deleted"
            : res.status === 409 || json?.error === "not_open_or_missing"
            ? "status_changed"
            : res.status === 403
              ? typeof json?.error === "string" && json.error.startsWith("forbidden")
                ? json.error
                : "forbidden"
              : json?.error === "reason_required"
                ? "reason_required"
                : typeof json?.error === "string" && /^[a-z_]+$/.test(json.error)
                  ? json.error
                  : "action_failed";
        setResult({ ok: false, code });
        if (code === "status_changed") await load();
        return;
      }
      setResult({ ok: true, message: t(copy.ok) });
      await load();
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader title={t("admin_stores_store_reports")} />
      <p className="sam-text-body-secondary text-sam-muted">
        {t("admin_stores_review_store_and_product_reports_and")}
      </p>
      {storeIdFilter ? (
        <p className="sam-text-helper text-sam-muted">
          {t("admin_stores_filtered_to_one_store_3")}{" "}
          <Link href={businessCcBackToStoreHref(storeIdFilter)} className="text-signature hover:underline">
            {t("admin_stores_back_to_store")}
          </Link>
          {" · "}
          <Link href="/admin/store-reports" className="text-signature hover:underline">
            {t("admin_stores_show_all_reports")}
          </Link>
        </p>
      ) : null}
      {openOnly ? (
        <p className="sam-text-helper text-sam-muted" data-testid="admin-store-reports-open-only">
          {t("admin_queue_filter_waiting")}
          {" · "}
          <AdminActionButton variant="ghost" size="sm" onClick={() => lq.setStatus("")}>
            {t("admin_stores_show_all_reports")}
          </AdminActionButton>
        </p>
      ) : null}
      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        pending={loading}
        searchPlaceholder={t("admin_dipick_v2_moderation_search_store_content")}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          options: ADMIN_STORE_REPORT_STATUSES.map((v) => ({ value: v, label: adminStatusLabel("report", v, ko).label })),
        }}
      >
        <AdminModerationExtraSelect
          label={t("admin_dipick_v2_moderation_filter_reason")}
          allLabel={t("common_all")}
          value={lq.query.extras.reason}
          onChange={(v) => lq.setExtra("reason", v)}
          options={ADMIN_STORE_REPORT_REASONS.map((v) => ({ value: v, label: reasonLabel(v, ko) }))}
        />
      </AdminFilterBar>
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.status} onRetry={lq.refresh} />
      ) : null}
      {loading && rows.length === 0 ? (
        <AdminLoadingState ko={ko} />
      ) : rows.length === 0 ? (
        loadError ? null : (
          <AdminEmptyState
            ko={ko}
            message={lq.isFiltered ? undefined : t("admin_stores_no_reports")}
            onReset={lq.isFiltered ? lq.reset : undefined}
          />
        )
      ) : (
        <AdminManagementTableViewport className="px-3">
          {/* 표준 표 (§2.8 목록) — 열: 매장·대상·상태·사유·신고자·일시·내용·처리 */}
          <table className="w-full min-w-[64rem] border-collapse text-left sam-text-body-secondary" data-admin-store-reports-table="1">
            <thead>
              <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                <th className="py-2 pr-2 font-medium">{t("admin_stores_store_target")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_home_shelves_col_status")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_reason_reporter")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_created")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_message")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_action")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = adminStatusLabel("report", r.status, ko);
                const storeHref = withAdminReturnTo(
                  `${businessCcBackToStoreHref(r.store_id)}?tab=reports`,
                  returnToHere
                );
                const reviewSuspendHref = withAdminReturnTo(
                  `${businessCcBackToStoreHref(r.store_id)}?tab=basic`,
                  returnToHere
                );
                return (
                  <tr
                    key={r.id}
                    ref={(el) => {
                      rowRefs.current[r.id] = el;
                    }}
                    data-testid={focusRequestId === r.id ? "admin-store-report-focused" : undefined}
                    className="border-b border-sam-border/70 align-top"
                  >
                    <td className="py-2 pr-2 font-medium text-sam-fg">
                      {r.store_id ? (
                        <Link href={storeHref} className="hover:text-signature hover:underline">
                          {r.store_name || t("admin_stores_unnamed_store")}
                        </Link>
                      ) : (
                        r.store_name || t("admin_stores_unnamed_store")
                      )}
                      <span className="block text-[12px] font-normal text-sam-muted">{reportTargetLabel(r, t)}</span>
                      {r.target_type === "review" ? (
                        <span className="mt-1 block text-[12px] font-normal text-sam-fg" data-testid="admin-store-report-review">
                          {r.review_excerpt ? <span className="line-clamp-2 whitespace-pre-wrap">{r.review_excerpt}</span> : null}
                          {r.review_status === "hidden" ? (
                            <span className="block text-sam-muted">{t("admin_dfb_report_review_already_hidden")}</span>
                          ) : null}
                          {r.store_id ? (
                            <Link
                              href={`/admin/store-reviews?store_id=${encodeURIComponent(r.store_id)}`}
                              className="text-signature hover:underline"
                            >
                              {t("admin_dfb_report_view_review")}
                            </Link>
                          ) : null}
                        </span>
                      ) : null}
                      <AdminTechDetails ko={ko}>
                        <div>report_id: {r.id}</div>
                        <div>store_id: {r.store_id || "—"}</div>
                        <div>
                          target: {r.target_type} / {r.target_id}
                        </div>
                        <div>reporter_user_id: {r.reporter_user_id}</div>
                        <div>status: {r.status}</div>
                      </AdminTechDetails>
                    </td>
                    <td className="py-2 pr-2">
                      <AdminToneBadge tone={st.tone}>{st.label}</AdminToneBadge>
                    </td>
                    <td className="py-2 pr-2 text-[12px] text-sam-muted">
                      <div>{reasonLabel(r.reason_type, ko)}</div>
                      <div>
                        {r.reporter_user_id ? (
                          <Link
                            href={`/admin/users/${encodeURIComponent(r.reporter_user_id)}`}
                            className="hover:text-signature hover:underline"
                          >
                            {r.reporter_label || t("admin_stores_name_unavailable")}
                          </Link>
                        ) : (
                          r.reporter_label || t("admin_stores_name_unavailable")
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2 text-[12px] text-sam-muted">
                      {formatAdminDateTime(r.created_at, language)}
                    </td>
                    <td className="max-w-[20rem] py-2 pr-2">
                      <p className="whitespace-pre-wrap text-sam-fg">{r.message}</p>
                    </td>
                    <td className="py-2 pr-2">
                      {r.status !== "open" ? (
                        <p className="text-[12px] text-sam-muted">
                          {t("admin_stores_handled")}: {r.reviewed_at ? formatAdminDateTime(r.reviewed_at, language) : "—"}
                          {r.action_memo ? ` · ${r.action_memo}` : ""}
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {/* T-10: 조치는 대상에 맞는 것만 — 상품 차단(상품 신고) · 매장 정지(매장 신고) · 리뷰 숨김(리뷰 신고, 이미 숨김이면 없음) */}
                          {REPORT_ACTIONS.filter(
                            (a) =>
                              adminStoreReportActionAllowed(a, r.target_type) &&
                              !(a === "suspend_store" && !r.store_id) &&
                              !(a === "hide_review" && r.review_status === "hidden")
                          ).map((a) => (
                            <AdminActionButton
                              key={a}
                              variant="secondary"
                              size="sm"
                              disabled={busyId === r.id}
                              onClick={() => void patchStatus(r, a)}
                            >
                              {t(DECISION_COPY[a].label)}
                            </AdminActionButton>
                          ))}
                          <AdminActionButton variant="ghost" size="sm" disabled={busyId === r.id} onClick={() => void patchStatus(r, "dismiss")}>
                            {t("admin_stores_reports_dismiss")}
                          </AdminActionButton>
                        </div>
                      )}
                      {r.store_id ? (
                        <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
                          <Link href={storeHref} className="text-signature hover:underline">
                            {t("admin_stores_store_detail")}
                          </Link>
                          <Link href={reviewSuspendHref} className="text-signature hover:underline">
                            {t("admin_stores_review_suspension")}
                          </Link>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {rows.length > 0 ? (
        <AdminPagination
          ko={ko}
          page={lq.query.page}
          size={lq.query.size}
          total={total}
          onPageChange={lq.setPage}
          onSizeChange={lq.setSize}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}

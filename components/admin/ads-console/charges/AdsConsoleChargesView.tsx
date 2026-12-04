"use client";

/**
 * 광고·배너 › 충전 승인 (광고 설계 v4 6-10 · 7-18 · Owner 「권장안대로 승인」 2026-12-01).
 * 회원 포인트 · 매장 Cash 를 탭 2개, 같은 칸의 표 하나로: 신청 시각 · 신청자 · 금액 · 입금 증빙 · 상태 · 승인/반려(행).
 * 옛 화면 2개를 끼우던 것을 없애고, 처리는 기존 서버 경로 그대로 —
 *   포인트: `runPointChargeAction` → `PATCH /api/admin/point-charges/[id]` (승인 = 입금 확인 근거 · 반려 = 사유)
 *   Cash:   `POST /api/admin/business-cash-charges` { op, requestId, reason } (적립 · 반려 모두 사유)
 * 옛 주소(`/admin/point-charges`·`/admin/trade/point-charges`·`/admin/community/point-charges`·`/admin/delivery-ads/cash-charges`)는
 * 이 화면으로 넘긴다(`?charge=`·`?status=`·`?requestId=`·`?store_id=` 유지). 보류는 포인트 신청 상세 화면에서.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import type { PointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminTabs, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { ADMIN_WRITE_GUARD_PATHS } from "@/lib/admin/access/admin-write-guard-paths";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { resolveAdminApiErrorMessage } from "@/lib/admin/admin-api-error-i18n";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { runPointChargeAction } from "@/components/admin/points/point-charge-action-client";
import { pointPaymentMethodLabel } from "@/components/admin/points/admin-points-notifications-i18n";
import { ownerCashTopUpMethodLabel } from "@/lib/business/owner-form-request-key";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import type { PointChargeRequest, PointPaymentMethod } from "@/lib/types/point";
import type { MessageKey } from "@/lib/i18n/messages";
import { CommunityCsvExportButton, type CommunityCsvBuild } from "@/components/admin/community/kit/CommunityCsvExportButton";
import { adminCsvStamp, fetchAllAdminPages } from "@/lib/admin/ui-standard/admin-csv";
import {
  ADS_CONSOLE_PAGE_CLASS,
  AdsConsoleFilterPanel,
  useAdsConsoleUrlParams,
} from "@/components/admin/ads-console/AdsConsoleFilters";
import {
  CHARGE_ALL_VIEW_PER_SOURCE,
  CHARGE_STATUS_FILTERS,
  mergeChargeRowsByTime,
  type ChargeViewTab,
  chargeFocusApiUrl,
  chargeListApiUrl,
  chargeRowOfCash,
  chargeRowOfPoint,
  parseChargeStatusFilter,
  parseChargeTab,
  withFocusRowFirst,
  type CashChargeApiRow,
  type ChargeRow,
  type ChargeState,
  type ChargeStatusFilter,
  type ChargeTab,
} from "@/components/admin/ads-console/charges/charges-model";

/** 탭 쿼리 키 (옛 주소 넘김과 같은 이름) */
const TAB_PARAM = "charge";
const PAGE_SIZES: readonly AdminListPageSize[] = [20, 50, 100];

const STATUS_KEY: Record<ChargeStatusFilter, MessageKey> = {
  open: "ads_v4_f_charge_filter_open",
  approved: "ads_v4_f_charge_state_approved",
  rejected: "ads_v4_f_charge_state_rejected",
  all: "ads_console_filter_all",
};
const STATE_KEY: Record<ChargeState, MessageKey> = {
  open: "ads_v4_f_charge_state_open",
  approved: "ads_v4_f_charge_state_approved",
  rejected: "ads_v4_f_charge_state_rejected",
  cancelled: "ads_v4_f_charge_state_cancelled",
};
const STATE_TONE: Record<ChargeState, string> = {
  open: "text-sam-warning",
  approved: "text-sam-success",
  rejected: "text-sam-danger",
  cancelled: "text-sam-muted",
};

/**
 * 회원 포인트 범위판 (정보 공유 › 포인트 › 충전 신청 `/admin/community/point-charges` · 시안 §4-10).
 * 있으면: 회원 포인트 탭 고정(매장 Cash 탭 그리지 않음 · 주소 `?charge=` 무시) · 제목·설명 바꿈 · 상태 거름 = 처리 대기·승인·반려·보류
 * (포인트 API 의 기존 `on_hold`) · 행에 「보류」(기존 `runPointChargeAction` hold) · 상세 링크 = `detailHrefBase/[id]` · CSV 내보내기.
 * 없으면 공통 화면 동작 그대로.
 */
export type AdsConsoleChargesPointScope = {
  titleKey: MessageKey;
  descriptionKey: MessageKey;
  /** 포인트 신청 상세 주소 앞부분 (예: `/admin/community/point-charges`) */
  detailHrefBase: string;
  /** 위에 보일 안내 (범위 한계 등) */
  notice?: ReactNode;
  /** 서비스 범위 — 목록·딥링크·CSV·처리 API 에 `scope` 로 붙여 서버가 그 서비스 충전만 보이고 처리 (정보 공유 5단계 B) */
  serviceScope?: PointChargeAdminScope;
};

type ScopedStatus = ChargeStatusFilter | "on_hold";
/** 범위판 상태 탭 (시안 §4-10: 처리 대기 · 승인 · 반려 · 보류) */
const SCOPED_STATUS_FILTERS: readonly ScopedStatus[] = ["open", "approved", "rejected", "on_hold"];
const SCOPED_STATUS_KEY: Record<ScopedStatus, MessageKey> = { ...STATUS_KEY, on_hold: "point_status_on_hold" };

export function AdsConsoleChargesView({ pointScope }: { pointScope?: AdsConsoleChargesPointScope } = {}) {
  return (
    <Suspense fallback={null}>
      <ChargesInner pointScope={pointScope} />
    </Suspense>
  );
}

type ListState = { rows: ChargeRow[]; total: number; overflow?: ChargeTab[] };

function ChargesInner({ pointScope }: { pointScope?: AdsConsoleChargesPointScope }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const { sp, setParams } = useAdsConsoleUrlParams();
  const viewTab: ChargeViewTab = pointScope ? "point" : parseChargeTab(sp.get(TAB_PARAM));
  /** 한 표 탭(포인트·Cash)일 때의 표 — 「전체」 탭은 두 표를 함께 읽는다 */
  const tab: ChargeTab = viewTab === "cash" ? "cash" : "point";
  const allView = viewTab === "all";
  const status: ScopedStatus =
    pointScope && sp.get("status") === "on_hold" ? "on_hold" : parseChargeStatusFilter(sp.get("status"));
  const statusFilters: readonly ScopedStatus[] = pointScope ? SCOPED_STATUS_FILTERS : CHARGE_STATUS_FILTERS;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const sizeParam = Number(sp.get("size")) as AdminListPageSize;
  const size: AdminListPageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : 50;
  const requestId = (sp.get("requestId") ?? "").trim() || null;
  const storeId = viewTab === "cash" ? (sp.get("store_id") ?? "").trim() || null : null;
  const serviceScope = pointScope?.serviceScope ?? null;

  // 권한은 옛 화면과 같은 판정 (포인트 = point · Cash = business) — 서버 가드는 각 API 그대로
  const pointAction = useAdminRouteAction("/admin/point-charges");
  const cashAction = useAdminRouteAction("/admin/delivery-ads/cash-charges");
  /**
   * 줄마다 쓰기 판정 — 권한이 없으면 버튼을 끄고 이유를 보인다 (재감사 v2 §4-5). 서버 가드와 같은 키:
   * - 승인·반려: Cash = 돈 처리 가드 하나(business-cash-charges POST), 포인트 = point 범위 가드 + 돈 처리(`requireAlso`) (병합 전 재감사 결함 1)
   * - 보류(포인트만): point 범위 가드
   */
  const chargeDecideGuardPath = (r: ChargeRow) =>
    r.tab === "cash" ? ADMIN_WRITE_GUARD_PATHS.moneyAction : ADMIN_WRITE_GUARD_PATHS.pointChargeDecide;
  /** 화면 안내용 — 「전체」 탭은 두 권한이 모두 없을 때만 안내 */
  const viewAction = allView
    ? pointAction.allowed || cashAction.allowed
      ? { allowed: true, reason: null }
      : pointAction
    : tab === "cash"
      ? cashAction
      : pointAction;

  const [data, setData] = useState<ListState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);
  const toast = useAdminToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const tabs: AdminTabItem[] = [
    { id: "all", label: t("ads_console_c2_charges_tab_all") },
    { id: "point", label: t("ads_console_c2_charges_tab_point") },
    { id: "cash", label: t("ads_console_c2_charges_tab_cash") },
  ];

  /** 빠르게 바꾸면 앞 요청을 끊고, 늦게 온 옛 응답이 새 결과를 덮지 않게 */
  const inflightRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inflightRef.current?.abort();
    const ctrl = new AbortController();
    inflightRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      if (allView) {
        // 「전체」 — 같은 상태 거름으로 두 표를 각각 읽어 합친다 (보류 상태는 포인트 범위판 전용이라 여기 없음)
        const st = status === "on_hold" ? "open" : status;
        const fetchSource = async (src: ChargeTab) => {
          const res = await fetch(chargeListApiUrl({ tab: src, status: st, page: 1, size: CHARGE_ALL_VIEW_PER_SOURCE }), {
            credentials: "include",
            cache: "no-store",
            signal: ctrl.signal,
          });
          const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; total?: number; requests?: unknown[] };
          return { res, j };
        };
        const [p, c] = await Promise.all([fetchSource("point"), fetchSource("cash")]);
        if (ctrl.signal.aborted) return;
        const failed = [p, c].find((x) => !x.res.ok || x.j.ok === false);
        if (failed) {
          setError({ code: failed.j.error ?? null, httpStatus: failed.res.status });
          return;
        }
        const pointRows = (p.j.requests ?? []).map((r) => chargeRowOfPoint(r as PointChargeRequest));
        const cashRows = (c.j.requests ?? []).map((r) => chargeRowOfCash(r as CashChargeApiRow));
        const pt = typeof p.j.total === "number" ? p.j.total : pointRows.length;
        const ct = typeof c.j.total === "number" ? c.j.total : cashRows.length;
        const overflow: ChargeTab[] = [];
        if (pt > pointRows.length) overflow.push("point");
        if (ct > cashRows.length) overflow.push("cash");
        setData({ rows: mergeChargeRowsByTime(pointRows, cashRows), total: pt + ct, overflow });
        return;
      }
      const listUrl = chargeListApiUrl({ tab, status, page, size, storeId, pointScope: serviceScope });
      const [res, focusRes] = await Promise.all([
        fetch(listUrl, { credentials: "include", cache: "no-store", signal: ctrl.signal }),
        requestId
          ? fetch(chargeFocusApiUrl(tab, requestId, serviceScope), { credentials: "include", cache: "no-store", signal: ctrl.signal })
          : Promise.resolve(null),
      ]);
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; total?: number; requests?: unknown[] };
      if (ctrl.signal.aborted) return;
      if (!res.ok || j.ok === false) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        return;
      }
      const toRow = (r: unknown) =>
        tab === "point" ? chargeRowOfPoint(r as PointChargeRequest) : chargeRowOfCash(r as CashChargeApiRow);
      let rows = (j.requests ?? []).map(toRow);
      if (focusRes?.ok) {
        const fj = (await focusRes.json().catch(() => null)) as { ok?: boolean; requests?: unknown[] } | null;
        const hit = (fj?.requests ?? []).map(toRow).find((r) => r.id === requestId) ?? null;
        rows = withFocusRowFirst(rows, hit);
      }
      if (ctrl.signal.aborted) return;
      setData({ rows, total: typeof j.total === "number" ? j.total : rows.length });
    } catch {
      if (ctrl.signal.aborted) return;
      setError({ code: "network_error" });
    } finally {
      if (inflightRef.current === ctrl) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, [allView, tab, status, page, size, storeId, requestId, serviceScope]);

  useEffect(() => {
    void load();
  }, [load, nonce]);
  useEffect(() => () => inflightRef.current?.abort(), []);

  const money = (r: ChargeRow) => formatAdsConsoleMoney(r.tab === "point" ? "point" : "cash", r.amount, lang) ?? "—";
  const methodLabel = (r: ChargeRow) =>
    r.method
      ? r.tab === "point"
        ? pointPaymentMethodLabel(t, r.method as PointPaymentMethod)
        : ownerCashTopUpMethodLabel(r.method, ko)
      : null;
  const summaryOf = (r: ChargeRow) =>
    [r.applicantName ?? t("ads_v4_f_charge_unnamed"), money(r), r.paidPhp != null ? formatAdminPhp(r.paidPhp) : null, r.evidenceText]
      .filter(Boolean)
      .join(" · ");

  /** 범위판 CSV — 지금 상태 거름 그대로 포인트 신청을 끝까지 읽는다 (같은 목록 API) */
  const buildCsv: CommunityCsvBuild = async () => {
    const all = await fetchAllAdminPages<ChargeRow>(async (offset, limit) => {
      const url = chargeListApiUrl({ tab: "point", status, page: Math.floor(offset / limit) + 1, size: limit, pointScope: serviceScope });
      const res = await fetch(url, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; total?: number; requests?: unknown[] } | null;
      if (!res.ok || !j || j.ok === false) return null;
      return {
        rows: (j.requests ?? []).map((x) => chargeRowOfPoint(x as PointChargeRequest)),
        total: typeof j.total === "number" ? j.total : null,
      };
    }, 100);
    if (!all) return null;
    return {
      filename: `info-share-point-charges-${adminCsvStamp()}.csv`,
      truncated: all.truncated,
      header: [
        t("ads_v4_f_charge_col_time"),
        t("ads_v4_f_charge_col_applicant"),
        t("ads_v4_f_charge_col_amount"),
        t("admin_info_share_ads_charges_csv_paid"),
        t("ads_v4_f_charge_col_evidence"),
        t("ads_v4_f_charge_col_status"),
        t("admin_info_share_ads_charges_csv_id"),
      ],
      rows: all.rows.map((r) => [
        r.requestedAt ? formatAdminManilaDateTime(r.requestedAt) : "",
        r.applicantName ?? "",
        r.amount,
        r.paidPhp,
        r.evidenceText ?? "",
        r.onHold ? t("point_status_on_hold") : t(STATE_KEY[r.state]),
        r.id,
      ]),
    };
  };

  const act = async (r: ChargeRow, op: "approve" | "reject" | "hold") => {
    if (busyId || !(r.tab === "cash" ? cashAction : pointAction).allowed) return;
    if (r.tab === "point") {
      setBusyId(r.id);
      try {
        const out = await runPointChargeAction({ requestId: r.id, action: op, ko, summary: summaryOf(r), scope: serviceScope });
        if (!out.ok) {
          if (!out.cancelled) toast.error(resolveAdminApiErrorMessage(out.error, t, "admin_points_err_action_failed"));
          return;
        }
        toast.success(
          op === "hold"
            ? t("admin_info_share_ads_charges_done_hold")
            : t(op === "approve" ? "ads_v4_f_charge_done_approve" : "ads_v4_f_charge_done_reject")
        );
        setNonce((n) => n + 1);
      } finally {
        setBusyId(null);
      }
      return;
    }
    if (op === "hold") return; // 매장의 Cash 충전은 보류 단계가 없다
    const c = await confirmAdminAction({
      level: adminActionLevel(op === "approve" ? "moneyApprove" : "reject"),
      ko,
      title: t(op === "approve" ? "ads_v4_f_charge_cash_approve_title" : "ads_v4_f_charge_cash_reject_title"),
      description: summaryOf(r),
      confirmLabel: t(op === "approve" ? "ads_v4_f_charge_approve" : "ads_v4_f_charge_reject"),
      destructive: op === "reject",
      reasonPlaceholder: t(op === "approve" ? "ads_v4_f_charge_cash_approve_reason_ph" : "ads_v4_f_charge_cash_reject_reason_ph"),
    });
    if (!c.ok) return;
    setBusyId(r.id);
    try {
      const res = await fetch("/api/admin/business-cash-charges", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, requestId: r.id, reason: (c.reason ?? "").trim() }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        // 다른 관리자가 먼저 처리했으면 안내하고 다시 읽는다
        if (j.error === "not_pending" || j.error === "not_found") {
          toast.error(t("ads_v4_f_charge_already_done"));
          setNonce((n) => n + 1);
          return;
        }
        toast.error(
          resolveAdminApiErrorMessage(j.error ?? (res.status === 403 ? "forbidden" : "action_failed"), t, "admin_points_err_action_failed")
        );
        return;
      }
      emitAdminQueueChanged("cash_charges");
      toast.success(t(op === "approve" ? "ads_v4_f_charge_done_approve" : "ads_v4_f_charge_done_reject"));
      setNonce((n) => n + 1);
    } catch {
      toast.error(resolveAdminApiErrorMessage("network_error", t, "admin_points_err_action_failed"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-charges="1">
      {pointScope ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <AdminPageHeader titleKey={pointScope.titleKey} descriptionKey={pointScope.descriptionKey} />
            <CommunityCsvExportButton build={buildCsv} disabled={loading} />
          </div>
          {pointScope.notice}
        </>
      ) : (
        <>
          <AdminPageHeader titleKey="ads_console_c2_charges_title" descriptionKey="ads_v4_f_charges_desc" />
          <AdminTabs
            tabs={tabs}
            param={TAB_PARAM}
            ariaLabel={t("ads_console_c2_charges_title")}
            defaultValue="all"
            resetParams={["page", "status", "requestId", "store_id"]}
          />
        </>
      )}
      <AdsConsoleFilterPanel>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("ads_v4_f_charge_col_status")}>
          <span className="w-20 shrink-0 text-[13px] text-sam-muted">{t("ads_v4_f_charge_col_status")}</span>
          {statusFilters.map((v) => (
            <AdminChipButton key={v} selected={status === v} onClick={() => setParams({ status: v === "open" ? null : v, requestId: null })}>
              {t(SCOPED_STATUS_KEY[v])}
            </AdminChipButton>
          ))}
        </div>
        {storeId ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px]" data-ads-console-charges-store-filter="1">
            <span className="text-sam-muted">{t("ads_v4_f_charge_store_filter")}</span>
            <AdminActionButton size="sm" variant="secondary" onClick={() => setParams({ store_id: null })}>
              {t("ads_v4_f_charge_store_filter_clear")}
            </AdminActionButton>
          </div>
        ) : null}
      </AdsConsoleFilterPanel>

      {!viewAction.allowed && viewAction.reason ? (
        <p className="text-[13px] text-sam-muted" data-admin-action-denied="1">
          {t("ads_v4_f_charge_no_permission", { reason: viewAction.reason })}
        </p>
      ) : null}

      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => setNonce((n) => n + 1)} />
      ) : loading && !data ? (
        <AdminLoadingState ko={ko} />
      ) : !data || data.rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_v4_f_charge_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[52rem] border-collapse text-left text-[13px]" data-ads-console-charges-table={tab}>
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_charge_col_time")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_charge_col_applicant")}</th>
                <th className="px-3 py-2 text-right font-semibold">{t("ads_v4_f_charge_col_amount")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_charge_col_evidence")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_charge_col_status")}</th>
                <th className="px-3 py-2 text-right font-semibold">{t("ads_v4_f_charge_col_action")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const method = methodLabel(r);
                const disabled = busyId != null;
                return (
                  <tr
                    key={r.id}
                    className={`border-t border-sam-border align-top ${r.id === requestId ? "bg-sam-app" : ""}`}
                    data-ads-console-charge-row={r.id}
                    data-ads-console-charge-state={r.state}
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                      {r.requestedAt ? `${formatAdminManilaDateTime(r.requestedAt)} PHT` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <Link href={r.applicantHref} className="text-sam-fg underline">
                        {r.applicantName ?? t("ads_v4_f_charge_unnamed")}
                      </Link>
                      <p className="text-[12px] text-sam-muted">
                        {t(r.tab === "point" ? "ads_v4_f_charge_who_member" : "ads_v4_f_charge_who_store")}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <p className="text-[14px] font-semibold tabular-nums text-sam-fg">{money(r)}</p>
                      {r.paidPhp != null ? (
                        <p className="text-[12px] tabular-nums text-sam-muted">
                          {t("ads_v4_f_charge_paid", { amount: formatAdminPhp(r.paidPhp) })}
                        </p>
                      ) : null}
                    </td>
                    <td
                      className="max-w-[16rem] break-words px-3 py-2"
                      data-ads-console-charge-evidence={r.evidenceText || r.evidenceImageUrl ? "1" : "missing"}
                    >
                      {method ? <p className="text-[12px] text-sam-muted">{method}</p> : null}
                      {r.evidenceText ? (
                        <p className="text-sam-fg">{r.evidenceText}</p>
                      ) : (
                        <p className="text-sam-danger">{t("ads_v4_f_charge_no_evidence")}</p>
                      )}
                      {r.evidenceImageUrl ? (
                        <a
                          href={r.evidenceImageUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[12px] font-semibold text-sam-primary underline"
                        >
                          {t("ads_v4_f_charge_receipt")}
                        </a>
                      ) : null}
                      {r.appleTxn ? (
                        <Link
                          href={`/admin/apple-iap?txn=${encodeURIComponent(r.appleTxn)}`}
                          className="block text-[12px] font-semibold text-sam-primary underline"
                        >
                          {t("apple_iap_admin_link_apple")}
                        </Link>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <p className={`font-semibold ${STATE_TONE[r.state]}`}>
                        {pointScope && r.onHold ? t("point_status_on_hold") : t(STATE_KEY[r.state])}
                      </p>
                      {r.decidedAt ? <p className="text-[12px] text-sam-muted">{formatAdminManilaDateTime(r.decidedAt)} PHT</p> : null}
                      {r.rejectReason ? (
                        <p className="max-w-[14rem] break-words text-[12px] text-sam-fg">
                          {t("ads_v4_f_charge_reject_reason", { reason: r.rejectReason })}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      {r.canAct && pointScope ? (
                        <div className="flex flex-wrap justify-end gap-2" data-ads-console-charge-scope-actions={r.id}>
                          {!r.onHold ? (
                            <AdminGuardedButton
                              guardPath={ADMIN_WRITE_GUARD_PATHS.pointChargeDecide}
                              size="sm"
                              variant="secondary"
                              disabled={disabled}
                              onClick={() => void act(r, "hold")}
                              data-ads-console-charge-hold={r.id}
                            >
                              {t("admin_points_action_hold")}
                            </AdminGuardedButton>
                          ) : null}
                          <AdminGuardedButton
                            guardPath={chargeDecideGuardPath(r)}
                            requireAlso={ADMIN_WRITE_GUARD_PATHS.moneyAction}
                            size="sm"
                            variant="danger"
                            disabled={disabled}
                            onClick={() => void act(r, "reject")}
                            data-ads-console-charge-reject={r.id}
                          >
                            {t("ads_v4_f_charge_reject")}
                          </AdminGuardedButton>
                          <AdminGuardedButton
                            guardPath={chargeDecideGuardPath(r)}
                            requireAlso={ADMIN_WRITE_GUARD_PATHS.moneyAction}
                            size="sm"
                            variant="primary"
                            disabled={disabled}
                            onClick={() => void act(r, "approve")}
                            data-ads-console-charge-approve={r.id}
                          >
                            {t("admin_points_approve_after_verifying_payment")}
                          </AdminGuardedButton>
                        </div>
                      ) : r.canAct ? (
                        <div className="flex justify-end gap-2">
                          <AdminGuardedButton
                            guardPath={chargeDecideGuardPath(r)}
                            requireAlso={ADMIN_WRITE_GUARD_PATHS.moneyAction}
                            size="sm"
                            variant="secondary"
                            disabled={disabled}
                            onClick={() => void act(r, "approve")}
                            data-ads-console-charge-approve={r.id}
                          >
                            {t("ads_v4_f_charge_approve")}
                          </AdminGuardedButton>
                          <AdminGuardedButton
                            guardPath={chargeDecideGuardPath(r)}
                            requireAlso={ADMIN_WRITE_GUARD_PATHS.moneyAction}
                            size="sm"
                            variant="secondary"
                            className="text-sam-danger"
                            disabled={disabled}
                            onClick={() => void act(r, "reject")}
                            data-ads-console-charge-reject={r.id}
                          >
                            {t("ads_v4_f_charge_reject")}
                          </AdminGuardedButton>
                        </div>
                      ) : (
                        <p className="text-right text-[12px] text-sam-muted">—</p>
                      )}
                      {r.tab === "point" ? (
                        <Link
                          href={`${pointScope?.detailHrefBase ?? "/admin/point-charges"}/${encodeURIComponent(r.id)}`}
                          className="mt-1 block text-right text-[12px] text-sam-muted underline"
                        >
                          {t("ads_v4_f_charge_point_detail")}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {allView && data?.overflow?.length ? (
        <p className="text-[13px] text-sam-muted" data-ads-console-charges-overflow="1">
          {t("ads_console_c2_charges_all_overflow", { count: CHARGE_ALL_VIEW_PER_SOURCE })}{" "}
          {data.overflow.map((src) => (
            <AdminActionButton key={src} size="sm" variant="secondary" onClick={() => setParams({ [TAB_PARAM]: src, page: null })}>
              {t(src === "point" ? "ads_console_c2_charges_tab_point" : "ads_console_c2_charges_tab_cash")}
            </AdminActionButton>
          ))}
        </p>
      ) : null}
      {!allView && data && data.total > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={data.total}
          onPageChange={(p) => setParams({ page: String(p) })}
          onSizeChange={(s) => setParams({ size: String(s), page: null })}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}

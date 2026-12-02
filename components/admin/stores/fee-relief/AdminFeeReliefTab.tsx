"use client";

/**
 * DIPICK › 수수료·정산 › 수수료 무료·감면 화면 본문 (단독 메뉴 `/admin/store-fee-reliefs` · 감사 v2 §9 · 설계 docs/audit/delivery-fee-relief-design-2026-11-30.md §4 A · 시안 A).
 * 목록 + 고른 기간(부과일 기준 · 정산 원장과 같은 기간 칩 · 기본 이번 달)의 다섯 숫자.
 * 숫자는 DB `store_fee_relief_summary` 결과 그대로 — 화면은 계산하지 않는다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { CommissionPeriodFilter } from "@/components/stores/commission/StoreCommissionLedgerParts";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  feeReliefName,
  formatReliefEndInclusive,
  formatReliefStart,
  formatReliefWindow,
  type FeeReliefByRuleRow,
  type FeeReliefTotals,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  customPeriodInputState,
  type StoreCommissionPeriod,
} from "@/lib/stores/commission/store-commission-ledger-query";
import {
  ReliefKpiGrid,
  ReliefStatusChip,
  reliefAsOfTime,
  reliefKindLabel,
  reliefMoney,
  reliefScopeLabel,
  type ReliefCategoryOption,
  type ReliefRuleRow,
  type ReliefTopicOption,
} from "./fee-relief-ui";
import { adminFeeReliefErrorKey } from "./admin-fee-relief-error";
import { AdminFeeReliefCreateSheet } from "./AdminFeeReliefCreateSheet";
import { AdminFeeReliefDetail } from "./AdminFeeReliefDetail";

type ListRule = ReliefRuleRow & { periodTotals: FeeReliefByRuleRow | null };

type ListResponse = {
  ok: boolean;
  error?: string;
  migrationApplied?: boolean;
  viewer?: { canEdit?: boolean };
  period?: { period: StoreCommissionPeriod; fromDay: string | null; toDay: string | null; fromIso: string | null; toIso: string | null };
  asOf?: string;
  statusFilter?: "all" | "active";
  rules?: ListRule[];
  summary?: {
    totals: FeeReliefTotals;
    /** `status=active` 일 때만 — 진행 중 규칙들의 금액 합계 */
    activeTotals?: Pick<
      FeeReliefTotals,
      "count" | "standardFeeMinor" | "feeChargedMinor" | "reliefMinor" | "reliefVoidedMinor" | "netReliefMinor" | "reconciles"
    > | null;
    byRule: FeeReliefByRuleRow[];
  } | null;
};

export function AdminFeeReliefTab({
  categories,
  topics,
  canEdit,
}: {
  categories: readonly ReliefCategoryOption[];
  topics: readonly ReliefTopicOption[];
  /** 수수료 정책 화면의 쓰기 권한 (super_admin + 경로 권한) — 서버도 다시 막는다 */
  canEdit: boolean;
}) {
  const { t, language } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const [period, setPeriod] = useState<{ period: StoreCommissionPeriod; fromDay: string; toDay: string }>({
    period: "this_month",
    fromDay: "",
    toDay: "",
  });
  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * 최종 감사 0-2·0-3: 상태 칩 = 주소 `?status=active` (재감사 B-1 대시보드 「진행 중」 링크). 주소가 바뀌면 따라가고
   * (사이드바로 다시 들어오면 「전체」), 칩을 누르면 주소를 바꾼다. 거름·금액 칸 합계는 서버가 한다.
   */
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const statusFilter: "all" | "active" = searchParams?.get("status") === "active" ? "active" : "all";
  const setStatusFilter = useCallback(
    (next: "all" | "active") => {
      const sp = new URLSearchParams(searchParams?.toString() ?? "");
      if (next === "active") sp.set("status", "active");
      else sp.delete("status");
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );
  const reqSeq = useRef(0);

  const customState = period.period === "custom" ? customPeriodInputState(period.fromDay, period.toDay) : "ok";

  const load = useCallback(async () => {
    if (customState !== "ok") return;
    const seq = ++reqSeq.current;
    setLoading(true);
    setLoadError(null);
    const sp = new URLSearchParams({ period: period.period });
    if (period.period === "custom") {
      sp.set("from", period.fromDay);
      sp.set("to", period.toDay);
    }
    if (statusFilter === "active") sp.set("status", "active");
    try {
      const res = await fetch(`/api/admin/fee-reliefs?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as ListResponse;
      if (seq !== reqSeq.current) return;
      if (!json.ok) {
        setLoadError(json.error ?? "load_failed");
        return;
      }
      setData(json);
    } catch {
      if (seq === reqSeq.current) setLoadError("network");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [customState, period.fromDay, period.period, period.toDay, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const writable = canEdit && data?.viewer?.canEdit === true && data?.migrationApplied !== false;

  if (selectedId) {
    return (
      <AdminFeeReliefDetail
        id={selectedId}
        categories={categories}
        topics={topics}
        canEdit={writable}
        onBack={() => {
          setSelectedId(null);
          void load();
        }}
      />
    );
  }

  const range = data?.period;
  // 서버가 `status=active` 로 이미 걸렀다 — 응답이 고른 칩과 같은 범위일 때만 보여 준다(바꾸는 중 이전 응답 숨김).
  const responseFilter = data?.statusFilter === "active" ? "active" : "all";
  const rules = responseFilter === statusFilter ? data?.rules ?? [] : [];
  const totals =
    responseFilter !== statusFilter
      ? null
      : statusFilter === "active"
        ? data?.summary?.activeTotals ?? null
        : data?.summary?.totals ?? null;

  return (
    <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-fee-relief-tab="list">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-sam-fg">{t("admin_fee_relief_tab")}</h2>
          {!writable ? <p className="mt-0.5 sam-text-xxs text-sam-muted">{t("admin_fee_relief_super_admin_only")}</p> : null}
        </div>
        <AdminActionButton
          variant="primary"
          disabled={!writable}
          title={writable ? undefined : t("admin_fee_relief_super_admin_only")}
          onClick={() => {
            setNotice(null);
            setCreateOpen(true);
          }}
        >
          {t("admin_fee_relief_create_cta")}
        </AdminActionButton>
      </div>

      {data?.migrationApplied === false ? (
        <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg" role="status">
          {t("fee_relief_err_migration_missing")}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-ui-rect bg-sam-success-soft px-3 py-2 sam-text-helper text-sam-success" role="status">
          {notice}
        </p>
      ) : null}

      <div className="space-y-1.5">
        <p className="sam-text-helper font-semibold text-sam-fg">{t("admin_fee_relief_period_title")}</p>
        <CommissionPeriodFilter
          period={period.period}
          fromDay={period.fromDay}
          toDay={period.toDay}
          lang={lang}
          onChange={(p) => setPeriod(p)}
        />
        {customState !== "ok" ? (
          <p className="sam-text-helper text-sam-danger" role="status">
            {customState === "inverted" ? t("admin_start_date_is_after_end_date") : t("admin_pick_both_start_and_end_dates")}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 sam-text-xxs text-sam-muted">
          <span data-fee-relief-period-label="1">
            {range && (range.fromIso || range.toIso)
              ? t("admin_fee_relief_period_range", {
                  from: range.fromIso ? formatReliefStart(range.fromIso) : "—",
                  to: range.toIso ? formatReliefEndInclusive(range.toIso) : "—",
                })
              : t("admin_fee_relief_period_all")}
          </span>
          {data?.asOf ? <span>{t("admin_fee_relief_as_of", { time: reliefAsOfTime(data.asOf) })}</span> : null}
        </p>
      </div>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
          <span>
            {loadError === "load_failed" || loadError.startsWith("http_")
              ? t("admin_fee_relief_load_failed")
              : t(adminFeeReliefErrorKey(loadError === "super_admin_only" ? "forbidden" : loadError))}
          </span>
          <AdminActionButton variant="secondary" size="sm" onClick={() => void load()}>
            {t("admin_fee_relief_retry")}
          </AdminActionButton>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" data-fee-relief-status-filter="1">
        <AdminChipButton selected={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
          {t("common_all")}
        </AdminChipButton>
        <AdminChipButton selected={statusFilter === "active"} onClick={() => setStatusFilter("active")}>
          {t("admin_fee_relief_status_active")}
        </AdminChipButton>
      </div>

      <div aria-busy={loading || undefined} className={loading && data ? "opacity-60" : undefined}>
        <ReliefKpiGrid t={t} totals={totals} />
      </div>

      {rules.length === 0 && !loading ? (
        <p className="py-6 text-center text-sm text-sam-muted">{t("admin_fee_relief_empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left sam-text-body-secondary">
            <thead className="border-b border-sam-border-soft bg-sam-app text-sam-muted">
              <tr>
                <th className="px-3 py-2">{t("admin_fee_relief_th_name")}</th>
                <th className="px-3 py-2">{t("admin_fee_relief_th_kind")}</th>
                <th className="px-3 py-2">{t("admin_fee_relief_th_scope")}</th>
                <th className="px-3 py-2">{t("admin_fee_relief_th_window")}</th>
                <th className="px-3 py-2">{t("admin_fee_relief_th_status")}</th>
                <th className="px-3 py-2 text-right">{t("admin_fee_relief_th_stores")}</th>
                <th className="px-3 py-2 text-right">{t("admin_fee_relief_th_orders")}</th>
                <th className="px-3 py-2 text-right">{t("fee_relief_net")}</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => {
                const pt = r.periodTotals;
                const notStarted = r.status === "scheduled" || r.status === "cancelled";
                return (
                  <tr
                    key={r.id}
                    className="cursor-pointer border-b border-sam-border-soft hover:bg-sam-surface-muted"
                    onClick={() => setSelectedId(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(r.id);
                      }
                    }}
                    tabIndex={0}
                    role="link"
                    data-fee-relief-row={r.id}
                  >
                    <td className="px-3 py-2">
                      <span className="text-left font-semibold text-sam-fg hover:underline">{feeReliefName(r, lang)}</span>
                      {r.isLaunchPromise ? (
                        <span className="ml-1.5 rounded-ui-rect bg-sam-success-soft px-1.5 py-0.5 sam-text-xxs font-semibold text-sam-success">
                          {t("admin_fee_relief_launch_badge")}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">{reliefKindLabel(t, r)}</td>
                    <td className="px-3 py-2">{reliefScopeLabel(t, r, categories, topics)}</td>
                    <td className="px-3 py-2 tabular-nums" title={t("fee_relief_card_window", { window: formatReliefWindow(r.startsAt, r.endsAt) })}>
                      {formatReliefWindow(r.startsAt, r.endsAt)}
                    </td>
                    <td className="px-3 py-2">
                      <ReliefStatusChip status={r.status} t={t} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{notStarted ? "—" : formatAdminNumber(pt?.storeCount ?? 0)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{notStarted ? "—" : formatAdminNumber(pt?.count ?? 0)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{notStarted ? "—" : reliefMoney(pt?.netReliefMinor ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="rounded-ui-rect bg-sam-info-soft px-3 py-2 sam-text-xxs text-sam-fg">{t("admin_fee_relief_list_info")}</p>
      <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-xxs text-sam-fg">{t("admin_fee_relief_rule_note")}</p>

      {createOpen ? (
        <AdminFeeReliefCreateSheet
          categories={categories}
          topics={topics}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            setNotice(t("admin_fee_relief_created"));
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

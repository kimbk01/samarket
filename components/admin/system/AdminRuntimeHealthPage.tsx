"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Sam } from "@/lib/ui/sam-component-classes";
import { AdminErrorState, AdminLoadingState, AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  ADMIN_SCHEDULED_JOB_NAME_KEYS,
  describeCronSchedulePht,
  type AdminScheduledJob,
} from "@/lib/admin/system/scheduled-jobs";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
/* 예약 작업 목록은 서버 응답 `crons` 만 쓴다 (vercel.json 은 클라이언트 번들에 넣지 않음) */

/**
 * 시스템 상태 (감사 v3 6-2 · 시안 v3 11절). 최고관리자만.
 * 맨 위 칩 4개(운영 배포·요청 예산 24시간·집계 신선도·경보 7일) → 예산 넘은 라우트 → 최근 경보 → 예약 작업 → DB 기능(접힘).
 * 운영 스위치 칸·저장은 없다(읽는 실행기 0 — 감사 v3 6-2).
 */

type Part<T> = { ok: true; data: T } | { ok: false; error: string };

type OverBudgetRow = {
  /** over_budget = 예산 넘음 · unbudgeted = 예산 없이 호출 많음 */
  kind: "over_budget" | "unbudgeted";
  route: string;
  calls: number;
  requests: number;
  perRequest: number | null;
  budget: number | null;
  factor: number | null;
};

type Payload = {
  ok?: boolean;
  error?: string;
  deploy?: { sha: string | null; message: string | null };
  budget?: Part<{ total24h: number; counterSilent: boolean; overBudget: OverBudgetRow[] }>;
  freshness?: Part<{ latestBucketHour: string | null }>;
  alerts?: Part<{ items: { dedupeKey: string; title: string; body: string | null; createdAt: string }[]; truncated: boolean }>;
  crons?: AdminScheduledJob[];
  capabilities?: Part<{
    pg_version?: string | null;
    pg_version_num?: number | null;
    supports_pg_cron?: boolean;
    supports_publication_column_filter?: boolean;
    supports_advanced_rpc?: boolean;
    supports_advisory_lock?: boolean;
    supports_realtime_optimization?: boolean;
    checked_at?: string | null;
  } | null>;
};

/** 코드 형태(snake_case)만 오류 코드로 사용 — 원문 메시지는 노출하지 않는다. */
function errCode(status: number, j: { error?: unknown } | null, fallback: string): string {
  const e = j?.error;
  if (typeof e === "string" && /^[a-z][a-z0-9_]*$/i.test(e.trim())) return e.trim();
  if (status === 403) return "forbidden";
  return fallback;
}

const TH = "whitespace-nowrap px-3 py-2 text-left text-[12px] font-semibold text-sam-muted";
const TD = "px-3 py-2 align-top text-[13px] text-sam-fg";

export function AdminRuntimeHealthPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<{ code: string; status?: number } | null>(null);
  const [data, setData] = useState<Payload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/admin/runtime-health", { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as Payload | null;
      if (!r.ok || !j?.ok) {
        setErr({ code: errCode(r.status, j, "load_failed"), status: r.status });
        return;
      }
      setData(j);
    } catch {
      setErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const budget = data?.budget;
  const freshness = data?.freshness;
  const alerts = data?.alerts;
  const caps = data?.capabilities;
  const unavailable = t("admin_queue_card_unavailable");

  const chip = (label: string, value: string, sub: string | null, tone: "ok" | "warn" | "muted" = "muted", testId?: string) => (
    <div
      className={`${Sam.card.base} ${Sam.card.pad} min-w-0 ${tone === "warn" ? "border border-sam-warning" : ""}`}
      data-admin-runtime-chip={testId}
    >
      <div className="text-[12px] text-sam-muted">{label}</div>
      <div className={`mt-1 truncate text-[20px] font-semibold ${tone === "warn" ? "text-sam-warning" : "text-sam-fg"}`}>
        {value}
      </div>
      {sub ? <div className="mt-1 truncate text-[12px] text-sam-muted">{sub}</div> : null}
    </div>
  );

  const overCount = budget?.ok ? budget.data.overBudget.length : null;
  const yesNo = (v: boolean | undefined) => (v ? t("admin_system_supported") : t("admin_system_no"));

  return (
    <div className={`${Sam.page} bg-sam-app min-h-[70vh] px-4 py-8`}>
      <AdminPageHeader
        titleKey="admin_menu_runtime_health"
        descriptionKey="admin_runtime_health_subtitle"
        actions={{
          secondary: [
            <AdminActionButton key="refresh" variant="secondary" disabled={loading} onClick={() => void load()}>
              {adminCta("refresh", ko)}
            </AdminActionButton>,
          ],
        }}
      />

      {err ? (
        <div className="mt-6">
          <AdminErrorState ko={ko} code={err.code} httpStatus={err.status} onRetry={() => void load()} />
        </div>
      ) : null}
      {loading && !data ? (
        <div className="mt-6">
          <AdminLoadingState ko={ko} label={t("common_loading")} />
        </div>
      ) : null}

      {data ? (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {chip(
              t("admin_runtime_deploy"),
              data.deploy?.sha ?? t("admin_runtime_deploy_unknown"),
              data.deploy?.message ?? null,
              "muted",
              "deploy"
            )}
            {chip(
              t("admin_runtime_budget_24h"),
              overCount === null ? unavailable : t("admin_runtime_budget_over_count", { count: overCount }),
              budget?.ok ? t("admin_runtime_budget_total_calls", { count: formatAdminNumber(budget.data.total24h) }) : null,
              overCount === null || overCount > 0 || (budget?.ok && budget.data.counterSilent) ? "warn" : "ok",
              "budget"
            )}
            {chip(
              t("admin_runtime_freshness"),
              !freshness?.ok
                ? unavailable
                : freshness.data.latestBucketHour
                  ? formatAdminManilaDateTime(freshness.data.latestBucketHour)
                  : t("admin_runtime_no_record"),
              t("admin_runtime_freshness_hint"),
              freshness?.ok ? "muted" : "warn",
              "freshness"
            )}
            {chip(
              t("admin_runtime_alerts_7d"),
              alerts?.ok ? formatAdminNumber(alerts.data.items.length) : unavailable,
              null,
              alerts?.ok && alerts.data.items.length === 0 ? "ok" : "warn",
              "alerts"
            )}
          </div>

          <section className={`mt-6 ${Sam.card.base} overflow-hidden`} data-admin-runtime-section="budget">
            <h2 className="border-b border-sam-border px-4 py-3 text-[14px] font-semibold text-sam-fg">
              {t("admin_runtime_budget_table_title")}
            </h2>
            {!budget?.ok ? (
              <p className="px-4 py-4 text-[13px] text-sam-warning">{unavailable}</p>
            ) : budget.data.counterSilent ? (
              <p className="px-4 py-4 text-[13px] text-sam-warning">{t("admin_runtime_budget_counter_silent")}</p>
            ) : budget.data.overBudget.length === 0 ? (
              <p className="px-4 py-4 text-[13px] text-sam-muted">{t("admin_runtime_budget_none_over")}</p>
            ) : (
              <AdminManagementTableViewport frame="none">
                <table className="min-w-full">
                  <thead className="bg-sam-app">
                    <tr>
                      <th className={TH}>{t("admin_runtime_col_route")}</th>
                      <th className={`${TH} text-right`}>{t("admin_runtime_col_calls_24h")}</th>
                      <th className={`${TH} text-right`}>{t("admin_runtime_col_budget")}</th>
                      <th className={`${TH} text-right`}>{t("admin_runtime_col_factor")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {budget.data.overBudget.map((r) => (
                      <tr key={`${r.kind}:${r.route}`} className="border-t border-sam-border">
                        <td className={`${TD} break-all font-mono text-[12px]`}>
                          {r.route}
                          {r.kind === "unbudgeted" ? (
                            <span className="ml-1 font-sans text-sam-warning">({t("admin_runtime_budget_unbudgeted")})</span>
                          ) : null}
                        </td>
                        <td className={`${TD} text-right tabular-nums`}>
                          {formatAdminNumber(r.calls)}
                          {r.perRequest !== null ? (
                            <div className="text-[12px] text-sam-muted">
                              {t("admin_runtime_per_request", { value: r.perRequest })}
                            </div>
                          ) : null}
                        </td>
                        <td className={`${TD} text-right tabular-nums`}>{r.budget ?? t("admin_runtime_budget_none")}</td>
                        <td className={`${TD} text-right font-semibold tabular-nums text-sam-warning`}>
                          {r.factor === null ? "—" : `×${r.factor}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            )}
          </section>

          <section className={`mt-6 ${Sam.card.base} overflow-hidden`} data-admin-runtime-section="alerts">
            <h2 className="border-b border-sam-border px-4 py-3 text-[14px] font-semibold text-sam-fg">
              {t("admin_runtime_alerts_title")}
            </h2>
            {!alerts?.ok ? (
              <p className="px-4 py-4 text-[13px] text-sam-warning">{unavailable}</p>
            ) : alerts.data.items.length === 0 ? (
              <p className="px-4 py-4 text-[13px] text-sam-muted">{t("admin_runtime_alerts_empty")}</p>
            ) : (
              <ul>
                {alerts.data.items.map((a) => (
                  <li key={a.dedupeKey} className="border-t border-sam-border first:border-t-0">
                    <details className="px-4 py-2">
                      <summary className="flex cursor-pointer items-center gap-3 text-[13px]">
                        <span className="w-32 shrink-0 tabular-nums text-sam-muted">{formatAdminManilaDateTime(a.createdAt)}</span>
                        <span className="min-w-0 flex-1 truncate text-sam-fg">{a.title}</span>
                      </summary>
                      {a.body ? (
                        <p className="mt-2 whitespace-pre-wrap break-all text-[12px] text-sam-muted">{a.body}</p>
                      ) : null}
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`mt-6 ${Sam.card.base} overflow-hidden`} data-admin-runtime-section="crons">
            <h2 className="border-b border-sam-border px-4 py-3 text-[14px] font-semibold text-sam-fg">
              {t("admin_runtime_crons_title")}
            </h2>
            <AdminManagementTableViewport frame="none">
              <table className="min-w-full">
                <thead className="bg-sam-app">
                  <tr>
                    <th className={TH}>{t("admin_runtime_col_job")}</th>
                    <th className={TH}>{t("admin_runtime_col_schedule")}</th>
                    <th className={TH}>{t("admin_runtime_col_last_run")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.crons ?? []).map((c) => {
                    const nameKey = ADMIN_SCHEDULED_JOB_NAME_KEYS[c.path];
                    const sched = describeCronSchedulePht(c.schedule);
                    return (
                      <tr key={c.path} className="border-t border-sam-border">
                        <td className={TD}>
                          <div>{nameKey ? t(nameKey) : c.path}</div>
                          {nameKey ? <div className="break-all font-mono text-[12px] text-sam-muted">{c.path}</div> : null}
                        </td>
                        <td className={TD}>{"raw" in sched ? sched.raw : t(sched.key, sched.vars)}</td>
                        {/* Owner 결정 5 (2026-12-02): 실행 기록 원장 신설 전까지 「기록 없음」 */}
                        <td className={`${TD} text-sam-muted`}>{t("admin_runtime_no_record")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </AdminManagementTableViewport>
          </section>

          <details className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`} data-admin-runtime-section="capabilities">
            <summary className="cursor-pointer text-[14px] font-semibold text-sam-fg">{t("admin_system_capabilities")}</summary>
            {!caps?.ok ? (
              <p className="mt-3 text-[13px] text-sam-warning">{unavailable}</p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-sam-muted">{t("admin_system_database_version")}</span>{" "}
                  <span className="font-medium text-sam-fg">{caps.data?.pg_version ?? t("admin_system_unknown")}</span>
                </div>
                <div>
                  <span className="text-sam-muted">{t("admin_system_pg_cron")}</span>{" "}
                  <span className="font-medium text-sam-fg">{yesNo(caps.data?.supports_pg_cron)}</span>
                </div>
                <div>
                  <span className="text-sam-muted">{t("admin_system_publication_column_filter")}</span>{" "}
                  <span className="font-medium text-sam-fg">{yesNo(caps.data?.supports_publication_column_filter)}</span>
                </div>
                <div>
                  <span className="text-sam-muted">{t("admin_system_advanced_rpc")}</span>{" "}
                  <span className="font-medium text-sam-fg">{yesNo(caps.data?.supports_advanced_rpc)}</span>
                </div>
                <div>
                  <span className="text-sam-muted">{t("admin_system_advisory_lock")}</span>{" "}
                  <span className="font-medium text-sam-fg">{yesNo(caps.data?.supports_advisory_lock)}</span>
                </div>
                <div>
                  <span className="text-sam-muted">{t("admin_system_realtime_optimization")}</span>{" "}
                  <span className="font-medium text-sam-fg">{yesNo(caps.data?.supports_realtime_optimization)}</span>
                </div>
                {caps.data?.checked_at ? (
                  <div className="text-xs text-sam-muted sm:col-span-2">
                    {t("admin_system_checked_at")}: {formatAdminManilaDateTime(caps.data.checked_at)}
                  </div>
                ) : null}
              </div>
            )}
            {caps && !caps.ok ? <AdminTechDetails ko={ko}>{caps.error}</AdminTechDetails> : null}
          </details>
        </>
      ) : null}
    </div>
  );
}

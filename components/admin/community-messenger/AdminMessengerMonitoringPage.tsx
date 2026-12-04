"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessengerMonitoringSummary } from "@/lib/community-messenger/monitoring/types";
import {
  MESSENGER_PERF_REFERENCE_BOOTSTRAP_FETCH_CLIENT_MS,
  MESSENGER_PERF_REFERENCE_FRAME_MS,
  MESSENGER_PERF_REFERENCE_P95_MS,
  MESSENGER_PERF_REFERENCE_PREFETCH_RATIOS,
  MESSENGER_PERF_REFERENCE_RATIOS,
  MESSENGER_PERF_REFERENCE_ROOM_OPEN_MS,
  MESSENGER_PERF_THRESHOLDS,
} from "@/lib/community-messenger/monitoring/thresholds";
import { useCmAdminLabels } from "./useCmAdminLabels";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

/** U1 — `lib/community-messenger/monitoring/monitoring-rollup-read.ts` 응답 형태(서버 전용 모듈이라 타입만 여기 둔다) */
type DurableRollup =
  | {
      ok: true;
      windowHours: number;
      rows: Array<{
        category: string;
        metric: string;
        outcome: string;
        platform: string;
        eventCount: number;
        valueAvg: number | null;
        valueMax: number | null;
        droppedCount: number;
      }>;
    }
  | { ok: false; error: string };

type SummaryResponse = {
  ok?: boolean;
  summary?: MessengerMonitoringSummary;
  durable?: DurableRollup;
  error?: string;
};

export function AdminMessengerMonitoringPage() {
  const { t, formatDateTime } = useCmAdminLabels();
  const { language } = useI18n();
  const ko = language !== "en";
  const [summary, setSummary] = useState<MessengerMonitoringSummary | null>(null);
  const [durable, setDurable] = useState<DurableRollup | null>(null);
  const [loading, setLoading] = useState(true);
  /** 화면 상태 (R7 · 수정 계획 2-5) — 오류 코드 + HTTP 상태. 실패해도 이전 표본은 지우지 않는다. */
  const [error, setError] = useState<{ code: string; httpStatus?: number } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/community-messenger/monitoring/summary", { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as SummaryResponse;
      if (res.ok && json.ok && json.summary) {
        setSummary(json.summary);
        setDurable(json.durable ?? null);
      } else {
        setError({ code: json.error || "load_failed", httpStatus: res.status });
      }
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const apiRows = summary ? Object.entries(summary.apiByRoute) : [];

  /** telRING SSOT (2026-12-02): 24시간 누적 표는 telRING 경로만 (메신저 방·메시지·통화·연락처) — 예전에는 앱 전체 경로가 섞였다. */
  const telringRows = (durable && durable.ok ? durable.rows : []).filter((r) => /messenger|contacts/i.test(`${r.category}:${r.metric}`));

  return (
    <div className="space-y-6">
      <AdminPageHeader
        titleKey="admin_menu_chat_messenger_performance"
        descriptionKey="admin_cm_page_monitoring_desc"
      />

      {/* 설계 §3-7: 새로고침 (표본은 요청을 받은 인스턴스 기준 — 누를 때마다 값이 달라질 수 있다). */}
      <div className="flex justify-end">
        <AdminActionButton disabled={loading} onClick={() => void refresh()} data-admin-perf-refresh>
          {loading ? t("admin_chat_perf_refreshing") : t("admin_chat_perf_refresh")}
        </AdminActionButton>
      </div>

      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void refresh()} />
      ) : null}
      {!summary && loading ? <AdminLoadingState ko={ko} /> : null}

      {/* C-12: 서버리스 인스턴스별 프로세스 메모리 표본 — 플랫폼 합계·SLO 판정 근거가 아님. */}
      <div
        role="note"
        data-admin-perf-scope="per-instance-sample"
        className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-3 text-sam-warning"
      >
        <p className="sam-text-body font-semibold">{t("admin_chat_perf_instance_notice_title")}</p>
        <p className="mt-1 sam-text-helper">{t("admin_chat_perf_instance_notice_body")}</p>
      </div>

      <AdminCard titleKey="admin_cm_card_thresholds">
        <pre className="overflow-x-auto rounded-ui-rect bg-sam-app p-4 sam-text-helper leading-relaxed text-sam-fg">
          {JSON.stringify(MESSENGER_PERF_THRESHOLDS, null, 2)}
        </pre>
      </AdminCard>

      <AdminCard titleKey="admin_chat_perf_reference_targets_title">
        <div className="grid gap-4 md:grid-cols-2">
          <pre className="overflow-x-auto rounded-ui-rect bg-sam-app p-4 sam-text-xxs leading-relaxed text-sam-fg">
            {JSON.stringify(MESSENGER_PERF_REFERENCE_P95_MS, null, 2)}
          </pre>
          <pre className="overflow-x-auto rounded-ui-rect bg-sam-app p-4 sam-text-xxs leading-relaxed text-sam-fg">
            {JSON.stringify(MESSENGER_PERF_REFERENCE_RATIOS, null, 2)}
          </pre>
        </div>
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_ref_slivers">
        <pre className="overflow-x-auto rounded-ui-rect bg-sam-app p-4 sam-text-xxs leading-relaxed text-sam-fg">
          {JSON.stringify(
            {
              MESSENGER_PERF_REFERENCE_ROOM_OPEN_MS,
              MESSENGER_PERF_REFERENCE_BOOTSTRAP_FETCH_CLIENT_MS,
              MESSENGER_PERF_REFERENCE_FRAME_MS,
              MESSENGER_PERF_REFERENCE_PREFETCH_RATIOS,
            },
            null,
            2
          )}
        </pre>
      </AdminCard>

      {/* 표본 카드는 불러온 뒤에만 — 불러오는 중·실패를 「기록 없음」으로 보이지 않는다. */}
      {/* telRING SSOT (2026-12-02): 서버 메모리 표본이 비어 있으면(운영 windowEvents 0) 표본 카드는 숨긴다 */}
      {summary && (summary.windowEvents ?? 0) > 0 ? (
        <>
      <AdminCard titleKey="admin_chat_perf_sample_summary_title">
        {!summary?.sloDigest?.length ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_slo_samples")}</p>
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[720px] border-collapse text-left sam-text-helper">
              <thead>
                <tr className="border-b border-sam-border">
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_metric")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_target")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_warning")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_critical")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_avg")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_recent")}</th>
                  <th className="py-2 font-semibold text-sam-fg">{t("admin_rv2_cm_th_count")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.sloDigest.map((row) => (
                  <tr key={row.id} className="border-b border-sam-border/60">
                    <td className="py-2 pr-2 text-sam-fg">
                      {t(row.labelKey, row.labelVars)}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-muted">
                      {row.unit === "ratio" ? `${((row.target ?? 0) * 100).toFixed(2)}%` : `${row.target ?? "—"} ms`}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-muted">
                      {row.unit === "ratio" ? `${((row.warning ?? 0) * 100).toFixed(2)}%` : `${row.warning ?? "—"} ms`}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-muted">
                      {row.unit === "ratio" ? `${((row.critical ?? 0) * 100).toFixed(2)}%` : `${row.critical ?? "—"} ms`}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-fg">
                      {row.observedAvg == null
                        ? "—"
                        : row.unit === "ratio"
                          ? `${(row.observedAvg * 100).toFixed(2)}%`
                          : `${row.observedAvg.toFixed(1)} ms`}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-fg">
                      {row.observedLast == null
                        ? "—"
                        : row.unit === "ratio"
                          ? `${(row.observedLast * 100).toFixed(2)}%`
                          : `${row.observedLast.toFixed(1)} ms`}
                    </td>
                    <td className="py-2 text-sam-fg">{row.sampleCount ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
        {summary?.reconnectSessionRate != null ? (
          <p className="mt-3 sam-text-helper text-sam-muted">
            {t("admin_cm_common_reconnect_rate", {
              percent: (summary.reconnectSessionRate * 100).toFixed(2),
            })}
          </p>
        ) : null}
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_outcome_stats">
        {!summary?.outcomeStats?.length ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_outcome_events")}</p>
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[420px] border-collapse text-left sam-text-helper">
              <thead>
                <tr className="border-b border-sam-border">
                  <th className="py-2 pr-3 font-semibold text-sam-fg">{t("admin_cm_th_key")}</th>
                  <th className="py-2 pr-3 font-semibold text-sam-fg">ok</th>
                  <th className="py-2 pr-3 font-semibold text-sam-fg">fail</th>
                  <th className="py-2 font-semibold text-sam-fg">{t("admin_cm_th_fail_rate")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.outcomeStats.map((o) => (
                  <tr key={o.key} className="border-b border-sam-border/60">
                    <td className="py-2 pr-3 font-mono sam-text-xxs text-sam-muted">{o.key}</td>
                    <td className="py-2 pr-3 text-sam-fg">{o.ok}</td>
                    <td className="py-2 pr-3 text-sam-fg">{o.fail}</td>
                    <td className="py-2 text-sam-fg">{(o.failRate * 100).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_api_routes">
        {apiRows.length === 0 ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_api_records")}</p>
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[480px] border-collapse text-left sam-text-body-secondary">
              <thead>
                <tr className="border-b border-sam-border">
                  <th className="py-2 pr-3 font-semibold text-sam-fg">{t("admin_cm_th_route")}</th>
                  <th className="py-2 pr-3 font-semibold text-sam-fg">{t("admin_rv2_cm_th_count")}</th>
                  <th className="py-2 pr-3 font-semibold text-sam-fg">{t("admin_rv2_cm_th_avg_ms")}</th>
                  <th className="py-2 font-semibold text-sam-fg">{t("admin_rv2_cm_th_last_ms")}</th>
                </tr>
              </thead>
              <tbody>
                {apiRows.map(([route, v]) => (
                  <tr key={route} className="border-b border-sam-border/60">
                    <td className="py-2 pr-3 font-mono sam-text-xxs text-sam-muted">{route}</td>
                    <td className="py-2 pr-3 text-sam-fg">{v.count}</td>
                    <td className="py-2 pr-3 text-sam-fg">{v.avgMs.toFixed(1)}</td>
                    <td className="py-2 text-sam-fg">{v.lastMs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_recent_alerts">
        {!summary?.recentAlerts?.length ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_alerts")}</p>
        ) : (
          <ul className="space-y-2">
            {summary.recentAlerts.slice(0, 20).map((a, i) => (
              <li key={`${a.ts}-${i}`} className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 sam-text-helper text-sam-fg">
                <span className="text-sam-muted">{formatDateTime(String(a.ts))}</span> — {a.message}
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      {/* U1 (Owner 「U1 승인」 2026-11-08): 인스턴스 메모리가 아닌 DB 집계 — 모든 인스턴스 합계 */}
      <AdminCard titleKey="admin_cm_card_durable_rollup">
        <p className="mb-3 sam-text-helper text-sam-muted">{t("admin_cm_durable_rollup_desc")}</p>
        <p className="mb-3 sam-text-helper text-sam-muted">{t("admin_telring_perf_scope_note")}</p>
        {!durable || !durable.ok ? (
          <p className="sam-text-body text-sam-muted" data-admin-durable-rollup="unavailable">
            {t("admin_cm_durable_rollup_unavailable")}
          </p>
        ) : telringRows.length === 0 ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_durable_rollup_empty")}</p>
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[720px] border-collapse text-left sam-text-helper">
              <thead>
                <tr className="border-b border-sam-border">
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_metric")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_outcome")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_platform")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_events")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_avg")}</th>
                  <th className="py-2 pr-2 font-semibold text-sam-fg">{t("admin_cm_th_max")}</th>
                  <th className="py-2 font-semibold text-sam-fg">{t("admin_cm_th_dropped")}</th>
                </tr>
              </thead>
              <tbody>
                {telringRows.map((r) => (
                  <tr
                    key={`${r.category}:${r.metric}:${r.outcome}:${r.platform}`}
                    className="border-b border-sam-border/60"
                  >
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-muted">
                      {r.category}:{r.metric}
                    </td>
                    <td className="py-2 pr-2 text-sam-fg">{r.outcome || t("admin_cm_common_dash")}</td>
                    <td className="py-2 pr-2 text-sam-fg">{r.platform}</td>
                    <td className="py-2 pr-2 text-sam-fg">{r.eventCount}</td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-fg">
                      {r.valueAvg == null ? t("admin_cm_common_dash") : r.valueAvg.toFixed(1)}
                    </td>
                    <td className="py-2 pr-2 font-mono sam-text-xxs text-sam-fg">
                      {r.valueMax == null ? t("admin_cm_common_dash") : r.valueMax.toFixed(1)}
                    </td>
                    <td className="py-2 text-sam-fg">{r.droppedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_client_aggregates">
        {!summary?.clientAggregates || Object.keys(summary.clientAggregates).length === 0 ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_client_events")}</p>
        ) : (
          <pre className="max-h-[320px] overflow-auto rounded-ui-rect bg-sam-app p-4 sam-text-xxs leading-relaxed text-sam-fg">
            {JSON.stringify(summary.clientAggregates, null, 2)}
          </pre>
        )}
      </AdminCard>

      <AdminCard titleKey="admin_cm_card_all_aggregates">
        {!summary?.aggregates || Object.keys(summary.aggregates).length === 0 ? (
          <p className="sam-text-body text-sam-muted">{t("admin_cm_empty_aggregates")}</p>
        ) : (
          <pre className="max-h-[360px] overflow-auto rounded-ui-rect bg-sam-app p-4 sam-text-xxs leading-relaxed text-sam-fg">
            {JSON.stringify(summary.aggregates, null, 2)}
          </pre>
        )}
      </AdminCard>

        </>
      ) : null}

      <p className="sam-text-helper text-sam-muted">
        {t("admin_cm_common_generated_at", {
          at: summary?.generatedAt ? formatDateTime(summary.generatedAt) : t("admin_cm_common_dash"),
          count: summary?.windowEvents ?? 0,
        })}
      </p>
    </div>
  );
}

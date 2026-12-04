"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { DATA_RETENTION_EXCLUDED_TABLES } from "@/lib/data-retention/retention-policy";
import {
  buildDataRetentionRows,
  dataRetentionRowStatus,
  jobNumber,
  type DataRetentionRowStatus,
  type DataRetentionJobRun,
  type DataRetentionScreenResponse,
} from "@/lib/data-retention/data-retention-screen";
import type { MessageKey } from "@/lib/i18n/messages";

const TH = "px-3 py-2 text-left font-semibold";

function RowStatus({
  status,
  t,
  n,
}: {
  status: DataRetentionRowStatus;
  t: (key: MessageKey, vars?: Record<string, string>) => string;
  n: (v: number | null) => string;
}) {
  switch (status.kind) {
    case "error":
      return <AdminToneBadge tone="danger">{t("admin_data_retention_result_error", { error: status.error })}</AdminToneBadge>;
    case "dry":
      return <span>{t("admin_data_retention_dry_eligible", { n: n(status.eligible) })}</span>;
    case "capped":
      return <AdminToneBadge tone="warning">{t("admin_data_retention_result_capped")}</AdminToneBadge>;
    case "ok":
      return <span>{t("admin_data_retention_result_ok")}</span>;
    default:
      return <span>{t("admin_data_retention_unknown")}</span>;
  }
}
const TD = "px-3 py-2";

/**
 * 시스템 › 자료 › 보관 기간 (어드민 감사 8단계 R1·R2·R4·PT2 · 최고관리자).
 * 표별 보관 기간(SSOT `retention-policy.ts`) · 마지막 실행의 기한 지난 행(시험 실행 결과) · 지운 행 · 켜짐 여부 ·
 * 관련 예약 작업(기록 정리 · 고아 사진 정리 시험 실행 결과 · 포인트 자동 만료)의 마지막 결과.
 */
export function AdminDataRetentionPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const toast = useAdminToast();
  const [data, setData] = useState<DataRetentionScreenResponse | null>(null);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (announce: boolean) => {
      setErr(null);
      setLoading(true);
      try {
        const res = await fetch("/api/admin/system/data-retention", { credentials: "include", cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as Partial<DataRetentionScreenResponse> & { error?: string };
        if (!res.ok || json.ok !== true) {
          setErr({ code: adminSafeErrorCode(json.error, "load_failed"), httpStatus: res.status });
          return;
        }
        setData(json as DataRetentionScreenResponse);
        if (announce) toast.success(t("admin_data_retention_refreshed"));
      } catch {
        setErr({ code: "network_error" });
      } finally {
        setLoading(false);
      }
    },
    [t, toast]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const rows = useMemo(() => buildDataRetentionRows(data?.runs.cleanup ?? null), [data]);

  const header = (
    <AdminPageHeader
      titleKey="admin_menu_system_data_retention"
      descriptionKey="admin_data_retention_lead"
      actions={{
        primary: (
          <AdminActionButton variant="secondary" size="sm" disabled={loading} onClick={() => void load(true)}>
            {t("admin_data_retention_refresh")}
          </AdminActionButton>
        ),
      }}
    />
  );

  if (err) {
    return (
      <div className="space-y-4 p-4">
        {header}
        {err.httpStatus === 403 ? (
          <AdminEmptyState ko={ko} message={t("admin_finance_archive_super_only")} />
        ) : (
          <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={() => void load(false)} />
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4 p-4">
        {header}
        <AdminLoadingState ko={ko} />
      </div>
    );
  }

  const lastRunText = (run: DataRetentionJobRun | null) =>
    run ? t("admin_data_retention_last_run", { at: formatAdminManilaDateTime(run.at) }) : t("admin_data_retention_never_run");
  const enabledBadge = (on: boolean) => (
    <AdminToneBadge tone={on ? "warning" : "neutral"}>{on ? t("admin_data_retention_env_on") : t("admin_data_retention_env_off")}</AdminToneBadge>
  );
  const n = (v: number | null) => (v == null ? t("admin_data_retention_unknown") : formatAdminNumber(v));

  const orphan = data.runs.orphanGc;
  const orphanDry = orphan ? orphan.result.dry_run !== false : true;
  const point = data.runs.pointExpire;
  const pointDry = point ? point.result.dry_run !== false : true;

  return (
    <div className="space-y-4 p-4" data-admin-data-retention="1">
      {header}

      <section className="space-y-2" data-retention-section="tables">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-sam-fg">{t("admin_data_retention_section_tables")}</h2>
          <AdminToneBadge tone={data.enabled.cleanup ? "warning" : "neutral"}>
            {data.enabled.cleanup ? t("admin_data_retention_state_on") : t("admin_data_retention_state_off")}
          </AdminToneBadge>
          <span className="sam-text-helper text-sam-muted">{lastRunText(data.runs.cleanup)}</span>
        </div>
        <AdminManagementTableViewport>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-sam-app">
                <th className={TH}>{t("admin_data_retention_col_table")}</th>
                <th className={TH}>{t("admin_data_retention_col_days")}</th>
                <th className={`${TH} text-right`}>{t("admin_data_retention_col_eligible")}</th>
                <th className={`${TH} text-right`}>{t("admin_data_retention_col_deleted")}</th>
                <th className={TH}>{t("admin_data_retention_col_result")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.target.key} className="border-t border-sam-border" data-retention-table={r.target.table}>
                  <td className={TD}>
                    <span className="font-medium">{t(r.target.labelKey)}</span>
                    <span className="block sam-text-helper text-sam-muted">{r.target.table}</span>
                  </td>
                  <td className={TD}>
                    {r.target.mode === "archive_then_delete"
                      ? t("admin_data_retention_days_archive_move", { n: String(r.target.days) })
                      : r.target.timeColumn === "archived_at"
                        ? t("admin_data_retention_days_after_archive", { n: String(r.target.days) })
                        : t("admin_data_retention_days", { n: String(r.target.days) })}
                  </td>
                  <td className={`${TD} text-right`}>{n(r.eligible)}</td>
                  <td className={`${TD} text-right`}>{n(r.deleted)}</td>
                  <td className={TD}>
                    <RowStatus status={dataRetentionRowStatus(r)} t={t} n={n} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
        <p className="sam-text-helper text-sam-muted">{t("admin_data_retention_backup_note")}</p>
      </section>

      <section className="space-y-2" data-retention-section="excluded">
        <h2 className="text-base font-semibold text-sam-fg">{t("admin_data_retention_section_excluded")}</h2>
        <AdminManagementTableViewport>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-sam-app">
                <th className={TH}>{t("admin_data_retention_col_table")}</th>
                <th className={TH}>{t("admin_data_retention_col_reason")}</th>
              </tr>
            </thead>
            <tbody>
              {DATA_RETENTION_EXCLUDED_TABLES.map((x) => (
                <tr key={x.table} className="border-t border-sam-border">
                  <td className={TD}>{x.table}</td>
                  <td className={TD}>{t(x.reasonKey)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      </section>

      <section className="space-y-2" data-retention-section="jobs">
        <h2 className="text-base font-semibold text-sam-fg">{t("admin_data_retention_section_jobs")}</h2>
        <AdminManagementTableViewport>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-sam-app">
                <th className={TH}>{t("admin_data_retention_col_job")}</th>
                <th className={TH}>{t("admin_data_retention_col_enabled")}</th>
                <th className={TH}>{t("admin_data_retention_col_last_run")}</th>
                <th className={TH}>{t("admin_data_retention_col_result")}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-sam-border" data-retention-job="cleanup">
                <td className={TD}>{t("admin_data_retention_job_cleanup")}</td>
                <td className={TD}>{enabledBadge(data.enabled.cleanup)}</td>
                <td className={TD}>{lastRunText(data.runs.cleanup)}</td>
                <td className={TD}>
                  {data.runs.cleanup
                    ? `${t("admin_data_retention_col_eligible")} ${n(rows.reduce((a, r) => a + (r.eligible ?? 0), 0))} · ${t("admin_data_retention_col_deleted")} ${n(rows.reduce((a, r) => a + (r.deleted ?? 0), 0))}`
                    : t("admin_data_retention_unknown")}
                </td>
              </tr>
              <tr className="border-t border-sam-border" data-retention-job="orphan-gc">
                <td className={TD}>{t("admin_data_retention_job_orphan_gc")}</td>
                <td className={TD}>{enabledBadge(data.enabled.orphanGc)}</td>
                <td className={TD}>{lastRunText(orphan)}</td>
                <td className={TD}>
                  {!orphan
                    ? t("admin_data_retention_unknown")
                    : orphanDry
                      ? t("admin_data_retention_job_orphan_dry", {
                          n: n(jobNumber(orphan, "orphans")),
                          stores: n(jobNumber(orphan, "stores_scanned")),
                        })
                      : t("admin_data_retention_job_orphan_deleted", {
                          n: n(jobNumber(orphan, "removed")),
                          failed: n(jobNumber(orphan, "remove_failed")),
                        })}
                </td>
              </tr>
              <tr className="border-t border-sam-border" data-retention-job="point-expire">
                <td className={TD}>{t("admin_data_retention_job_point_expire")}</td>
                <td className={TD}>{enabledBadge(data.enabled.pointExpire)}</td>
                <td className={TD}>{lastRunText(point)}</td>
                <td className={TD}>
                  {!point
                    ? t("admin_data_retention_unknown")
                    : !pointDry
                      ? t("admin_data_retention_job_point_ran", { points: n(jobNumber(point, "total_expired")) })
                      : point.result.skipped_reason === "policy_auto_expire_off"
                        ? t("admin_data_retention_job_point_policy_off")
                        : t("admin_data_retention_job_point_dry", {
                            users: n(jobNumber(point, "candidate_users")),
                            points: n(jobNumber(point, "candidate_points")),
                          })}
                </td>
              </tr>
            </tbody>
          </table>
        </AdminManagementTableViewport>
      </section>
    </div>
  );
}

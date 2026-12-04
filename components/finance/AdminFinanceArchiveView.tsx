"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  ARCHIVE_ROWS_PAGE_DEFAULT,
  archiveCellText,
  type ArchiveBackupItem,
  type ArchiveBackupRowsPage,
} from "@/lib/finance/archive/archive-backup";
import {
  archiveDaysLeft,
  archiveItemDeadline,
  buildArchiveGroups,
  type ArchiveGroupView,
} from "@/lib/finance/archive/archive-retention-view";
import type { MessageKey } from "@/lib/i18n/messages";

/** 어드민 감사 5단계 SY6 — 다음 기한 + 남은 날 / 기한 지남 배지 (PHT 날짜 기준) */
function DeadlineCell({
  deadline,
  daysLeft,
  t,
}: {
  deadline: string | null;
  daysLeft: number | null;
  t: (key: MessageKey, vars?: Record<string, string>) => string;
}) {
  if (!deadline) return <span>—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span>{deadline}</span>
      {daysLeft == null ? null : daysLeft < 0 ? (
        <AdminToneBadge tone="danger">{t("admin_finance_archive_overdue", { n: String(-daysLeft) })}</AdminToneBadge>
      ) : daysLeft === 0 ? (
        <AdminToneBadge tone="warning">{t("admin_finance_archive_due_today")}</AdminToneBadge>
      ) : (
        <AdminToneBadge tone="neutral">{t("admin_finance_archive_days_left", { n: String(daysLeft) })}</AdminToneBadge>
      )}
    </span>
  );
}

function kb(n: number): string {
  return formatAdminNumber(Math.round(n / 1024));
}

/**
 * 결제·정산 › 보관 기록 — 압축본 목록 → 묶음 → 표 → 전체 행(쪽 넘김) · CSV.
 * 최고관리자만(API 403 이면 안내). 단일 정의: docs/data-backup-retention-ssot.md
 */
export function AdminFinanceArchiveView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const toast = useAdminToast();
  const [requesting, setRequesting] = useState(false);
  const [items, setItems] = useState<ArchiveBackupItem[] | null>(null);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [table, setTable] = useState<ArchiveBackupItem | null>(null);
  const [page, setPage] = useState<ArchiveBackupRowsPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [rowsErr, setRowsErr] = useState<string | null>(null);
  const [rowsLoading, setRowsLoading] = useState(false);
  /** 지금 열려 있는 표 — 늦게 온 다른 표의 응답을 버린다 */
  const currentTableId = useRef<string | null>(null);
  // 이전·다음을 빨리 누르면 늦게 온 쪽이 새 쪽을 덮지 않게 요청 순번으로 거른다
  const rowsSeq = useRef(0);

  const loadList = useCallback(async () => {
    setErr(null);
    setItems(null);
    try {
      const res = await fetch("/api/admin/finance/archive", { credentials: "include", cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: ArchiveBackupItem[]; error?: string };
      if (!res.ok || !json.ok) {
        setErr({ code: adminSafeErrorCode(json.error, "load_failed"), httpStatus: res.status });
        return;
      }
      setItems(json.items ?? []);
    } catch {
      setErr({ code: "network_error" });
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadRows = useCallback(async (item: ArchiveBackupItem, nextOffset: number) => {
    currentTableId.current = item.id;
    const seq = ++rowsSeq.current;
    const isLatest = () => currentTableId.current === item.id && rowsSeq.current === seq;
    setRowsLoading(true);
    setRowsErr(null);
    try {
      const qs = new URLSearchParams({ offset: String(nextOffset), limit: String(ARCHIVE_ROWS_PAGE_DEFAULT) });
      const res = await fetch(`/api/admin/finance/archive/${encodeURIComponent(item.id)}?${qs}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as ArchiveBackupRowsPage | { ok?: false; error?: string };
      if (!isLatest()) return;
      if (!res.ok || json.ok !== true) {
        setRowsErr(adminSafeErrorCode((json as { error?: string }).error, "load_failed"));
        setPage(null);
        return;
      }
      setPage(json);
      setOffset(nextOffset);
    } catch {
      if (isLatest()) setRowsErr("network_error");
    } finally {
      if (isLatest()) setRowsLoading(false);
    }
  }, []);

  // SY6: 묶음 기한 = 항목 중 가장 이른 값, 기한 순 정렬 (예전: 첫 항목 값·받은 순서)
  const groups = useMemo<ArchiveGroupView[]>(() => buildArchiveGroups(items ?? []), [items]);

  /** 어드민 감사 8단계 R3 — 기한 지난 묶음 「삭제 요청」: 감사 기록 + 관리자 알림만, 실제 삭제 없음(승인 유지) */
  const requestDelete = useCallback(
    async (groupLabel: string) => {
      const confirmed = await confirmAdminAction({
        level: adminActionLevel("dataBackupDeleteRequest"),
        ko,
        title: t("admin_finance_archive_delete_request_title"),
        description: t("admin_finance_archive_delete_request_desc"),
        confirmLabel: t("admin_finance_archive_delete_request"),
        destructive: true,
      });
      if (!confirmed.ok || !confirmed.reason) return;
      const reason = confirmed.reason;
      setRequesting(true);
      try {
        const res = await fetch("/api/admin/finance/archive/delete-request", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ label: groupLabel, reason }),
        });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean };
        if (res.ok && json.ok) toast.success(t("admin_finance_archive_delete_request_done"));
        else toast.error(t("admin_finance_archive_delete_request_failed"));
      } catch {
        toast.error(t("admin_finance_archive_delete_request_failed"));
      } finally {
        setRequesting(false);
      }
    },
    [ko, t, toast]
  );

  const totalRows = groups.reduce((a, g) => a + g.rows, 0);
  const openGroup = groups.find((g) => g.label === label) ?? null;

  if (err) {
    if (err.httpStatus === 403) {
      return (
        <div className="space-y-4">
          <FinanceAdminNav ko={ko} />
          <AdminEmptyState ko={ko} message={t("admin_finance_archive_super_only")} />
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <FinanceAdminNav ko={ko} />
        <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={() => void loadList()} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-admin-finance-archive="1">
      <FinanceAdminNav ko={ko} />
      <p className="sam-text-helper text-sam-muted">{t("admin_finance_archive_lead")}</p>

      {items == null ? (
        <AdminLoadingState ko={ko} />
      ) : groups.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("admin_finance_archive_empty")} />
      ) : table ? (
        <section className="space-y-2" data-archive-table={table.source_table}>
          <div className="flex flex-wrap items-center gap-2">
            <AdminActionButton
              variant="secondary"
              size="sm"
              onClick={() => {
                currentTableId.current = null;
                setTable(null);
                setPage(null);
                setRowsErr(null);
                setOffset(0);
              }}
            >
              {t("admin_finance_archive_back")}
            </AdminActionButton>
            <h2 className="text-base font-semibold text-sam-fg">
              {table.label} · {table.source_table}
            </h2>
            <a
              className="ml-auto rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-1.5 text-sm font-medium text-sam-fg"
              href={`/api/admin/finance/archive/${encodeURIComponent(table.id)}?format=csv`}
              data-archive-csv="1"
            >
              {t("admin_finance_archive_csv")}
            </a>
          </div>
          <p className="sam-text-helper text-sam-muted">
            {t("admin_finance_archive_col_rows")} {formatAdminNumber(table.row_count)} · {t("admin_finance_archive_col_keep_original")}{" "}
            {table.keep_original_until} · {t("admin_finance_archive_col_keep_archive")} {table.keep_archive_until} · {table.reason}
          </p>
          {rowsErr ? (
            <AdminErrorState ko={ko} code={rowsErr} onRetry={() => void loadRows(table, offset)} />
          ) : rowsLoading && !page ? (
            <AdminLoadingState ko={ko} />
          ) : page && page.rows.length === 0 ? (
            <AdminEmptyState ko={ko} message={t("admin_finance_archive_table_empty")} />
          ) : page ? (
            <>
              <AdminManagementTableViewport>
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      {page.columns.map((c) => (
                        <th key={c} className="whitespace-nowrap border-b border-sam-border bg-sam-app px-2 py-1.5 text-left font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.rows.map((r, i) => (
                      <tr key={i}>
                        {page.columns.map((c) => (
                          <td key={c} className="max-w-[320px] truncate whitespace-nowrap border-b border-sam-border px-2 py-1.5" title={archiveCellText(r[c])}>
                            {archiveCellText(r[c])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
              <div className="flex flex-wrap items-center justify-between gap-2 sam-text-helper text-sam-muted">
                <span>
                  {t("admin_finance_archive_rows_range", {
                    total: formatAdminNumber(page.row_count),
                    from: formatAdminNumber(offset + 1),
                    to: formatAdminNumber(Math.min(page.row_count, offset + page.rows.length)),
                  })}
                </span>
                <span className="flex gap-2">
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    disabled={offset === 0 || rowsLoading}
                    onClick={() => void loadRows(table, Math.max(0, offset - ARCHIVE_ROWS_PAGE_DEFAULT))}
                  >
                    {t("admin_finance_archive_prev")}
                  </AdminActionButton>
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    disabled={offset + page.rows.length >= page.row_count || rowsLoading}
                    onClick={() => void loadRows(table, offset + ARCHIVE_ROWS_PAGE_DEFAULT)}
                  >
                    {t("admin_finance_archive_next")}
                  </AdminActionButton>
                </span>
              </div>
            </>
          ) : null}
        </section>
      ) : (
        <>
          <p className="sam-text-helper text-sam-muted">
            {t("admin_finance_archive_total", {
              groups: String(groups.length),
              tables: String(items.length),
              rows: formatAdminNumber(totalRows),
            })}
          </p>
          <AdminManagementTableViewport>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-sam-app text-left">
                  <th className="px-3 py-2">{t("admin_finance_archive_col_label")}</th>
                  <th className="px-3 py-2 text-right">{t("admin_finance_archive_col_tables")}</th>
                  <th className="px-3 py-2 text-right">{t("admin_finance_archive_col_rows")}</th>
                  <th className="px-3 py-2 text-right">{t("admin_finance_archive_col_stored_kb")}</th>
                  <th className="px-3 py-2 text-right">{t("admin_finance_archive_col_raw_kb")}</th>
                  <th className="px-3 py-2">{t("admin_finance_archive_col_next_deadline")}</th>
                  <th className="px-3 py-2">{t("admin_finance_archive_col_keep_original")}</th>
                  <th className="px-3 py-2">{t("admin_finance_archive_col_keep_archive")}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr
                    key={g.label}
                    className={`cursor-pointer border-t border-sam-border hover:bg-sam-app ${label === g.label ? "bg-sam-app" : ""}`}
                    onClick={() => setLabel(label === g.label ? null : g.label)}
                    data-archive-group={g.label}
                  >
                    <td className="px-3 py-2 font-medium">{g.label} ›</td>
                    <td className="px-3 py-2 text-right">{g.items.length}</td>
                    <td className="px-3 py-2 text-right">{formatAdminNumber(g.rows)}</td>
                    <td className="px-3 py-2 text-right">{kb(g.stored)}</td>
                    <td className="px-3 py-2 text-right">{kb(g.raw)}</td>
                    <td className="px-3 py-2" data-archive-deadline={g.expired ? "overdue" : "ok"}>
                      <DeadlineCell deadline={g.deadline} daysLeft={g.daysLeft} t={t} />
                    </td>
                    <td className="px-3 py-2">{g.keepOriginalUntil ?? "—"}</td>
                    <td className="px-3 py-2">{g.keepArchiveUntil ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
          {openGroup ? (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-sam-fg">{openGroup.label}</h2>
                {openGroup.expired ? (
                  <AdminActionButton
                    variant="danger"
                    size="sm"
                    disabled={requesting}
                    onClick={() => void requestDelete(openGroup.label)}
                    data-archive-delete-request="1"
                  >
                    {t("admin_finance_archive_delete_request")}
                  </AdminActionButton>
                ) : null}
              </div>
              <AdminManagementTableViewport>
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="bg-sam-app text-left">
                      <th className="px-3 py-2">{t("admin_finance_archive_col_table")}</th>
                      <th className="px-3 py-2 text-right">{t("admin_finance_archive_col_rows")}</th>
                      <th className="px-3 py-2">{t("admin_finance_archive_col_original")}</th>
                      <th className="px-3 py-2">{t("admin_finance_archive_col_next_deadline")}</th>
                      <th className="px-3 py-2">{t("admin_finance_archive_col_keep_original")}</th>
                      <th className="px-3 py-2">{t("admin_finance_archive_col_keep_archive")}</th>
                      <th className="px-3 py-2">{t("admin_finance_archive_col_reason")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openGroup.items.map((it) => (
                      <tr
                        key={it.id}
                        className="cursor-pointer border-t border-sam-border hover:bg-sam-app"
                        onClick={() => {
                          setTable(it);
                          setPage(null);
                          setRowsErr(null);
                          setOffset(0);
                          void loadRows(it, 0);
                        }}
                        data-archive-item={it.source_table}
                      >
                        <td className="px-3 py-2 font-medium">{it.source_table} ›</td>
                        <td className="px-3 py-2 text-right">{formatAdminNumber(it.row_count)}</td>
                        <td className="px-3 py-2">
                          {it.original_dropped_at ? t("admin_finance_archive_original_dropped") : t("admin_finance_archive_original_kept")}
                        </td>
                        <td className="px-3 py-2">
                          <DeadlineCell deadline={archiveItemDeadline(it)} daysLeft={archiveDaysLeft(archiveItemDeadline(it))} t={t} />
                        </td>
                        <td className="px-3 py-2">{it.keep_original_until}</td>
                        <td className="px-3 py-2">{it.keep_archive_until}</td>
                        <td className="px-3 py-2">{it.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

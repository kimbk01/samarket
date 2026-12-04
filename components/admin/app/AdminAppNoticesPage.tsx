"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCallback, useEffect, useState } from "react";
import type { AppNoticeRow } from "@/lib/types/settings-db";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  CUSTOMER_CENTER_CONTENT_TYPES,
  parseCustomerCenterContentType,
  type CustomerCenterContentType,
} from "@/lib/notices/customer-center-content";
import { excerptCustomerCenterMarkdown } from "@/lib/notices/customer-center-safe-markdown";
import { notifStatusLabel } from "@/components/admin/points/admin-points-notifications-i18n";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import {
  APP_NOTICE_ADMIN_SORTS,
  APP_NOTICE_ADMIN_STATUSES,
  APP_NOTICE_ADMIN_STATUS_LABEL_KEY,
  resolveAppNoticeAdminStatus,
  type AppNoticeAdminStatus,
} from "@/lib/notices/admin-app-notice-status";
import type { AppNoticeCampaignGroup } from "@/lib/notices/admin-app-notice-campaigns";
import { APP_NOTICE_BOARD_LABEL_KEY, patchAdminAppNotice } from "@/components/admin/app/admin-app-notice-actions";

type AdminNotice = AppNoticeRow & {
  content_type?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  published_at?: string | null;
  archived_at?: string | null;
  updated_at?: string;
  view_count?: number;
  comment_count?: number;
  created_at?: string;
};

const STATUS_TONE: Record<AppNoticeAdminStatus, AdminTone> = {
  live: "success",
  scheduled: "progress",
  ended: "neutral",
  hidden: "warning",
};

/** 목록 조건 (주소 보존) — 분류(`content_type`) · 상태(`status`) · 정렬(`sort`) · 검색어(`q`: 제목, UUID 면 ID). */
const NOTICES_LIST_QUERY_CONFIG = {
  extras: ["content_type"] as const,
  statuses: APP_NOTICE_ADMIN_STATUSES,
  sorts: APP_NOTICE_ADMIN_SORTS,
  defaults: { sort: "created" },
};

const SORT_LABEL_KEY = {
  created: "admin_notice_v3_sort_created",
  updated: "admin_notice_v3_sort_updated",
  views: "admin_notice_v3_sort_views",
} as const;

/**
 * 공지관리 목록 (플랫폼 감사 v3 §3-10) — 서버 페이지·분류·상태·검색·정렬, 알림 열은 현재 쪽 id 로 서버에서 묶어 조회.
 * 행: 수정·숨기기/보이기·보관·삭제(사유+재입력) / 일괄: 숨기기·보관. 불러오기 실패 시 직전 목록 유지.
 */
export function AdminAppNoticesPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const writeAction = useAdminRouteAction("/admin/app/notices");
  const lq = useAdminListQuery<"content_type">(NOTICES_LIST_QUERY_CONFIG);
  const filterTypeRaw = lq.query.extras.content_type;
  const filterType: "all" | CustomerCenterContentType = (CUSTOMER_CENTER_CONTENT_TYPES as readonly string[]).includes(
    filterTypeRaw
  )
    ? (filterTypeRaw as CustomerCenterContentType)
    : "all";
  const [items, setItems] = useState<AdminNotice[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [campaigns, setCampaigns] = useState<Record<string, AppNoticeCampaignGroup>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [moreOpen, setMoreOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useAdminToast();
  const { apiQueryString, refreshKey, refresh } = lq;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    void (async () => {
      try {
        const res = await fetch(`/api/admin/app-notices?${apiQueryString}`, {
          credentials: "include",
          cache: "no-store",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          notices?: AdminNotice[];
          total?: number;
          table_missing?: boolean;
          error?: string;
        };
        if (cancelled) return;
        setTableMissing(Boolean(json.table_missing));
        if (!res.ok || !json.ok) {
          // 실패 시 직전 목록 유지
          setErr({ code: typeof json.error === "string" ? json.error : "load_failed", httpStatus: res.status });
          return;
        }
        const rows = Array.isArray(json.notices) ? json.notices : [];
        setItems(rows);
        setTotal(typeof json.total === "number" ? json.total : rows.length);
        setSelected(new Set());
        setLoaded(true);

        // 알림 열 — 이 쪽의 공지 id 로만 서버에서 묶어 조회 (모든 상태 · 최근 20건 제한 없음)
        if (rows.length === 0) {
          setCampaigns({});
          return;
        }
        const ids = rows.map((r) => String(r.id)).join(",");
        const cr = await fetch(`/api/admin/app-notices/campaign-status?ids=${encodeURIComponent(ids)}`, {
          credentials: "include",
          cache: "no-store",
        });
        const cj = (await cr.json().catch(() => ({}))) as {
          ok?: boolean;
          byNotice?: Record<string, AppNoticeCampaignGroup>;
        };
        if (cancelled) return;
        setCampaigns(cr.ok && cj.ok && cj.byNotice ? cj.byNotice : {});
      } catch {
        if (!cancelled) setErr({ code: "network_error" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // refreshKey = apiQueryString + 새로고침 횟수
  }, [apiQueryString, refreshKey]);

  const runPatch = useCallback(
    async (ids: readonly string[], body: Record<string, unknown>) => {
      setBusy(true);
      let fail = 0;
      for (const id of ids) {
        const r = await patchAdminAppNotice(id, body);
        if (!r.ok) fail += 1;
      }
      setBusy(false);
      setMoreOpen(null);
      if (fail > 0) {
        toast.error(t("admin_notice_v3_action_partial", { ok: String(ids.length - fail), fail: String(fail) }));
      }
      refresh();
    },
    [refresh, t, toast]
  );

  const onToggleVisible = async (n: AdminNotice) => {
    const hide = n.is_active !== false;
    const c = await confirmAdminAction({
      ko,
      action: hide ? "exposeStop" : "resume",
      title: t(hide ? "admin_notice_v3_confirm_hide_title" : "admin_notice_v3_confirm_show_title"),
      description: `${n.title}\n${t(hide ? "admin_notice_v3_confirm_hide_desc" : "admin_notice_v3_confirm_show_desc")}`,
      confirmLabel: t(hide ? "admin_notice_v3_action_hide" : "admin_notice_v3_action_show"),
    });
    if (!c.ok) return;
    await runPatch([n.id], { is_active: !hide });
  };

  const onArchive = async (ids: readonly string[], title: string) => {
    const c = await confirmAdminAction({
      ko,
      action: "disable",
      title: ids.length > 1 ? t("admin_notice_v3_confirm_bulk_archive_title", { count: String(ids.length) }) : t("admin_notice_v3_confirm_archive_title"),
      description: `${title}\n${t("admin_notice_v3_confirm_archive_desc")}`,
      confirmLabel: t("admin_notice_v3_action_archive"),
    });
    if (!c.ok) return;
    await runPatch(ids, { archived: true });
  };

  const onBulkHide = async () => {
    const ids = [...selected];
    const c = await confirmAdminAction({
      ko,
      action: "exposeStop",
      title: t("admin_notice_v3_confirm_bulk_hide_title", { count: String(ids.length) }),
      description: t("admin_notice_v3_confirm_hide_desc"),
      confirmLabel: t("admin_notice_v3_action_hide"),
    });
    if (!c.ok) return;
    await runPatch(ids, { is_active: false });
  };

  const onDelete = async (n: AdminNotice) => {
    const c = await confirmAdminAction({
      ko,
      action: "delete",
      destructive: true,
      retypeValue: n.title,
      title: t("admin_notice_v3_confirm_delete_title"),
      description: `${n.title}\n${t("admin_notice_v3_confirm_delete_desc")}`,
      confirmLabel: adminCta("delete", ko),
    });
    if (!c.ok) return;
    await runPatch([n.id], { soft_delete: true, reason: c.reason ?? "" });
  };

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = items.length > 0 && items.every((n) => selected.has(n.id));
  const canWrite = writeAction.allowed;
  const actionDisabled = busy || !canWrite;
  const actionTitle = canWrite ? undefined : (writeAction.reason ?? undefined);

  const periodText = (n: AdminNotice) => {
    const start = n.starts_at ?? n.published_at ?? n.created_at ?? null;
    const startText = start ? formatAdminManilaDateTime(start) : "—";
    const endText = n.ends_at ? formatAdminManilaDateTime(n.ends_at) : t("admin_notice_v3_period_open");
    return `${startText} ~ ${endText}`;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <AdminPageHeader
        titleKey="admin_menu_notices"
        actions={{
          primary: canWrite ? (
            <AdminActionLink href="/admin/app/notices/create" variant="primary">
              {adminCta("create", ko)}
            </AdminActionLink>
          ) : null,
        }}
      />

      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        showPeriod={false}
        pending={loading}
        searchPlaceholder={t("admin_cc_search_ph")}
      >
        <div className="flex flex-wrap items-center gap-1 pb-1">
          <AdminChipButton selected={filterType === "all"} onClick={() => lq.setExtra("content_type", "")}>
            {t("admin_cc_filter_all")}
          </AdminChipButton>
          {CUSTOMER_CENTER_CONTENT_TYPES.map((type) => (
            <AdminChipButton
              key={type}
              selected={filterType === type}
              onClick={() => lq.setExtra("content_type", type)}
            >
              {t(APP_NOTICE_BOARD_LABEL_KEY[type])}
            </AdminChipButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1 pb-1">
          <AdminChipButton selected={!lq.query.status} onClick={() => lq.setStatus("")}>
            {t("admin_notice_v3_status_all")}
          </AdminChipButton>
          {APP_NOTICE_ADMIN_STATUSES.map((s) => (
            <AdminChipButton key={s} selected={lq.query.status === s} onClick={() => lq.setStatus(s)}>
              {t(APP_NOTICE_ADMIN_STATUS_LABEL_KEY[s])}
            </AdminChipButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1 pb-1">
          <span className="text-[12px] text-sam-muted">{t("admin_notice_v3_sort_label")}</span>
          {APP_NOTICE_ADMIN_SORTS.map((s) => (
            <AdminChipButton key={s} selected={(lq.query.sort || "created") === s} onClick={() => lq.setSort(s)}>
              {t(SORT_LABEL_KEY[s])}
            </AdminChipButton>
          ))}
        </div>
      </AdminFilterBar>

      {err ? <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={refresh} /> : null}

      {selected.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2">
          <span className="text-[13px] text-sam-fg">
            {t("admin_notice_v3_bulk_selected", { count: String(selected.size) })}
          </span>
          <AdminGuardedButton
            guardPath="/admin/app/notices"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void onBulkHide()}
          >
            {t("admin_notice_v3_action_hide")}
          </AdminGuardedButton>
          <AdminGuardedButton
            guardPath="/admin/app/notices"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void onArchive([...selected], t("admin_notice_v3_bulk_selected", { count: String(selected.size) }))}
          >
            {t("admin_notice_v3_action_archive")}
          </AdminGuardedButton>
        </div>
      ) : null}

      {loading && !loaded ? (
        <AdminLoadingState ko={ko} label={t("admin_dashboard_loading")} />
      ) : !loaded ? null : tableMissing ? (
        <AdminEmptyState ko={ko} message={t("admin_notice_v3_unavailable")} />
      ) : items.length === 0 ? (
        lq.isFiltered ? (
          <AdminEmptyState ko={ko} onReset={lq.reset} />
        ) : (
          <AdminEmptyState ko={ko} message={t("admin_cc_list_empty")} />
        )
      ) : (
        <>
          <AdminManagementTableViewport>
            <table className="min-w-full text-left text-[13px]">
              <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                <tr>
                  <th className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={t("admin_notice_v3_select_all")}
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((n) => n.id)))}
                    />
                  </th>
                  <th className="px-3 py-2">{t("admin_cc_col_type")}</th>
                  <th className="px-3 py-2">{t("admin_notice_v3_col_title")}</th>
                  <th className="px-3 py-2">{t("admin_cc_col_status")}</th>
                  <th className="px-3 py-2">{t("admin_notice_v3_col_period")}</th>
                  <th className="px-3 py-2">{t("admin_cc_col_views")}</th>
                  <th className="px-3 py-2">{t("admin_cc_col_comments")}</th>
                  <th className="px-3 py-2">{t("admin_cc_col_campaign")}</th>
                  <th className="px-3 py-2">{t("admin_notice_v3_col_updated")}</th>
                  <th className="px-3 py-2">{t("admin_notice_v3_col_manage")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((n) => {
                  const contentType = parseCustomerCenterContentType(n.content_type, "notice");
                  const status = resolveAppNoticeAdminStatus(n);
                  const camp = campaigns[n.id];
                  const excerpt = excerptCustomerCenterMarkdown(String(n.body ?? ""), 80);
                  const visible = n.is_active !== false;
                  return (
                    <tr key={n.id} className="border-b border-sam-border-soft align-top hover:bg-sam-app/60">
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={n.title}
                          checked={selected.has(n.id)}
                          onChange={() => toggleSelect(n.id)}
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{t(APP_NOTICE_BOARD_LABEL_KEY[contentType])}</td>
                      <td className="max-w-[280px] px-3 py-2">
                        <AdminActionLink
                          href={`/admin/app/notices/${encodeURIComponent(n.id)}`}
                          variant="ghost"
                          size="sm"
                          className="h-auto whitespace-normal px-0 text-left"
                        >
                          {n.title}
                        </AdminActionLink>
                        {excerpt ? <p className="mt-0.5 line-clamp-1 text-[12px] text-sam-muted">{excerpt}</p> : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AdminToneBadge tone={STATUS_TONE[status]}>{t(APP_NOTICE_ADMIN_STATUS_LABEL_KEY[status])}</AdminToneBadge>
                        {n.archived_at ? (
                          <span className="ml-1 text-[12px] text-sam-muted">{t("admin_notice_v3_archived")}</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">{periodText(n)}</td>
                      <td className="px-3 py-2 tabular-nums">{Number(n.view_count ?? 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{Number(n.comment_count ?? 0)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                        {camp
                          ? `${notifStatusLabel(t, camp.latest.status)}${camp.latest.at ? ` · ${formatAdminManilaDateTime(camp.latest.at)}` : ""}`
                          : t("admin_cc_campaign_none")}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                        {formatAdminManilaDateTime(n.updated_at ?? n.created_at ?? null)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <AdminActionLink
                            href={`/admin/app/notices/${encodeURIComponent(n.id)}/edit`}
                            variant="ghost"
                            size="sm"
                          >
                            {adminCta("edit", ko)}
                          </AdminActionLink>
                          <AdminActionButton
                            variant="ghost"
                            size="sm"
                            disabled={actionDisabled}
                            title={actionTitle}
                            onClick={() => void onToggleVisible(n)}
                          >
                            {t(visible ? "admin_notice_v3_action_hide" : "admin_notice_v3_action_show")}
                          </AdminActionButton>
                          <AdminActionButton
                            variant="quiet"
                            size="sm"
                            aria-expanded={moreOpen === n.id}
                            aria-label={t("admin_notice_v3_action_more")}
                            onClick={() => setMoreOpen((cur) => (cur === n.id ? null : n.id))}
                          >
                            ⋯
                          </AdminActionButton>
                        </div>
                        {moreOpen === n.id ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {!n.archived_at ? (
                              <AdminActionButton
                                variant="secondary"
                                size="sm"
                                disabled={actionDisabled}
                                title={actionTitle}
                                onClick={() => void onArchive([n.id], n.title)}
                              >
                                {t("admin_notice_v3_action_archive")}
                              </AdminActionButton>
                            ) : null}
                            <AdminActionButton
                              variant="danger"
                              size="sm"
                              disabled={actionDisabled}
                              title={actionTitle}
                              onClick={() => void onDelete(n)}
                            >
                              {adminCta("delete", ko)}
                            </AdminActionButton>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
          <AdminPagination
            ko={ko}
            page={lq.query.page}
            size={lq.query.size}
            total={total}
            onPageChange={lq.setPage}
            onSizeChange={lq.setSize}
            disabled={loading}
          />
        </>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import type { PlatformEventRow } from "@/lib/platform-events/types";
import {
  formatPromotionAdminSchedule,
  promotionOperatorStatusLabel,
  promotionOperatorStatusTone,
  resolveEventOperatorStatus,
} from "@/lib/admin/promotion-operation-status";
import { promotionAdminActionLabel } from "@/lib/admin/promotion-operation-actions";
import { eventEditHref } from "@/lib/admin/promotion-ownership-visibility";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import type { MessageKey } from "@/lib/i18n/messages";
import { adminOperatorRowClassFromPromotionStatus } from "@/lib/admin/admin-operator-row-presentation";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { AdminDomainScopeSelect } from "@/components/admin/ui/AdminDomainScopeSelect";
import { ADMIN_DOMAIN_SCOPE_QUERY_KEY } from "@/lib/admin/list-query/admin-domain-scope";
import { translateBy } from "@/lib/i18n/translate-by";

type ListEventRow = PlatformEventRow & { channelSummary?: string; enabledChannels?: string[] };

/** 목록 상태 거름 값 = API `status` (route.ts `EVENT_LIST_STATUSES`) */
const EVENT_LIST_STATUSES = ["draft", "live", "scheduled", "ended", "archived"] as const;
const EVENT_LIST_STATUS_LABEL: Record<(typeof EVENT_LIST_STATUSES)[number], MessageKey> = {
  draft: "admin_pv3_event_status_draft",
  live: "admin_pv3_event_status_live",
  scheduled: "admin_pv3_event_status_scheduled",
  ended: "admin_pv3_event_status_ended",
  archived: "admin_pv3_event_status_archived",
};
const CHANNEL_LABEL: Record<string, MessageKey> = {
  popup: "admin_platform_events_channel_popup",
  banner: "admin_platform_events_channel_banner",
  push: "admin_platform_events_summary_push",
  bell: "admin_platform_events_summary_bell",
};

/** 표준 관리자 표 셀 (CommunityTable 과 같은 간격) */
const TH = "whitespace-nowrap px-3 py-2 font-semibold";
const TD = "px-3 py-2 align-top";

/** 목록 조건 (주소 보존) — 제목 검색(`q`) · 상태 · 서비스(G-06 `?domain=`). 모두 서버에서 거른다. */
const EVENTS_LIST_QUERY_CONFIG = {
  statuses: EVENT_LIST_STATUSES,
  extras: [ADMIN_DOMAIN_SCOPE_QUERY_KEY] as const,
};

/**
 * 이벤트 목록 (R7) — 서버 페이지(`limit`/`offset` → `total`) · 쪽·크기는 주소에 보존.
 * 거름 = 제목 검색 · 상태(초안/노출 중/예약/종료/보관) · 서비스 (플랫폼 감사 v3 §3-1). 불러오기 실패 시 직전 목록은 지우지 않는다.
 * 표 = 제목 · 상태 · 기간 · 노출 채널 배지 · 출처(운영/매장 신청) · 수정일 · [상세]. (모든 행이 같던 「목적지」 열은 뺐다)
 */
export function AdminPlatformEventsListClient() {
  const { safeT, language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const ko = lang !== "en";
  /** G-18: 이벤트 만들기(POST) = ads 키 (접근표 action — API 403 과 같은 판정) */
  const adminAction = useAdminRouteAction("/admin/platform-events");
  const lq = useAdminListQuery<typeof ADMIN_DOMAIN_SCOPE_QUERY_KEY>(EVENTS_LIST_QUERY_CONFIG);
  const [events, setEvents] = useState<ListEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const { refreshKey, apiQueryString } = lq;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const res = await fetch(`/api/admin/platform-events?${apiQueryString}`, { credentials: "same-origin" });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          events?: ListEventRow[];
          total?: number;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok) {
          setError({ code: json.error || "load_failed", httpStatus: res.status });
          return;
        }
        const rows = json.events ?? [];
        setEvents(rows);
        setTotal(typeof json.total === "number" ? json.total : rows.length);
        setLoaded(true);
      } catch {
        if (!cancelled) setError({ code: "network_error" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // refreshKey = apiQueryString + 새로고침 횟수
  }, [apiQueryString, refreshKey]);

  return (
    <div className="space-y-4 p-4" data-admin-platform-events-list="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold">
            {t("admin_menu_promotion_events")}
          </h1>
          <p
            className="mt-1 max-w-2xl text-sm text-sam-muted"
            data-admin-event-architecture-note="1"
          >
            {safeT("admin_platform_events_list_desc")}
          </p>
        </div>
        {adminAction.allowed ? (
          <AdminActionLink
            href="/admin/platform-events/new"
            variant="primary"
            data-admin-event-create-cta="1"
          >
            {promotionAdminActionLabel("CREATE", lang)}
          </AdminActionLink>
        ) : (
          <AdminActionButton
            variant="primary"
            disabled
            title={adminAction.reason ?? undefined}
            data-admin-event-create-cta="1"
          >
            {promotionAdminActionLabel("CREATE", lang)}
          </AdminActionButton>
        )}
      </div>
      {!adminAction.allowed && adminAction.reason ? (
        <p className="text-[12px] text-sam-muted" data-admin-action-denied="1">
          {adminAction.reason}
        </p>
      ) : null}

      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        showPeriod={false}
        searchPlaceholder={t("admin_pv3_event_search_ph")}
        pending={loading}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          label: translateBy(lang, "admin_status"),
          options: [
            { value: "", label: translateBy(lang, "admin_cm_filter_all_status") },
            ...EVENT_LIST_STATUSES.map((st) => ({ value: st, label: t(EVENT_LIST_STATUS_LABEL[st]) })),
          ],
        }}
      >
        <div data-admin-events-domain-filter="1">
          <AdminDomainScopeSelect
            ko={ko}
            value={lq.query.extras.domain}
            onChange={(v) => lq.setExtra(ADMIN_DOMAIN_SCOPE_QUERY_KEY, v)}
            includesGlobalNote
          />
        </div>
      </AdminFilterBar>

      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={lq.refresh} />
      ) : null}
      {loading && !loaded ? (
        <AdminLoadingState ko={ko} />
      ) : !loaded ? null : events.length === 0 && lq.isFiltered ? (
        <AdminEmptyState ko={ko} onReset={lq.reset} />
      ) : events.length === 0 ? (
        <AdminEmptyState
          ko={ko}
          message={safeT("admin_platform_events_empty")}
        />
      ) : (
        <>
        <AdminManagementTableViewport>
          <table className="min-w-full border-collapse text-[13px]" data-admin-event-table="1">
            <thead>
              <tr className="border-b border-sam-border bg-sam-app text-left text-[12px] text-sam-muted">
                <th className={TH}>{translateBy(lang, "admin_event")}</th>
                <th className={TH}>{translateBy(lang, "admin_status")}</th>
                <th className={TH}>{translateBy(lang, "admin_schedule")}</th>
                <th className={TH}>{translateBy(lang, "admin_channels")}</th>
                <th className={TH}>{t("admin_pv3_event_col_source")}</th>
                <th className={TH}>{translateBy(lang, "admin_ops_doc_log_update")}</th>
                <th className={`${TH} text-right`}>{translateBy(lang, "admin_posts_col_manage")}</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => {
                const op = resolveEventOperatorStatus({
                  status: ev.status,
                  startsAt: ev.startsAt,
                  endsAt: ev.endsAt,
                });
                return (
                  <tr
                    key={ev.id}
                    className={`border-b border-sam-border last:border-b-0 ${adminOperatorRowClassFromPromotionStatus(op)}`}
                    data-admin-event-row={ev.id}
                    data-admin-op-status={op}
                  >
                    <td className={`${TD} min-w-[220px]`}>
                      <Link
                        href={eventEditHref(ev.id)}
                        className="block text-[14px] font-semibold text-sam-fg hover:underline"
                        data-admin-event-edit-link="1"
                      >
                        {ev.title}
                      </Link>
                      {/* 보조 정보 — 보관·고정·카테고리·정렬·썸네일 누락 */}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-sam-muted">
                        {ev.archivedAt ? (
                          <span data-admin-event-archived="1">
                            <AdminToneBadge tone="neutral">
                              {safeT("admin_platform_event_list_archived")}
                            </AdminToneBadge>
                          </span>
                        ) : null}
                        {ev.isPinned ? (
                          <span data-admin-event-pinned="1">
                            <AdminToneBadge tone="progress">
                              {safeT("platform_event_board_pinned")}
                            </AdminToneBadge>
                          </span>
                        ) : null}
                        {ev.category ? (
                          <span data-admin-event-category="1">
                            {safeT("admin_platform_event_list_category")}
                            : {ev.category}
                          </span>
                        ) : null}
                        {typeof ev.sortOrder === "number" && ev.sortOrder !== 0 ? (
                          <span data-admin-event-sort-order="1">
                            {safeT("admin_platform_event_list_sort_order")}
                            : {ev.sortOrder}
                          </span>
                        ) : null}
                        {!ev.thumbnailUrl ? (
                          <span data-admin-event-thumbnail-missing="1">
                            {safeT("admin_platform_event_list_thumbnail_missing")}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>
                      <AdminToneBadge tone={promotionOperatorStatusTone(op)}>
                        {promotionOperatorStatusLabel(op, lang)}
                      </AdminToneBadge>
                    </td>
                    <td className={`${TD} whitespace-nowrap text-sam-muted`}>
                      {formatPromotionAdminSchedule(ev.startsAt, lang)} –{" "}
                      {formatPromotionAdminSchedule(ev.endsAt, lang)}
                    </td>
                    <td className={TD} data-admin-event-channel-summary="1">
                      {ev.enabledChannels && ev.enabledChannels.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {ev.enabledChannels.map((ch) => (
                            <AdminToneBadge key={ch} tone="progress">
                              {CHANNEL_LABEL[ch] ? t(CHANNEL_LABEL[ch]) : ch}
                            </AdminToneBadge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-sam-muted">{translateBy(lang, "admin_no_channels")}</span>
                      )}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-sam-muted`} data-admin-event-source="1">
                      {ev.sourceOwnerRequestId ? t("admin_pv3_event_source_store") : t("admin_pv3_event_source_ops")}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-sam-muted`}>
                      {ev.updatedAt ? formatPromotionAdminSchedule(ev.updatedAt, lang) : "—"}
                    </td>
                    <td className={`${TD} text-right`}>
                      <AdminActionLink
                        href={eventEditHref(ev.id)}
                        variant="secondary"
                        size="sm"
                        data-admin-event-detail-cta="1"
                      >
                        {adminCta("detail", ko)}
                      </AdminActionLink>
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

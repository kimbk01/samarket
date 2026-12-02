"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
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
import {
  eventDistributionHref,
  eventEditHref,
  eventIsContentDestinationCopy,
  eventPreviewHref,
} from "@/lib/admin/promotion-ownership-visibility";
import { adminOperatorRowClassFromPromotionStatus } from "@/lib/admin/admin-operator-row-presentation";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { AdminDomainScopeSelect } from "@/components/admin/ui/AdminDomainScopeSelect";
import { ADMIN_DOMAIN_SCOPE_QUERY_KEY } from "@/lib/admin/list-query/admin-domain-scope";
import { translateBy } from "@/lib/i18n/translate-by";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

type ListEventRow = PlatformEventRow & { channelSummary?: string };

/** 표준 관리자 표 셀 (CommunityTable 과 같은 간격) */
const TH = "whitespace-nowrap px-3 py-2 font-semibold";
const TD = "px-3 py-2 align-top";

/** 목록 조건 (주소 보존) — 도메인(G-06 `?domain=`, 재감사 B). */
const EVENTS_LIST_QUERY_CONFIG = { extras: [ADMIN_DOMAIN_SCOPE_QUERY_KEY] as const };

/**
 * 이벤트 목록 (R7) — 서버 페이지(`limit`/`offset` → `total`) · 쪽·크기는 주소에 보존.
 * 필터 = 도메인만 (`?domain=` — 배포 채널·연결 팝업·매장 출처로 판정, 전체 노출 포함). 불러오기 실패 시 직전 목록은 지우지 않는다.
 * 목록은 표(제목·상태·기간·채널·목적지·수정·관리)로 보여 준다.
 */
/**
 * `lockedDomain` = 범위판(`/admin/community/events`) — 요청에 항상 `domain=<고정값>`(기존 G-06 거름) · 도메인 고르기 숨김.
 * 없으면 공통 화면(`/admin/platform-events`) 동작 그대로.
 */
export function AdminPlatformEventsListClient({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain } = {}) {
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
  const { refreshKey } = lq;
  /** 범위판이면 이벤트 수정·미리보기·노출 설정·만들기 링크를 범위판 주소로 */
  const scoped = (href: string) => adsConsoleScopedHref(href, lockedDomain);
  const apiQueryString = useMemo(() => {
    if (!lockedDomain) return lq.apiQueryString;
    const q = new URLSearchParams(lq.apiQueryString);
    q.set(ADMIN_DOMAIN_SCOPE_QUERY_KEY, lockedDomain);
    return q.toString();
  }, [lq.apiQueryString, lockedDomain]);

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
            href={scoped("/admin/platform-events/new")}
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

      {lockedDomain ? (
        <AdsConsoleDomainLockNote domain={lockedDomain} />
      ) : (
        <div className="flex flex-wrap items-end gap-3" data-admin-events-domain-filter="1">
          <AdminDomainScopeSelect
            ko={ko}
            value={lq.query.extras.domain}
            onChange={(v) => lq.setExtra(ADMIN_DOMAIN_SCOPE_QUERY_KEY, v)}
            includesGlobalNote
          />
        </div>
      )}

      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={lq.refresh} />
      ) : null}
      {loading && !loaded ? (
        <AdminLoadingState ko={ko} />
      ) : !loaded ? null : events.length === 0 ? (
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
                <th className={TH}>{translateBy(lang, "admin_destination")}</th>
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
                        href={scoped(eventEditHref(ev.id))}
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
                    <td className={`${TD} text-sam-muted`} data-admin-event-channel-summary="1">
                      {ev.channelSummary ??
                        (translateBy(lang, "admin_no_channels"))}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-sam-muted`}>
                      {translateBy(lang, "admin_event_detail")}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-sam-muted`}>
                      {ev.updatedAt ? formatPromotionAdminSchedule(ev.updatedAt, lang) : "—"}
                    </td>
                    <td className={`${TD} text-right`}>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <AdminActionLink href={scoped(eventPreviewHref(ev.id))} variant="ghost" size="sm">
                          {promotionAdminActionLabel("PREVIEW", lang)}
                        </AdminActionLink>
                        <AdminActionLink
                          href={scoped(eventDistributionHref(ev.id))}
                          variant="ghost"
                          size="sm"
                          data-admin-event-exposure-cta="1"
                        >
                          {promotionAdminActionLabel("CONFIGURE_EXPOSURE", lang)}
                        </AdminActionLink>
                      </div>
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

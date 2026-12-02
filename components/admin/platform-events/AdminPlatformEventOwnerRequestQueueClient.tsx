"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import {
  PLATFORM_EVENT_OWNER_REQUEST_STATUSES,
  isOwnerEventPromoPendingStatus,
  normalizeOwnerEventPromoStatusFilter,
  type PlatformEventOwnerRequestRow,
} from "@/lib/platform-event-owner-requests/types";
import {
  formatPromotionAdminSchedule,
  ownerRequestOperatorStatusLabel,
  resolveOwnerRequestOperatorStatus,
} from "@/lib/admin/promotion-operation-status";
import { translateBy } from "@/lib/i18n/translate-by";

/**
 * 목록 조건 (주소 보존) — 상태(+ `pending` = 제출·심사 중) · 매장 이름 검색(`q`) · 신청일(`from`/`to`). 모두 서버에서 거른다.
 * 플랫폼 운영 홈 「사장님 이벤트 신청 대기」 숫자 칸 = `?status=pending`.
 */
/** 대기(제출·심사 중)는 `pending` 하나로만 고른다 — 두 값을 따로 두지 않는다 (재감사 2026-12-02) */
const OWNER_REQUEST_NON_PENDING_STATUSES = PLATFORM_EVENT_OWNER_REQUEST_STATUSES.filter((s) => !isOwnerEventPromoPendingStatus(s));
const OWNER_REQUEST_FILTER_STATUSES = ["pending", ...OWNER_REQUEST_NON_PENDING_STATUSES] as const;
const OWNER_REQUEST_LIST_QUERY_CONFIG = { statuses: OWNER_REQUEST_FILTER_STATUSES };

/** 상태 배지 색 — 대기(제출·심사 중) · 수정 요청 · 승인 · 반려·취소 · 초안 */
function ownerRequestTone(status: string): AdminTone {
  switch (status) {
    case "submitted":
    case "under_review":
      return "waiting";
    case "revision_required":
      return "warning";
    case "approved":
      return "success";
    case "rejected":
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}

const CHANNEL_KEYS: readonly { key: keyof PlatformEventOwnerRequestRow["requestedChannels"]; label: MessageKey }[] = [
  { key: "popup", label: "admin_platform_events_channel_popup" },
  { key: "banner", label: "admin_platform_events_channel_banner" },
  { key: "push", label: "admin_platform_events_summary_push" },
  { key: "bell", label: "admin_platform_events_summary_bell" },
];

/** 표준 관리자 표 셀 (CommunityTable 과 같은 간격) */
const TH = "whitespace-nowrap px-3 py-2 font-semibold";
const TD = "px-3 py-2 align-top";

/**
 * 오너 이벤트 요청 큐 (R7) — 서버 페이지(`limit`/`offset` → `total`) · 쪽·크기·상태 주소 보존.
 * 불러오기 실패 시 직전 목록 유지. 표 = 매장 · 제목 · 희망 기간 · 요청 채널 배지 · 신청일 · 상태 · [상세] (플랫폼 감사 v3 §3-2).
 */
export function AdminPlatformEventOwnerRequestQueueClient() {
  const { safeT, language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const ko = lang !== "en";
  const lq = useAdminListQuery(OWNER_REQUEST_LIST_QUERY_CONFIG);
  const searchParams = useSearchParams();
  const rawStatus = searchParams.get("status");
  /** 하위 호환: 옛 주소 `status=submitted,under_review`(또는 `submitted`·`under_review` 하나) → `pending` 으로 바꿔 둔다 */
  useEffect(() => {
    if (!rawStatus || rawStatus === "pending") return;
    const normalized = normalizeOwnerEventPromoStatusFilter(rawStatus);
    if (normalized === "pending" || isOwnerEventPromoPendingStatus(normalized)) lq.setStatus("pending");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소 값이 바뀔 때만
  }, [rawStatus]);
  const [items, setItems] = useState<PlatformEventOwnerRequestRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; httpStatus?: number } | null>(null);
  const { apiQueryString, refreshKey, refresh } = lq;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const res = await fetch(`/api/admin/platform-event-owner-requests?${apiQueryString}`, {
          credentials: "same-origin",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          items?: PlatformEventOwnerRequestRow[];
          total?: number;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok) {
          setError({ code: json.error || "load_failed", httpStatus: res.status });
          return;
        }
        const rows = json.items ?? [];
        setItems(rows);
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
    <div className="space-y-4 p-4" data-admin-event-owner-request-queue="1">
      <div>
        <h1 className="text-[16px] font-semibold">
          {t("admin_menu_promotion_owner_requests")}
        </h1>
        <p className="mt-1 text-sm text-sam-muted" data-admin-owner-request-boundary="1">
          {safeT("admin_promotion_owner_request_boundary")}
        </p>
      </div>
      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        searchPlaceholder={t("admin_pv3_owner_req_search_ph")}
        pending={loading}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          label: translateBy(lang, "admin_status"),
          options: [
            { value: "", label: translateBy(lang, "admin_cm_filter_all_status") },
            { value: "pending", label: t("admin_pv3_owner_req_status_pending") },
            ...OWNER_REQUEST_NON_PENDING_STATUSES.map((s) => ({
              value: s,
              label: ownerRequestOperatorStatusLabel(resolveOwnerRequestOperatorStatus(s), lang),
            })),
          ],
        }}
      />
      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={refresh} />
      ) : null}
      {loading && !loaded ? (
        <AdminLoadingState ko={ko} />
      ) : !loaded ? null : items.length === 0 && lq.isFiltered ? (
        <AdminEmptyState ko={ko} onReset={lq.reset} />
      ) : items.length === 0 ? (
        <AdminEmptyState
          ko={ko}
          message={safeT("admin_promotion_owner_request_empty")}
        />
      ) : (
        <>
          <AdminManagementTableViewport>
            <table className="min-w-full border-collapse text-[13px]" data-admin-owner-request-table="1">
              <thead>
                <tr className="border-b border-sam-border bg-sam-app text-left text-[12px] text-sam-muted">
                  <th className={TH}>{t("admin_pv3_owner_req_col_store")}</th>
                  <th className={TH}>{translateBy(lang, "admin_meeting_engine_col_title")}</th>
                  <th className={TH}>{t("admin_pv3_owner_req_col_period")}</th>
                  <th className={TH}>{translateBy(lang, "admin_requested_channels")}</th>
                  <th className={TH}>{t("admin_pv3_owner_req_col_submitted")}</th>
                  <th className={TH}>{translateBy(lang, "admin_status")}</th>
                  <th className={`${TH} text-right`}>{translateBy(lang, "admin_posts_col_manage")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const op = resolveOwnerRequestOperatorStatus(item.requestStatus);
                  const channels = CHANNEL_KEYS.filter((c) => item.requestedChannels[c.key]);
                  return (
                    <tr key={item.id} className="border-b border-sam-border last:border-b-0" data-admin-owner-request-row={item.id}>
                      <td className={`${TD} min-w-[140px] text-sam-fg`} data-admin-owner-request-store="1">
                        {item.storeName || t("admin_pv3_owner_req_store_unknown")}
                      </td>
                      <td className={`${TD} min-w-[200px] font-medium text-sam-fg`}>{item.title || "—"}</td>
                      <td className={`${TD} whitespace-nowrap text-[12px] text-sam-muted`}>
                        {formatPromotionAdminSchedule(item.requestedStartsAt, lang)} –{" "}
                        {formatPromotionAdminSchedule(item.requestedEndsAt, lang)}
                      </td>
                      <td className={TD}>
                        {channels.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {channels.map((c) => (
                              <AdminToneBadge key={c.key} tone="neutral">
                                {t(c.label)}
                              </AdminToneBadge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[12px] text-sam-muted">{translateBy(lang, "admin_stores_fee_ladder_unset")}</span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap text-[12px] text-sam-muted`}>
                        {formatAdminManilaDateTime(item.submittedAt ?? item.createdAt)}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <AdminToneBadge tone={ownerRequestTone(item.requestStatus)}>
                          {ownerRequestOperatorStatusLabel(op, lang)}
                        </AdminToneBadge>
                      </td>
                      <td className={`${TD} text-right`}>
                        <AdminActionLink
                          href={`/admin/platform-event-owner-requests/${encodeURIComponent(item.id)}`}
                          variant="secondary"
                          size="sm"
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

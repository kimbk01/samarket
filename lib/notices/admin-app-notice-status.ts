/**
 * 공지관리 상태 (플랫폼 감사 v3 §3-10 · Owner 「권장안대로 진행」 2026-12-02).
 * 게시 중 / 예약 / 종료 / 숨김 — `is_active` + `starts_at`/`ends_at` (+ 보관·삭제 = 숨김) 하나로 정한다.
 * 고객 화면 판정 `isCustomerCenterContentPublishedNow` 와 같은 조건(게시 중 ⇔ 고객에게 보임).
 * 순수 함수 — 서버·클라이언트 어디서나 import 가능.
 */

export const APP_NOTICE_ADMIN_STATUSES = ["live", "scheduled", "ended", "hidden"] as const;
export type AppNoticeAdminStatus = (typeof APP_NOTICE_ADMIN_STATUSES)[number];

export function parseAppNoticeAdminStatus(raw: string | null | undefined): AppNoticeAdminStatus | null {
  return (APP_NOTICE_ADMIN_STATUSES as readonly string[]).includes(String(raw ?? ""))
    ? (raw as AppNoticeAdminStatus)
    : null;
}

export function resolveAppNoticeAdminStatus(
  row: {
    is_active?: boolean | null;
    starts_at?: string | null;
    ends_at?: string | null;
    archived_at?: string | null;
    deleted_at?: string | null;
  },
  nowMs: number = Date.now()
): AppNoticeAdminStatus {
  if (row.deleted_at || row.archived_at || row.is_active === false) return "hidden";
  const start = row.starts_at ? Date.parse(String(row.starts_at)) : NaN;
  if (Number.isFinite(start) && start > nowMs) return "scheduled";
  const end = row.ends_at ? Date.parse(String(row.ends_at)) : NaN;
  if (Number.isFinite(end) && end < nowMs) return "ended";
  return "live";
}

/** 상태 → 카탈로그 키 (화면은 `t(key)`) */
export const APP_NOTICE_ADMIN_STATUS_LABEL_KEY = {
  live: "admin_notice_v3_status_live",
  scheduled: "admin_notice_v3_status_scheduled",
  ended: "admin_notice_v3_status_ended",
  hidden: "admin_notice_v3_status_hidden",
} as const satisfies Record<AppNoticeAdminStatus, string>;

export const APP_NOTICE_ADMIN_SORTS = ["created", "updated", "views"] as const;
export type AppNoticeAdminSort = (typeof APP_NOTICE_ADMIN_SORTS)[number];

export function appNoticeAdminSortColumn(raw: string | null | undefined): "created_at" | "updated_at" | "view_count" {
  if (raw === "updated") return "updated_at";
  if (raw === "views") return "view_count";
  return "created_at";
}

type StatusFilterable<Q> = {
  eq(column: string, value: unknown): Q;
  is(column: string, value: null): Q;
  or(filters: string): Q;
  gt(column: string, value: string): Q;
  lt(column: string, value: string): Q;
};

/** 서버 목록 상태 거름 — `resolveAppNoticeAdminStatus` 와 같은 조건을 PostgREST 조건으로. */
export function applyAppNoticeStatusFilter<Q extends StatusFilterable<Q>>(
  q: Q,
  status: AppNoticeAdminStatus | null,
  nowIso: string
): Q {
  if (!status) return q;
  if (status === "hidden") return q.or("is_active.eq.false,archived_at.not.is.null");
  let next = q.eq("is_active", true).is("archived_at", null);
  if (status === "scheduled") return next.gt("starts_at", nowIso);
  next = next.or(`starts_at.is.null,starts_at.lte.${nowIso}`);
  if (status === "ended") return next.lt("ends_at", nowIso);
  return next.or(`ends_at.is.null,ends_at.gte.${nowIso}`);
}

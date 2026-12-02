/**
 * Support case domain types — DB row shapes + status enums.
 */

export const SUPPORT_CASE_STATUSES = [
  "OPEN",
  "WAITING_ADMIN",
  "WAITING_USER",
  "RESOLVED",
  "ARCHIVED",
] as const;

export type SupportCaseStatus = (typeof SUPPORT_CASE_STATUSES)[number];

/**
 * Admin Support queue filter SSOT — UI chips and `/api/admin/support/cases` whitelist
 * both read this list (DEF-03: route whitelist drifted from UI and dropped ACTIONABLE).
 */
export const ADMIN_SUPPORT_LIST_FILTERS = [
  "ALL",
  "ACTIONABLE",
  "MEMBER",
  "OWNER",
  "UNASSIGNED",
  "WAITING_ADMIN",
  "WAITING_USER",
  "RESOLVED",
] as const;

export type AdminSupportListFilter = (typeof ADMIN_SUPPORT_LIST_FILTERS)[number];

export function isAdminSupportListFilter(value: string): value is AdminSupportListFilter {
  return (ADMIN_SUPPORT_LIST_FILTERS as readonly string[]).includes(value);
}

/**
 * Admin console status tabs SSOT (console redesign). Each tab = one status set; secondary
 * filters (audience / category group / assignee / 24h+) narrow inside a tab.
 */
export const ADMIN_SUPPORT_TABS = ["ACTIONABLE", "WAITING_USER", "RESOLVED", "ARCHIVED", "ALL"] as const;
export type AdminSupportTab = (typeof ADMIN_SUPPORT_TABS)[number];

export const ADMIN_SUPPORT_TAB_STATUSES: Record<AdminSupportTab, readonly SupportCaseStatus[] | null> = {
  ACTIONABLE: ["OPEN", "WAITING_ADMIN"],
  WAITING_USER: ["WAITING_USER"],
  RESOLVED: ["RESOLVED"],
  ARCHIVED: ["ARCHIVED"],
  ALL: null,
};

export function isAdminSupportTab(value: string): value is AdminSupportTab {
  return (ADMIN_SUPPORT_TABS as readonly string[]).includes(value);
}

/** Legacy `?filter=` deep links (dashboard tiles, Action Center) → tab + secondary filter. */
export function adminSupportTabFromLegacyFilter(filter: string | null | undefined): {
  tab: AdminSupportTab;
  audience: "MEMBER" | "OWNER" | null;
  assignee: "UNASSIGNED" | null;
} {
  switch (String(filter ?? "").trim().toUpperCase()) {
    case "ACTIONABLE":
    case "WAITING_ADMIN":
      return { tab: "ACTIONABLE", audience: null, assignee: null };
    case "WAITING_USER":
      return { tab: "WAITING_USER", audience: null, assignee: null };
    case "RESOLVED":
      return { tab: "RESOLVED", audience: null, assignee: null };
    case "ARCHIVED":
      return { tab: "ARCHIVED", audience: null, assignee: null };
    case "MEMBER":
      return { tab: "ACTIONABLE", audience: "MEMBER", assignee: null };
    case "OWNER":
      return { tab: "ACTIONABLE", audience: "OWNER", assignee: null };
    case "UNASSIGNED":
      return { tab: "ACTIONABLE", audience: null, assignee: "UNASSIGNED" };
    case "ALL":
      return { tab: "ALL", audience: null, assignee: null };
    default:
      return { tab: "ACTIONABLE", audience: null, assignee: null };
  }
}

export const SUPPORT_CASE_PRIORITIES = ["NORMAL", "HIGH", "URGENT"] as const;
export type SupportCasePriority = (typeof SUPPORT_CASE_PRIORITIES)[number];

export const SUPPORT_MESSAGE_SENDER_TYPES = [
  "MEMBER",
  "OWNER",
  "ADMIN",
  "SYSTEM",
] as const;
export type SupportMessageSenderType = (typeof SUPPORT_MESSAGE_SENDER_TYPES)[number];

export const SUPPORT_MESSAGE_TYPES = ["PUBLIC", "INTERNAL_NOTE"] as const;
export type SupportMessageType = (typeof SUPPORT_MESSAGE_TYPES)[number];

export type SupportCaseRow = {
  id: string;
  public_case_no: string;
  audience: "MEMBER" | "OWNER";
  requester_user_id: string;
  owner_store_id: string | null;
  category: string;
  /** PHASE 3-A — null for historical / contextual-compat opens. */
  issue_type: string | null;
  subject: string;
  source_surface: string;
  reference_type: string | null;
  reference_id: string | null;
  /** 서비스 구분 (DB 트리거가 참조로 채움 · 20271202250200) — community · trade · null(그 외·적용 전) */
  service_domain?: string | null;
  initial_summary: string | null;
  guidance_key: string | null;
  guidance_revision: number | null;
  guidance_outcome: string | null;
  status: SupportCaseStatus;
  priority: SupportCasePriority;
  assigned_admin_id: string | null;
  previous_case_id: string | null;
  requester_unread_count: number;
  admin_unread_count: number;
  created_at: string;
  updated_at: string;
  last_message_at: string;
  first_admin_response_at: string | null;
  resolved_at: string | null;
  archived_at: string | null;
};

export type SupportMessageRow = {
  id: string;
  case_id: string;
  sender_type: SupportMessageSenderType;
  sender_user_id: string | null;
  sender_admin_id: string | null;
  message_type: SupportMessageType;
  body: string;
  created_at: string;
  /** Admin edited own message (null/absent = never edited). */
  edited_at?: string | null;
  /** Admin deleted own message — customer API returns body "" with this set. */
  deleted_at?: string | null;
};

export type SupportSessionRow = {
  id: string;
  case_id: string;
  requester_user_id: string;
  opened_at: string;
  last_seen_at: string;
  closed_at: string | null;
};

export const ACTIVE_SUPPORT_CASE_STATUSES: ReadonlySet<SupportCaseStatus> = new Set([
  "OPEN",
  "WAITING_ADMIN",
  "WAITING_USER",
]);

export function buildSupportCaseRoute(caseId: string): string {
  return `/support/cases/${encodeURIComponent(caseId.trim())}`;
}

export function buildAdminSupportCaseRoute(caseId: string): string {
  return `/admin/support/${encodeURIComponent(caseId.trim())}`;
}

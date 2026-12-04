/**
 * 커뮤니티 지표 정의 (설계 §D) — 지표 id 단일 정의. `delivery-metrics.ts` 와 같은 모양.
 *
 * - 커뮤니티 대시보드(`/admin/community`)·운영 통계·Action Center 커뮤니티 카드가 **같은 정의**를 읽는다.
 * - 값을 확인할 수 없으면 `null` → 화면은 「확인 불가」 (0 표시 금지).
 * - 처리 대기(action)·위험(risk)·현재 상태(state)는 기간 무관 현재 시점, 기간 통계(period)는 선택 기간(마닐라).
 * - 모든 지표는 처리 화면(`href` + 그 화면이 읽는 URL 필터 — `COMMUNITY_ADMIN_PAGE_FILTERS`)으로 이동한다.
 *
 * 클라이언트 안전 — 서버 전용 모듈 import 금지.
 */
import { MOIM_ADMIN_REPORT_TABS } from "@/lib/admin/moim/moim-admin-contract";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import {
  getAdminActionQueueCategoryDef,
  type AdminActionQueueCategory,
  type AdminActionQueueCategoryResult,
} from "@/lib/admin/admin-action-queue-registry";
import {
  COMMUNITY_ADMIN_AREA_PERMISSIONS,
  communityAreaAllowed,
  type CommunityAdminArea,
} from "@/lib/admin/community-admin/community-admin-permissions";
import { translate, type MessageKey } from "@/lib/i18n/messages";

export type CommunityMetricSection = "action" | "risk" | "state" | "period";

export type CommunityMetricSource =
  /** 처리 대기 레지스트리(Bell 과 같은 집계) */
  | { kind: "queue"; categories: readonly AdminActionQueueCategory[] }
  /** 서버 로더 직접 집계 (head count) */
  | { kind: "direct"; description: string }
  /** 기간 통계 RPC `admin_community_period_stats` 결과의 경로 (예: "posts.total") */
  | { kind: "period_stats"; path: string };

export type CommunityMetricDefinition = {
  id: string;
  /** 화면 i18n 키 (`admin_community_metric.*`) — 라벨 문자열은 아래 Ko/En 이 기본값 */
  labelKey: string;
  labelKo: string;
  labelEn: string;
  section: CommunityMetricSection;
  source: CommunityMetricSource;
  /** 권한 영역 (community-admin-permissions) — 영역 밖이면 숨김 */
  area: CommunityAdminArea;
  /** 처리 화면 + 그 화면이 읽는 URL 필터. period 지표는 로더가 `period/from/to` 를 붙인다. */
  href: string;
  /** 0 이어도 표시할지 (처리 대기 카드는 0 이면 숨김) */
  showWhenZero: boolean;
};

/**
 * 지표 링크 대상 화면이 읽는 URL 필터 (화면 구현 계약). key = 경로, value = 쿼리 키 → 허용 값(null = 자유 값).
 * 화면은 이 키를 읽어 같은 조건으로 목록을 보여야 한다 (테스트로 지표 href ⊂ 이 계약을 고정).
 */
export const COMMUNITY_ADMIN_PAGE_FILTERS: Readonly<Record<string, Readonly<Record<string, readonly string[] | null>>>> = {
  // 신고 처리함 탭 = `status` (resolveCommunityReportInboxTab — 옛 open·pending=1 포함). 예전 표의 `tab` 은 화면이 읽지 않았다 (감사 3단계).
  // `stale=24h` = 처리 대기 신고 중 가장 오래된 것이 24시간 넘은 대상만 (applyCommunityReportStaleWindow · 감사 3단계 DB4)
  "/admin/community/reports": {
    status: ["pending", "open", "reviewing", "resolved", "dismissed", "all"],
    pending: ["1", "true"],
    stale: ["24h"],
    type: ["post", "comment", "user"],
    reportId: null,
    period: null,
    from: null,
    to: null,
  },
  // 충전 승인 범위판 상태 거름 = 처리 대기(open = pending·waiting_confirm·on_hold) · 승인 · 반려 · 보류 (AdsConsoleChargesView · 감사 3단계 DB3)
  "/admin/community/point-charges": { status: ["open", "approved", "rejected", "on_hold"] },
  "/admin/community/support": { status: ["waiting", "all"], type: ["appeal"] },
  "/admin/community/appeals": { tab: ["pending", "accepted", "rejected", "all"], caseId: null, period: null, from: null, to: null },
  "/admin/community/external-import": { tab: ["jobs", "inbox", "sources", "rules"], status: ["failed"] },
  "/admin/community/posts": {
    tab: ["active", "hidden", "deleted", "reported"],
    origin: ["member", "imported"],
    period: null,
    from: null,
    to: null,
  },
  "/admin/community/comments": { tab: ["active", "hidden", "deleted"], commentId: null, period: null, from: null, to: null },
  "/admin/community/restrictions": { tab: ["active", "expired", "revoked"], sanctionId: null },
  "/admin/community/members": { account: ["suspended", "active"], restricted: ["1"], q: null, sort: null },
  // 광고 목록 범위판(정보 공유 고정 · AdsConsoleListPage lockedDomain) — 상위노출 종류 · 광고 상태 (감사 3단계 DB5).
  // 옛 `/admin/community/promotions?tab=` 는 이 화면으로 넘기며 `tab` 을 버린다 — 지표는 이 주소로 바로 연다.
  "/admin/community/ads": { group: ["promotion"], status: ["live", "scheduled", "pending", "paused", "ended", "rejected"] },
  "/admin/community/stats": { period: ["today", "7d", "30d", "custom"], from: null, to: null },
  "/admin/community/audit": { period: null, from: null, to: null, targetType: null, actor: null },
  "/admin/community/points": { period: null, from: null, to: null, type: null, userId: null },
  // 모임 어드민 (설계 moim §8 · M5)
  "/admin/community/moims": {
    tab: ["all", "normal", "unlisted", "warned", "blocked", "closed", "deleted"],
    period: ["today", "7d", "30d"],
    from: null,
    to: null,
    activity: ["7d", "30d", "idle30", "idle90"],
    lgu: null,
    category: null,
    reports: null,
    q: null,
  },
  "/admin/community/moims/reports": { status: MOIM_ADMIN_REPORT_TABS, type: null, view: ["group"] },
  "/admin/community/moims/host-requests": { status: ["requested", "done", "declined", "cancelled", "all"] },
  "/admin/community/moims/sanctions": { filter: ["active", "expiring", "expired", "revoked", "all"] },
};

function queueMetric(
  id: string,
  label: MessageKey,
  category: AdminActionQueueCategory,
  area: CommunityAdminArea,
  href: string
): CommunityMetricDefinition {
  // 레지스트리 정의가 있어야 한다 (오타 방지)
  getAdminActionQueueCategoryDef(category);
  return {
    id,
    labelKey: `admin_community_metric.${id.replace(/^community\./, "")}`,
    labelKo: translate("ko", label),
    labelEn: translate("en", label),
    section: "action",
    source: { kind: "queue", categories: [category] },
    area,
    href,
    showWhenZero: false,
  };
}

function direct(
  id: string,
  label: MessageKey,
  section: CommunityMetricSection,
  area: CommunityAdminArea,
  href: string,
  description: string,
  showWhenZero = section === "state"
): CommunityMetricDefinition {
  return {
    id,
    labelKey: `admin_community_metric.${id.replace(/^community\./, "")}`,
    labelKo: translate("ko", label),
    labelEn: translate("en", label),
    section,
    source: { kind: "direct", description },
    area,
    href,
    showWhenZero,
  };
}

function period(id: string, label: MessageKey, path: string, href: string): CommunityMetricDefinition {
  return {
    id,
    labelKey: `admin_community_metric.${id.replace(/^community\./, "")}`,
    labelKo: translate("ko", label),
    labelEn: translate("en", label),
    section: "period",
    source: { kind: "period_stats", path },
    area: "read",
    href,
    showWhenZero: true,
  };
}

const STATS = "/admin/community/stats";

export const COMMUNITY_METRIC_DEFINITIONS: readonly CommunityMetricDefinition[] = [
  // ── D-2 처리 대기 (현재 시점) ───────────────────────────────────────────
  queueMetric("community.reports_pending", "admin_community_metric_reports_pending", "community_reports", "moderation", "/admin/community/reports?status=pending"),
  // 감사 3단계 DB3: 처리 대기 user_charges 는 모든 서비스의 충전이라 정보 공유 범위판 목록(service_domain=community)과 달랐다 →
  // 목록과 같은 조건(정보 공유 충전 · 처리 대기 open)으로 직접 센다
  direct(
    "community.point_charges_pending",
    "admin_community_metric_point_charges_pending",
    "action",
    "points",
    "/admin/community/point-charges?status=open",
    "point_charge_requests service_domain=community, request_status ∈ parsePointChargeStatusFilter(open) = /api/admin/point-charges?scope=community&status=open total"
  ),
  direct(
    "community.support_waiting",
    "admin_community_metric_support_waiting",
    "action",
    "content",
    "/admin/community/support?status=waiting",
    "support_cases OPEN|WAITING_ADMIN ∩ community scope (support-community-filter)"
  ),
  direct(
    "community.appeals_waiting",
    "admin_community_metric_appeals_waiting",
    "action",
    "moderation",
    "/admin/community/appeals",
    "RPC admin_community_appeals_page counts.pending (no decision AND case not RESOLVED|ARCHIVED — same as appeals page pending tab)"
  ),
  direct(
    "community.import_failures_7d",
    "admin_community_metric_import_failures_7d",
    "action",
    "content",
    "/admin/community/external-import?tab=jobs&status=failed",
    "community_import_jobs status=failed or failed_count>0, created ∈ last 7 Manila days"
  ),

  // ── 위험 ────────────────────────────────────────────────────────────────
  // 모임 (설계 moim §8 대시보드 지표 · 권한 키 moim) — 처리 대기
  direct(
    "community.moim.reports_received",
    "admin_moim_metric_reports_received",
    "action",
    "moim",
    "/admin/community/moims/reports?status=received",
    "moim_reports status=received = /api/admin/moim/reports?status=received total"
  ),
  direct(
    "community.moim.host_requests_pending",
    "admin_moim_metric_host_requests_pending",
    "action",
    "moim",
    "/admin/community/moims/host-requests?status=requested",
    "moim_host_transfers kind=inactive_request, status=requested = /api/admin/moim/host-requests total"
  ),
  direct(
    "community.reports_stale_24h",
    "admin_community_metric_reports_stale_24h",
    "risk",
    "moderation",
    "/admin/community/reports?status=pending&stale=24h",
    "listCommunityReportGroupsForAdmin(tab=pending, applyCommunityReportStaleWindow(24h)).counts.pending = report inbox pending tab with stale=24h — unit: target group whose oldest open report is older than 24h"
  ),

  // ── D-3 현재 상태 ───────────────────────────────────────────────────────
  direct(
    "community.posts_active.member",
    "admin_community_metric_posts_active_member",
    "state",
    "content",
    "/admin/community/posts?tab=active&origin=member",
    "community_posts status=active, origin_kind=member"
  ),
  direct(
    "community.posts_active.imported",
    "admin_community_metric_posts_active_imported",
    "state",
    "content",
    "/admin/community/posts?tab=active&origin=imported",
    "community_posts status=active, origin_kind=imported"
  ),
  direct("community.posts_hidden", "admin_community_metric_posts_hidden", "state", "content", "/admin/community/posts?tab=hidden", "community_posts status=hidden"),
  direct(
    "community.comments_hidden",
    "admin_community_metric_comments_hidden",
    "state",
    "content",
    "/admin/community/comments?tab=hidden",
    "community_comments status=hidden"
  ),
  direct("community.posts_deleted", "admin_community_metric_posts_deleted", "state", "content", "/admin/community/posts?tab=deleted", "community_posts status=deleted"),
  direct(
    "community.comments_deleted",
    "admin_community_metric_comments_deleted",
    "state",
    "content",
    "/admin/community/comments?tab=deleted",
    "community_comments status=deleted"
  ),
  direct(
    "community.restrictions_active",
    "admin_community_metric_restrictions_active",
    "state",
    "moderation",
    "/admin/community/restrictions?tab=active",
    "sanctions scope=community, community_restriction, not revoked, end_at null or > now"
  ),
  direct(
    "community.suspended_authors",
    "admin_community_metric_suspended_authors",
    "state",
    "moderation",
    "/admin/community/members?account=suspended",
    "admin_community_members(p_account=suspended).total"
  ),
  direct(
    "community.moim.new_7d",
    "admin_moim_metric_new_7d",
    "state",
    "moim",
    "/admin/community/moims?period=7d",
    "moims status<>deleted, created_at ∈ last 7 Manila days = /api/admin/moim/moims?period=7d total"
  ),
  direct(
    "community.moim.active_7d",
    "admin_moim_metric_active_7d",
    "state",
    "moim",
    "/admin/community/moims?activity=7d",
    "moims status<>deleted, last_activity_at ≥ now−7d = /api/admin/moim/moims?activity=7d total"
  ),
  direct(
    "community.promotions_running",
    "admin_community_metric_promotions_running",
    "state",
    "promotion",
    "/admin/community/ads?group=promotion&status=live",
    "point_promotion_orders domain=community, order_status=active, not deleted, isCommunityPromotionLiveNow (same projection as ads ledger status_tab=live) = community ad list group=promotion status=live"
  ),

  // ── D-4 기간 통계 (선택 기간 · 마닐라) ─────────────────────────────────────
  period("community.period.posts_total", "admin_community_metric_period_posts_total", "posts.total", STATS),
  period("community.period.posts_member", "admin_community_metric_period_posts_member", "posts.member", STATS),
  period("community.period.posts_imported", "admin_community_metric_period_posts_imported", "posts.imported", STATS),
  period("community.period.posts_active_now", "admin_community_metric_period_posts_active_now", "posts.active_now", STATS),
  period("community.period.comments", "admin_community_metric_period_comments", "comments.top_level", STATS),
  period("community.period.replies", "admin_community_metric_period_replies", "comments.replies", STATS),
  period("community.period.active_authors", "admin_community_metric_period_active_authors", "authors.active", STATS),
  period("community.period.new_authors", "admin_community_metric_period_new_authors", "authors.new", STATS),
  period("community.period.reports_received", "admin_community_metric_period_reports_received", "reports.received", STATS),
  period("community.period.reports_processed", "admin_community_metric_period_reports_processed", "reports.processed", STATS),
  period("community.period.admin_actions", "admin_community_metric_period_admin_actions", "admin_actions.total", "/admin/community/audit"),
  period("community.period.charges_approved", "admin_community_metric_period_charges_approved", "charges.approved_count", STATS),
  period("community.period.charges_rejected", "admin_community_metric_period_charges_rejected", "charges.rejected_count", STATS),
  period("community.period.promotions_new", "admin_community_metric_period_promotions_new", "promotions.new_count", STATS),
  period("community.period.promotions_ended", "admin_community_metric_period_promotions_ended", "promotions.ended_count", STATS),
];

export type CommunityMetricId = (typeof COMMUNITY_METRIC_DEFINITIONS)[number]["id"];

export const COMMUNITY_METRIC_BY_ID: ReadonlyMap<string, CommunityMetricDefinition> = new Map(
  COMMUNITY_METRIC_DEFINITIONS.map((d) => [d.id, d])
);

export function getCommunityMetricDefinition(id: string): CommunityMetricDefinition {
  const d = COMMUNITY_METRIC_BY_ID.get(id);
  if (!d) throw new Error(`unknown_community_metric:${id}`);
  return d;
}

/** 권한 키 (영역 → 기존 권한 키 중 하나) — 표시용 */
export function communityMetricPermissions(def: CommunityMetricDefinition): readonly AdminPermissionKey[] {
  return COMMUNITY_ADMIN_AREA_PERMISSIONS[def.area];
}

export type CommunityMetricValue = {
  id: string;
  section: CommunityMetricSection;
  labelKey: string;
  labelKo: string;
  labelEn: string;
  /** null = 확인 불가 (0 아님) */
  value: number | null;
  href: string;
  /** 권한 범위 밖 — 표시하지 않는다 */
  forbidden: boolean;
  showWhenZero: boolean;
};

export type CommunityMetricScope = {
  isSuperAdmin: boolean;
  permissions: readonly AdminPermissionKey[];
} | null;

function base(def: CommunityMetricDefinition, value: number | null, href: string, forbidden: boolean): CommunityMetricValue {
  return {
    id: def.id,
    section: def.section,
    labelKey: def.labelKey,
    labelKo: def.labelKo,
    labelEn: def.labelEn,
    value: forbidden ? null : value,
    href,
    forbidden,
    showWhenZero: def.showWhenZero,
  };
}

export function isCommunityMetricForbidden(def: CommunityMetricDefinition, scope: CommunityMetricScope): boolean {
  if (!scope) return false;
  return !communityAreaAllowed(scope.permissions, def.area, scope.isSuperAdmin);
}

/** 처리 대기 레지스트리 결과 → 값. ok 가 아니면 null. */
export function resolveCommunityQueueMetric(
  def: CommunityMetricDefinition,
  categories: readonly AdminActionQueueCategoryResult[] | null | undefined,
  scope: CommunityMetricScope = null
): CommunityMetricValue {
  if (def.source.kind !== "queue") return base(def, null, def.href, false);
  let forbidden = isCommunityMetricForbidden(def, scope);
  const list = categories ?? [];
  let sum = 0;
  let unavailable = list.length === 0;
  for (const key of def.source.categories) {
    const hit = list.find((c) => c.key === key);
    if (!hit) {
      unavailable = true;
      continue;
    }
    if (hit.status === "forbidden") {
      forbidden = true;
      continue;
    }
    if (hit.status !== "ok" || hit.count == null || !Number.isFinite(hit.count)) {
      unavailable = true;
      continue;
    }
    sum += hit.count;
  }
  return base(def, unavailable ? null : sum, def.href, forbidden);
}

/** 직접 집계 값 → 지표 값. 숫자가 아니면 null. */
export function resolveCommunityDirectMetric(
  def: CommunityMetricDefinition,
  raw: number | null | undefined,
  scope: CommunityMetricScope = null
): CommunityMetricValue {
  const ok = typeof raw === "number" && Number.isFinite(raw) && raw >= 0;
  return base(def, ok ? Math.floor(raw as number) : null, def.href, isCommunityMetricForbidden(def, scope));
}

/** 기간 통계 JSON 에서 경로 값 → 숫자 또는 null */
export function readCommunityStatsPath(stats: unknown, path: string): number | null {
  let cur: unknown = stats;
  for (const k of path.split(".")) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[k];
  }
  const n = typeof cur === "string" ? Number(cur) : cur;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** 기간 지표 링크 — 대시보드 선택 기간을 그대로 넘긴다 */
export function communityPeriodMetricHref(
  href: string,
  range: { period: string; from: string | null; to: string | null }
): string {
  const [path, qs] = href.split("?");
  const sp = new URLSearchParams(qs ?? "");
  sp.set("period", range.period);
  if (range.period === "custom") {
    if (range.from) sp.set("from", range.from);
    if (range.to) sp.set("to", range.to);
  }
  return `${path}?${sp.toString()}`;
}

export function resolveCommunityPeriodMetric(
  def: CommunityMetricDefinition,
  stats: unknown,
  range: { period: string; from: string | null; to: string | null },
  scope: CommunityMetricScope = null
): CommunityMetricValue {
  const value = def.source.kind === "period_stats" && stats ? readCommunityStatsPath(stats, def.source.path) : null;
  return base(def, value, communityPeriodMetricHref(def.href, range), isCommunityMetricForbidden(def, scope));
}

/** 원장 날짜 칸의 비어 있음 표시값(2000-01-01 이전) — 광고 원장 함수와 같은 경계 */
const LEDGER_DATE_FLOOR_MS = Date.parse("2000-01-01T00:00:00Z");

/**
 * 상위노출 주문(order_status=active · 삭제 안 됨) 한 건이 광고 목록에서 「노출 중(live)」인지 — 광고 원장 함수
 * `admin_ads_ledger_rows` 의 상위노출 투영(`admin_ads_project_ops(order_status, s, e, true, now)`)과 같은 규칙:
 * s = start_at(2000-01-01 이후만) · e = end_at(같은 경계), e 가 없고 s·duration_days(≥1)가 있으면 s + duration_days 일.
 * e < now → 종료 · s > now → 예약 · 그 밖 = 노출 중. (감사 3단계 DB5 — 숫자 = 목록 `status=live`)
 */
export function isCommunityPromotionLiveNow(
  row: { start_at?: string | null; end_at?: string | null; duration_days?: number | string | null },
  nowMs: number
): boolean {
  const ms = (v: string | null | undefined) => {
    const t = v ? Date.parse(v) : NaN;
    return Number.isFinite(t) && t >= LEDGER_DATE_FLOOR_MS ? t : null;
  };
  const s = ms(row.start_at);
  const e0 = ms(row.end_at);
  const days = Number(row.duration_days);
  const e = s != null && e0 == null && Number.isFinite(days) && days >= 1 ? s + days * 86_400_000 : e0;
  if (e != null && e < nowMs) return false;
  if (s != null && s > nowMs) return false;
  return true;
}

/** 전체 관제 Action Center 커뮤니티 카드 구성 지표 */
export const COMMUNITY_ACTION_CENTER_CARD_METRIC_IDS = [
  "community.reports_pending",
  "community.reports_stale_24h",
] as const;

export const COMMUNITY_DASHBOARD_HREF = "/admin/community" as const;

/**
 * 커뮤니티 지표 값 로더 (서버 전용) — `community-metrics.ts` 정의를 실제 값으로 채운다.
 * 카드 집계 = head count 병렬, 기간 통계 = RPC `admin_community_period_stats` 1회 (설계 §D-6).
 * 실패 = null (「확인 불가」), 0 으로 대체하지 않는다.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdminActionQueueCounts } from "@/lib/admin/admin-action-queue";
import { MOIM_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { applyCommunityPostStatusOriginFilter } from "@/lib/admin/metrics/admin-metric-filters";
import { manilaLastNDaysRangeUtc } from "@/lib/admin/metrics/manila-period";
import { parseCommunityAdminPeriod } from "@/lib/admin/community-admin/community-admin-period";
import {
  COMMUNITY_METRIC_DEFINITIONS,
  getCommunityMetricDefinition,
  isCommunityPromotionLiveNow,
  resolveCommunityDirectMetric,
  resolveCommunityPeriodMetric,
  resolveCommunityQueueMetric,
  type CommunityMetricScope,
  type CommunityMetricValue,
} from "@/lib/admin/metrics/community-metrics";
import { supportCommunityScopeOrFilter } from "@/lib/support/support-community-filter";
import {
  applyCommunityReportStaleWindow,
  countCommunityReportGroupsForAdmin,
  parseCommunityReportStaleFilter,
  resolveCommunityReportInboxTab,
} from "@/lib/community-feed/admin-community-reports";
import { parsePointChargeStatusFilter } from "@/lib/points/admin-point-charge-list-query";
import { POINT_CHARGE_ADMIN_SCOPE_COMMUNITY } from "@/lib/points/point-charge-admin-scope";
import { internalErrorCode } from "@/lib/security/internal-error-code";

/** 상위노출 노출 중 판정용 행 상한 — 넘으면 확인 불가(잘린 값을 쓰지 않는다) */
const COMMUNITY_PROMOTION_SCAN_LIMIT = 2000;

/** 지표 링크의 쿼리 — 이동 화면과 같은 파서에 그대로 넣는다 (숫자 = 목록, 감사 3단계) */
function communityMetricHrefParams(id: string): URLSearchParams {
  return new URL(getCommunityMetricDefinition(id).href, "http://admin.local").searchParams;
}

/** RPC 결과 (admin_community_period_stats) — 화면·CSV 가 읽는 구조 */
export type AdminCommunityPeriodStats = {
  ok: true;
  from: string;
  to: string;
  posts: Record<"total" | "member" | "imported" | "admin" | "active_now" | "hidden_now" | "deleted_now", number>;
  comments: Record<"total" | "top_level" | "replies", number>;
  authors: Record<"active" | "new", number>;
  reports: Record<"received" | "processed" | "resolved" | "dismissed", number>;
  admin_actions: { total: number; by_action: Record<string, number>; by_target_type: Record<string, number> };
  engagement: Record<"post_views" | "post_likes" | "comment_likes", number>;
  topics: { topic_id: string | null; name: string | null; slug: string | null; posts: number; comments: number }[];
  points: { related_type: string; entry_type: string; count: number; amount: number }[];
  charges: Record<"approved_count" | "approved_payment_amount" | "approved_point_amount" | "rejected_count", number>;
  promotions: Record<"new_count" | "new_point_cost" | "ended_count", number>;
  daily: {
    date: string;
    posts: number;
    posts_member: number;
    posts_imported: number;
    comments: number;
    active_authors: number;
    reports: number;
    admin_actions: number;
    points_rewarded: number;
    points_reclaimed: number;
  }[];
};

function isMissingRpc(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  return err.code === "PGRST202" || err.code === "42883" || /could not find the function|does not exist/i.test(String(err.message ?? ""));
}

export async function loadCommunityPeriodStats(
  sb: SupabaseClient,
  fromIso: string,
  toIso: string
): Promise<{ ok: true; stats: AdminCommunityPeriodStats } | { ok: false; error: string }> {
  try {
    const { data, error } = await sb.rpc("admin_community_period_stats", { p_from: fromIso, p_to: toIso });
    if (error) return { ok: false, error: isMissingRpc(error) ? "rpc_missing" : error.message };
    const res = (data ?? {}) as { ok?: boolean; error?: string };
    if (res.ok !== true) return { ok: false, error: res.error ?? "stats_failed" };
    return { ok: true, stats: data as AdminCommunityPeriodStats };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "stats_failed" };
  }
}

const CSV_COLUMNS = [
  "date",
  "posts",
  "posts_member",
  "posts_imported",
  "comments",
  "active_authors",
  "reports",
  "admin_actions",
  "points_rewarded",
  "points_reclaimed",
] as const;

/** 일별 추이 CSV (마닐라 날짜) */
export function communityStatsDailyCsv(stats: Pick<AdminCommunityPeriodStats, "daily">): string {
  const lines: string[] = [CSV_COLUMNS.join(",")];
  for (const d of stats.daily ?? []) {
    lines.push(CSV_COLUMNS.map((c) => String((d as Record<string, unknown>)[c] ?? "")).join(","));
  }
  return `﻿${lines.join("\n")}\n`;
}

export type CommunityMetricsSnapshot = {
  values: ReadonlyMap<string, CommunityMetricValue>;
  stats: AdminCommunityPeriodStats | null;
  sectionErrors: string[];
  lastUpdatedAt: string;
};

export type CommunityMetricsPeriod = {
  period: string;
  fromIso: string;
  toIso: string;
  /** 마닐라 날짜 (포함) */
  from: string | null;
  to: string | null;
};

export async function loadCommunityMetrics(
  sb: SupabaseClient,
  input: { period: CommunityMetricsPeriod; scope?: CommunityMetricScope; now?: Date }
): Promise<CommunityMetricsSnapshot> {
  const now = input.now ?? new Date();
  const scope = input.scope ?? null;
  const sectionErrors: string[] = [];
  const sbAny = sb as any;
  const head = { count: "exact" as const, head: true };
  const count = (name: string, run: () => any) =>
    adminDomainCountExact(run).then((v) => {
      if (v == null) sectionErrors.push(`${name}:unavailable`);
      return v;
    });
  // 신고 처리함 `stale=24h` 와 같은 규칙·같은 함수 — 대상 묶음 수 (감사 3단계 DB4)
  const staleSp = communityMetricHrefParams("community.reports_stale_24h");
  const staleTab = resolveCommunityReportInboxTab({ status: staleSp.get("status"), pending: staleSp.get("pending") });
  const staleToIso = applyCommunityReportStaleWindow(null, parseCommunityReportStaleFilter(staleSp.get("stale")), now);
  // 정보 공유 충전 범위판 목록과 같은 상태 파서 (감사 3단계 DB3)
  const chargeStatuses = parsePointChargeStatusFilter(communityMetricHrefParams("community.point_charges_pending").get("status"));
  const last7From = manilaLastNDaysRangeUtc(7, now).rangeStartIso;
  const nowIso = now.toISOString();
  // 모임 신규 7일 = 모임 목록 `period=7d` 와 같은 범위 (parseCommunityAdminPeriod 7d · 마닐라)
  const moimNew7 = parseCommunityAdminPeriod({ period: "7d" }, { now });
  const moimNew7From = moimNew7.ok && moimNew7.fromIso ? moimNew7.fromIso : last7From;
  const moimNew7To = moimNew7.ok && moimNew7.toIso ? moimNew7.toIso : nowIso;

  const [queueRes, direct, statsRes] = await Promise.all([
    loadAdminActionQueueCounts({ storesSb: sbAny, notesSb: sbAny, permissionScope: scope ?? undefined }).catch(
      (e: unknown) => {
        sectionErrors.push(`action_queue:${internalErrorCode("load_failed", "[load-community-metrics]", e)}`);
        return null;
      }
    ),
    Promise.all([
      count("support_waiting", () =>
        sbAny
          .from("support_cases")
          .select("id", head)
          .in("status", ["OPEN", "WAITING_ADMIN"])
          .or(supportCommunityScopeOrFilter())
      ),
      // 이의신청 판정 대기 — 단일 정의 = DB 함수 `admin_community_appeals_page` 의 pending (판정 기록 없음 + 문의 안 닫힘,
      // 마이그레이션 20271202240200). 이의신청 화면 「판정 대기」 탭·대시보드와 같은 수. 함수가 없으면(적용 전) 확인 불가(null).
      sbAny
        .rpc("admin_community_appeals_page", { p_tab: "pending", p_limit: 1, p_offset: 0 })
        .then((r: { data: { ok?: boolean; counts?: { pending?: unknown } } | null; error: { message?: string; code?: string } | null }) => {
          const pending = Number(r.data?.counts?.pending);
          if (r.error || r.data?.ok !== true || !Number.isFinite(pending)) {
            sectionErrors.push(`appeals_waiting:${r.error ? (isMissingRpc(r.error) ? "rpc_missing" : internalErrorCode("load_failed", "[load-community-metrics]", r.error)) : "unavailable"}`);
            return null;
          }
          return pending;
        })
        .catch(() => {
          sectionErrors.push("appeals_waiting:error");
          return null;
        }) as Promise<number | null>,
      count("import_failures_7d", () =>
        sbAny
          .from("community_import_jobs")
          .select("id", head)
          .gte("created_at", last7From)
          .or("status.eq.failed,failed_count.gt.0")
      ),
      // 건수만 (붙이기 조회 없음 · DB 1회) — 화면 total 과 같은 값
      countCommunityReportGroupsForAdmin({ tab: staleTab, createdToIso: staleToIso })
        .then((r) => {
          if (!r.ok) {
            sectionErrors.push("reports_stale_24h:unavailable");
            return null;
          }
          return r.total;
        })
        .catch(() => {
          sectionErrors.push("reports_stale_24h:error");
          return null;
        }) as Promise<number | null>,
      count("posts_active_member", () =>
        applyCommunityPostStatusOriginFilter(sbAny.from("community_posts").select("id", head), {
          status: "active",
          origin: "member",
        })
      ),
      count("posts_active_imported", () =>
        sbAny.from("community_posts").select("id", head).eq("status", "active").eq("origin_kind", "imported")
      ),
      count("posts_hidden", () => sbAny.from("community_posts").select("id", head).eq("status", "hidden")),
      count("comments_hidden", () => sbAny.from("community_comments").select("id", head).eq("status", "hidden")),
      count("posts_deleted", () => sbAny.from("community_posts").select("id", head).eq("status", "deleted")),
      count("comments_deleted", () => sbAny.from("community_comments").select("id", head).eq("status", "deleted")),
      count("restrictions_active", () =>
        sbAny
          .from("sanctions")
          .select("id", head)
          .eq("scope", "community")
          .eq("sanction_type", "community_restriction")
          .is("revoked_at", null)
          .or(`end_at.is.null,end_at.gt.${nowIso}`)
      ),
      sbAny
        .rpc("admin_community_members", { p_account: "suspended", p_limit: 1, p_offset: 0 })
        .then((r: { data: { ok?: boolean; total?: number } | null; error: { message?: string } | null }) => {
          if (r.error || r.data?.ok !== true || typeof r.data.total !== "number") {
            sectionErrors.push(`suspended_authors:${r.error ? internalErrorCode("load_failed", "[load-community-metrics]", r.error) : "unavailable"}`);
            return null;
          }
          return r.data.total;
        })
        .catch(() => {
          sectionErrors.push("suspended_authors:error");
          return null;
        }) as Promise<number | null>,
      // 광고 목록 범위판 `group=promotion&status=live` 와 같은 판정 (원장 투영 규칙 isCommunityPromotionLiveNow · 감사 3단계 DB5)
      sbAny
        .from("point_promotion_orders")
        .select("start_at, end_at, duration_days")
        .eq("domain", "community")
        .eq("order_status", "active")
        .is("deleted_at", null)
        .limit(COMMUNITY_PROMOTION_SCAN_LIMIT)
        .then(
          (r: { data: { start_at?: string | null; end_at?: string | null; duration_days?: number | null }[] | null; error: { message?: string } | null }) => {
            const rows = Array.isArray(r.data) ? r.data : null;
            if (r.error || !rows || rows.length >= COMMUNITY_PROMOTION_SCAN_LIMIT) {
              sectionErrors.push(`promotions_running:${r.error ? internalErrorCode("load_failed", "[load-community-metrics]", r.error) : "unavailable"}`);
              return null;
            }
            const nowMs = now.getTime();
            return rows.filter((row) => isCommunityPromotionLiveNow(row, nowMs)).length;
          },
          () => {
            sectionErrors.push("promotions_running:error");
            return null;
          }
        ) as Promise<number | null>,
      // 정보 공유 충전 처리 대기 = 범위판 목록(/api/admin/point-charges?scope=community&status=open)과 같은 조건
      chargeStatuses
        ? count("point_charges_pending", () =>
            sbAny
              .from("point_charge_requests")
              .select("id", head)
              .in("request_status", chargeStatuses)
              .eq("service_domain", POINT_CHARGE_ADMIN_SCOPE_COMMUNITY)
          )
        : Promise.resolve(null),
      // 모임 (M5) — 이동 화면(/admin/community/moims*)과 같은 조건
      // 재감사 v2 §6-b: 처리 대기 칸(사이드바·종 배지)과 같은 상태 상수 — 접수 + 검토 중
      count("moim_reports_open", () =>
        sbAny.from("moim_reports").select("id", head).in("status", [...MOIM_REPORT_ADMIN_ACTIONABLE])
      ),
      count("moim_host_requests_pending", () =>
        sbAny.from("moim_host_transfers").select("id", head).eq("kind", "inactive_request").eq("status", "requested")
      ),
      count("moim_new_7d", () =>
        sbAny
          .from("moims")
          .select("id", head)
          .neq("status", "deleted")
          .gte("created_at", moimNew7From)
          .lt("created_at", moimNew7To)
      ),
      count("moim_active_7d", () =>
        sbAny
          .from("moims")
          .select("id", head)
          .neq("status", "deleted")
          .gte("last_activity_at", new Date(now.getTime() - 7 * 86_400_000).toISOString())
      ),
    ]),
    loadCommunityPeriodStats(sb, input.period.fromIso, input.period.toIso),
  ]);

  const [
    supportWaiting,
    appealsWaiting,
    importFailures,
    staleReports,
    postsActiveMember,
    postsActiveImported,
    postsHidden,
    commentsHidden,
    postsDeleted,
    commentsDeleted,
    restrictionsActive,
    suspendedAuthors,
    promotionsRunning,
    pointChargesPending,
    moimReportsOpen,
    moimHostRequestsPending,
    moimNew7d,
    moimActive7d,
  ] = direct;
  const directValues: Record<string, number | null> = {
    "community.support_waiting": supportWaiting,
    "community.appeals_waiting": appealsWaiting,
    "community.import_failures_7d": importFailures,
    "community.reports_stale_24h": staleReports,
    "community.posts_active.member": postsActiveMember,
    "community.posts_active.imported": postsActiveImported,
    "community.posts_hidden": postsHidden,
    "community.comments_hidden": commentsHidden,
    "community.posts_deleted": postsDeleted,
    "community.comments_deleted": commentsDeleted,
    "community.restrictions_active": restrictionsActive,
    "community.suspended_authors": suspendedAuthors,
    "community.promotions_running": promotionsRunning,
    "community.point_charges_pending": pointChargesPending,
    "community.moim.reports_open": moimReportsOpen,
    "community.moim.host_requests_pending": moimHostRequestsPending,
    "community.moim.new_7d": moimNew7d,
    "community.moim.active_7d": moimActive7d,
  };

  const stats = statsRes.ok ? statsRes.stats : null;
  if (!statsRes.ok) sectionErrors.push(`period_stats:${statsRes.error}`);
  const range = { period: input.period.period, from: input.period.from, to: input.period.to };

  const values = new Map<string, CommunityMetricValue>();
  for (const def of COMMUNITY_METRIC_DEFINITIONS) {
    const v =
      def.source.kind === "queue"
        ? resolveCommunityQueueMetric(def, queueRes?.categories ?? null, scope)
        : def.source.kind === "period_stats"
          ? resolveCommunityPeriodMetric(def, stats, range, scope)
          : resolveCommunityDirectMetric(def, directValues[def.id], scope);
    values.set(def.id, v);
  }
  return { values, stats, sectionErrors, lastUpdatedAt: new Date().toISOString() };
}

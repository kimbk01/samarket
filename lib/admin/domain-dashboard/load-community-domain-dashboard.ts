/**
 * Community Domain Dashboard (설계 §D) — 지표 레지스트리 `community-metrics.ts` 를 읽는다 (read-only).
 * 처리 대기·위험·현재 상태 = 현재 시점, 기간 통계 = 선택 기간(마닐라, 기본 최근 7일).
 */
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import {
  ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH,
  ARO_IA_001_COMMUNITY_REPORTS_PATH,
} from "@/lib/admin/aro-ia-001-community-common-links";
import {
  buildAdminPrelaunchResetHref,
  DOMAIN_RESET_SCOPE_PRESETS,
} from "@/lib/admin/prelaunch-reset/domain-reset-entry";
import { parseCommunityAdminPeriod } from "@/lib/admin/community-admin/community-admin-period";
import { communityAuditTargetOrFilter } from "@/lib/admin/community-admin/community-admin-read-contract";
import { COMMUNITY_ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_METRIC_DEFINITIONS,
  type CommunityMetricScope,
  type CommunityMetricValue,
} from "@/lib/admin/metrics/community-metrics";
import { loadCommunityMetrics } from "@/lib/admin/metrics/load-community-metrics";
import type {
  AdminDomainActionItem,
  AdminDomainDashboardModel,
  AdminDomainMetric,
  AdminDomainRecentItem,
} from "@/lib/admin/domain-dashboard/types";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import type { MessageKey } from "@/lib/i18n/messages";
import { internalErrorCode } from "@/lib/security/internal-error-code";

export type CommunityDashboardInput = {
  /** today | 7d | 30d | custom (from,to = 마닐라 YYYY-MM-DD) — 기간 통계에만 적용 */
  period?: string | null;
  from?: string | null;
  to?: string | null;
  /** 보는 관리자의 권한 — 주면 권한 밖 지표를 숨긴다 */
  scope?: CommunityMetricScope;
  now?: Date;
};

/** 바로가기 이름 — 문구 키 (어드민 감사 7단계 S7 · 코드 안 한국어 금지) */
function entryLabel(key: MessageKey): { labelKo: string; labelEn: string } {
  const p = catalogPair(key);
  return { labelKo: p.ko, labelEn: p.en };
}

function toAction(v: CommunityMetricValue): AdminDomainActionItem {
  return {
    id: v.id,
    labelKo: v.labelKo,
    labelEn: v.labelEn,
    count: v.value,
    href: v.href,
    source: v.id,
    owner: "community",
  };
}

function toMetric(v: CommunityMetricValue): AdminDomainMetric {
  return { id: v.id, labelKo: v.labelKo, labelEn: v.labelEn, value: v.value, href: v.href, source: v.id };
}

export async function loadCommunityDomainDashboard(input: CommunityDashboardInput = {}): Promise<AdminDomainDashboardModel> {
  const sectionErrors: string[] = [];
  const now = input.now ?? new Date();
  const sb = getSupabaseServer();

  let parsed = parseCommunityAdminPeriod(
    { period: input.period, from: input.from, to: input.to },
    { defaultPeriod: "7d", now }
  );
  if (!parsed.ok || !parsed.fromIso || !parsed.toIso) {
    if (!parsed.ok) sectionErrors.push(`period:${parsed.error}`);
    parsed = parseCommunityAdminPeriod({ period: "7d" }, { now });
  }
  const range = parsed.ok ? parsed : null;

  const snapshot = range
    ? await loadCommunityMetrics(sb, {
        period: {
          period: range.period,
          fromIso: range.fromIso as string,
          toIso: range.toIso as string,
          from: range.fromDate,
          to: range.toDate,
        },
        scope: input.scope ?? null,
        now,
      })
    : null;
  if (snapshot) sectionErrors.push(...snapshot.sectionErrors);

  const values = COMMUNITY_METRIC_DEFINITIONS.map((d) => snapshot?.values.get(d.id)).filter(
    (v): v is CommunityMetricValue => Boolean(v) && !v!.forbidden
  );

  // 「이의신청」 처리할 일 = 지표 레지스트리 `community.appeals_waiting`(로더가 DB 함수 `admin_community_appeals_page` pending 으로 채움 ·
  // 이의신청 화면 「판정 대기」 탭과 같은 정의·같은 주소 `/admin/community/appeals`). 따로 덮어쓰지 않는다.
  const visible = (v: CommunityMetricValue) => v.showWhenZero || v.value === null || v.value > 0;

  const actionRequired = values.filter((v) => v.section === "action" && visible(v)).map(toAction);
  const issues = values.filter((v) => v.section === "risk" && visible(v)).map(toAction);
  const currentState = values.filter((v) => v.section === "state").map(toMetric);
  const periodStats = values.filter((v) => v.section === "period").map(toMetric);

  // D-5 최근 처리 — 관리자 조치 10건 · 최근 신고 10건
  const recent: AdminDomainRecentItem[] = [];
  const recentReports: AdminDomainRecentItem[] = [];
  try {
    const [auditRes, reportRes] = await Promise.all([
      (sb as any)
        .from("audit_logs")
        .select("id, actor_id, target_type, target_id, action, created_at")
        .eq("actor_type", "admin")
        .or(communityAuditTargetOrFilter())
        .order("created_at", { ascending: false })
        .limit(10),
      (sb as any)
        .from("community_reports")
        .select("id, target_type, target_id, reason, status, created_at")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    if (auditRes.error) sectionErrors.push(`community_recent_actions:${internalErrorCode("load_failed", "[load-community-domain-dashboard]", auditRes.error)}`);
    if (reportRes.error) sectionErrors.push(`community_recent_reports:${internalErrorCode("load_failed", "[load-community-domain-dashboard]", reportRes.error)}`);
    const actorIds = [...new Set(((auditRes.data ?? []) as { actor_id?: string }[]).map((r) => r.actor_id).filter(Boolean))];
    const names = new Map<string, string>();
    if (actorIds.length) {
      const { data: people } = await (sb as any).from("profiles").select("id, nickname, username").in("id", actorIds);
      for (const p of (people ?? []) as { id: string; nickname?: string | null; username?: string | null }[]) {
        names.set(p.id, p.nickname || p.username || "");
      }
    }
    for (const row of (auditRes.data ?? []) as Record<string, string | null>[]) {
      const actorName = row.actor_id && names.get(row.actor_id);
      const admin = catalogPair("admin_community_actor_admin");
      recent.push({
        id: String(row.id),
        title: String(row.action ?? ""),
        metaKo: `${actorName || admin.ko} · ${row.target_type ?? ""}`,
        metaEn: `${actorName || admin.en} · ${row.target_type ?? ""}`,
        href: `/admin/community/audit?targetType=${encodeURIComponent(String(row.target_type ?? ""))}&targetId=${encodeURIComponent(String(row.target_id ?? ""))}`,
        at: row.created_at ?? null,
      });
    }
    for (const row of (reportRes.data ?? []) as Record<string, string | null>[]) {
      recentReports.push({
        id: String(row.id),
        title: String(row.reason ?? row.id),
        metaKo: `${row.target_type ?? "post"} · ${row.status ?? ""}`,
        metaEn: `${row.target_type ?? "post"} · ${row.status ?? ""}`,
        href: `${ARO_IA_001_COMMUNITY_REPORTS_PATH}?reportId=${encodeURIComponent(String(row.id))}`,
        at: row.created_at ?? null,
      });
    }
  } catch (e) {
    sectionErrors.push(`community_recent:${internalErrorCode("load_failed", "[load-community-domain-dashboard]", e)}`);
  }

  return {
    domain: "community",
    titleKo: catalogPair("admin_s7m_cdash_title").ko,
    titleEn: catalogPair("admin_s7m_cdash_title").en,
    descriptionKo: catalogPair("admin_s7m_cdash_description", { min: COMMUNITY_ADMIN_REASON_MIN_LENGTH }).ko,
    descriptionEn: catalogPair("admin_s7m_cdash_description", { min: COMMUNITY_ADMIN_REASON_MIN_LENGTH }).en,
    currentState,
    actionRequired,
    domainHealth: periodStats,
    issues,
    issuesCta: catalogPair("admin_review"),
    primaryEntries: [
      { id: "reports", ...entryLabel("admin_s7m_cdash_entry_reports"), href: `${ARO_IA_001_COMMUNITY_REPORTS_PATH}?tab=pending`, frequency: "DAILY_CRITICAL" },
      { id: "posts", ...entryLabel("admin_s7m_cdash_entry_posts"), href: "/admin/community/posts", frequency: "FREQUENT" },
      { id: "comments", ...entryLabel("admin_s7m_cdash_entry_comments"), href: "/admin/community/comments", frequency: "FREQUENT" },
      { id: "members", ...entryLabel("admin_s7m_cdash_entry_members"), href: "/admin/community/members", frequency: "FREQUENT" },
      { id: "restrictions", ...entryLabel("admin_s7m_cdash_entry_restrictions"), href: "/admin/community/restrictions?tab=active", frequency: "FREQUENT" },
      { id: "support", ...entryLabel("admin_s7m_cdash_entry_support"), href: "/admin/community/support?status=waiting", frequency: "FREQUENT" },
    ],
    contextEntries: [
      { id: "promo", ...entryLabel("admin_s7m_cdash_entry_promo"), href: "/admin/community/ads?group=promotion", frequency: "OCCASIONAL" },
      { id: "points", ...entryLabel("admin_s7m_cdash_entry_points"), href: "/admin/community/points", frequency: "OCCASIONAL" },
      { id: "point", ...entryLabel("admin_s7m_cdash_entry_point"), href: ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH, frequency: "CONFIGURATION" },
      { id: "stats", ...entryLabel("admin_s7m_cdash_entry_stats"), href: "/admin/community/stats", frequency: "OCCASIONAL" },
      { id: "audit", ...entryLabel("admin_s7m_cdash_entry_audit"), href: "/admin/community/audit", frequency: "OCCASIONAL" },
      { id: "topics", ...entryLabel("admin_s7m_cdash_entry_topics"), href: "/admin/community/topics", frequency: "CONFIGURATION" },
      { id: "settings", ...entryLabel("admin_s7m_cdash_entry_settings"), href: "/admin/community/settings", frequency: "CONFIGURATION" },
      // 설계 §C-1: 최고 관리자만 노출 — 화면 재설계 시 권한으로 숨긴다.
      {
        id: "reset",
        ...entryLabel("admin_s7m_cdash_entry_reset"),
        href: buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.community),
        frequency: "CONFIGURATION",
      },
    ],
    recent,
    recentReports,
    sectionErrors,
    lastUpdatedAt: snapshot?.lastUpdatedAt ?? new Date().toISOString(),
    periodRange: range ? { period: range.period, from: range.fromDate, to: range.toDate, timezone: "Asia/Manila" } : null,
    periodStats,
    metricValues: values.map((v) => ({ ...v })),
  };
}

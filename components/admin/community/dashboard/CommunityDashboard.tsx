"use client";

/**
 * 커뮤니티 대시보드 (설계 §D) — 지금 처리할 일 → 현재 상태 → 기간 통계 → 최근 처리·최근 신고.
 * - 처리 대기는 기간과 무관한 현재 값, 기간 통계만 선택 기간(필리핀 시간)을 따른다.
 * - 값을 확인하지 못한 지표는 「확인 불가」 (0 으로 표시하지 않는다). 권한 밖 지표는 서버가 뺀다.
 * - 화면이 보이는 동안 60초마다 서버 값을 다시 읽는다 (Realtime 구독 없음).
 */
import { pickByLanguage } from "@/lib/i18n/pick-by-language";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import type { AdminDomainDashboardModel, AdminDomainMetric } from "@/lib/admin/domain-dashboard/types";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  adminCommunityLabel,
  splitCommunityReportReason,
} from "@/lib/admin/status-labels/community-status-labels";
import { useCommunityQueryState, CommunityTimeCell } from "@/components/admin/community/kit/CommunityAdminKit";
import { CommunityStatsPeriodPicker } from "@/components/admin/community/dashboard/CommunityStatsPeriodPicker";
import {
  communityAuditActionLabel,
  communityAuditTargetLabel,
} from "@/components/admin/community/audit/community-audit-labels";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminUnavailableChip } from "@/components/admin/ui/AdminToneBadge";
import { AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { CommunityLiveSurfaceId, CommunityLiveSurfaceRow } from "@/lib/admin/domain-dashboard/community-live-surfaces-model";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";


function MetricValue({ value }: { value: number | null }) {
  if (value === null) return <AdminUnavailableChip ko />;
  return <span className="text-[20px] font-bold leading-7 text-sam-fg">{formatAdminNumber(value)}</span>;
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-sam-fg">{title}</h2>
        {hint ? <div className="text-[12px] text-sam-muted">{hint}</div> : null}
      </div>
      {children}
    </section>
  );
}

function MetricCard({
  label,
  value,
  href,
  sub,
  danger,
}: {
  label: string;
  value: number | null;
  href?: string;
  sub?: ReactNode;
  danger?: boolean;
}) {
  const body = (
    <div
      className={[
        "flex h-full flex-col justify-between gap-2 rounded-ui-rect border bg-sam-surface p-3",
        danger ? "border-sam-danger" : "border-sam-border",
        href ? "hover:border-sam-primary" : "",
      ].join(" ")}
    >
      <span className={["text-[13px] font-medium", danger ? "text-sam-danger" : "text-sam-muted"].join(" ")}>{label}</span>
      <MetricValue value={value} />
      {sub ? <span className="text-[12px] text-sam-muted">{sub}</span> : null}
    </div>
  );
  return href ? (
    <Link href={href} prefetch={false} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

const GRID = "grid gap-2 sm:grid-cols-2 lg:grid-cols-4";

/** 「기간 통계」 신규 게시글은 회원/외부 수집/현재 공개를 한 카드에 묶는다 */
const POST_PARTS = ["community.period.posts_member", "community.period.posts_imported", "community.period.posts_active_now"];

function periodLabel(range: AdminDomainDashboardModel["periodRange"]): string {
  if (!range) return "";
  if (range.from && range.to) return range.from === range.to ? range.from : `${range.from} ~ ${range.to}`;
  return "";
}

export function CommunityDashboard({
  model,
  isSuperAdmin,
  liveSurfaces = null,
}: {
  model: AdminDomainDashboardModel;
  isSuperAdmin: boolean;
  /** 「지금 앱에 떠 있는 것」 (5단계 S14) — null = 읽지 못함 */
  liveSurfaces?: CommunityLiveSurfaceRow[] | null;
}) {
  const { t, language } = useI18n();
  /** 지표·바로가기 라벨은 서버가 ko·en 을 함께 준다 — 화면 언어로 고른다 (정보 공유 단독 운영 1단계 · 영어 화면 한국어 노출 결함) */
  const lbl = (x: { labelKo: string; labelEn: string }) => (pickByLanguage(language, x.labelKo, x.labelEn));
  const router = useRouter();
  const q = useCommunityQueryState();
  const [refreshing, startRefresh] = useTransition();

  const refresh = () => startRefresh(() => router.refresh());

  // 자동 갱신 없음 — 서버 화면 전체를 다시 그리는 router.refresh 주기 호출 금지(관리자 자동 갱신 정책).
  // 처리 대기는 운영 홈 대시보드(60초 핵심 지표)와 상단 알림이 갱신한다. 이 화면은 진입·[새로고침] 때 읽는다.

  const updated = model.lastUpdatedAt ? formatAdminManilaDateTime(model.lastUpdatedAt).slice(11) : null;
  const pending = [...model.issues.map((i) => ({ ...i, danger: true })), ...model.actionRequired.map((i) => ({ ...i, danger: false }))];
  const periodStats: AdminDomainMetric[] = model.periodStats ?? model.domainHealth;
  const byId = new Map(periodStats.map((m) => [m.id, m]));
  const postsTotal = byId.get("community.period.posts_total");
  const otherPeriod = periodStats.filter((m) => m.id !== "community.period.posts_total" && !POST_PARTS.includes(m.id));
  const part = (id: string) => {
    const v = byId.get(id)?.value;
    return v === null || v === undefined ? t("admin_community_dash_unavailable") : formatAdminNumber(v);
  };

  const entries = [...model.primaryEntries, ...model.contextEntries].filter((e) => e.id !== "reset");
  const reset = model.contextEntries.find((e) => e.id === "reset");

  return (
    <div data-community-dashboard="1" className="space-y-6">
      <AdminPageHeader
        titleKey="admin_community_dash_title"
        descriptionKey="admin_community_dash_subtitle"
        actions={{
          secondary: [
            <span key="updated" className="text-[13px] text-sam-muted" data-community-dashboard-updated="1">
              {t("admin_community_dash_last_updated", { time: updated ? `${updated} PHT` : "—" })}
            </span>,
            <AdminActionButton key="refresh" variant="secondary" disabled={refreshing} onClick={refresh}>
              {refreshing ? t("admin_community_dash_refreshing") : t("admin_community_dash_refresh")}
            </AdminActionButton>,
          ],
        }}
      />

      {model.sectionErrors.length > 0 ? (
        <div role="status" className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-warning">
          {t("admin_community_dashboard_partial_metrics")}
          <AdminTechDetails ko>
            {model.sectionErrors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </AdminTechDetails>
        </div>
      ) : null}

      <Section title={t("admin_community_dash_todo_title")} hint={t("admin_community_dash_todo_hint")}>
        {pending.length === 0 ? (
          <p className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-4 text-center text-[13px] text-sam-muted">
            {t("admin_community_dashboard_no_tasks")}
          </p>
        ) : (
          <div className={GRID}>
            {pending.map((a) => (
              <MetricCard key={a.id} label={lbl(a)} value={a.count} href={a.href || undefined} danger={a.danger} />
            ))}
          </div>
        )}
      </Section>

      <LiveSurfacesSection rows={liveSurfaces} />

      <Section title={t("admin_community_dash_status_title")}>
        <div className={GRID}>
          {model.currentState.map((m) => (
            <MetricCard key={m.id} label={lbl(m)} value={m.value} href={m.href} />
          ))}
        </div>
      </Section>

      <Section
        title={t("admin_community_dash_period_title")}
        hint={periodLabel(model.periodRange) ? t("admin_community_dash_period_pht", { period: periodLabel(model.periodRange) }) : undefined}
      >
        <div className="flex flex-wrap items-end gap-2">
          <CommunityStatsPeriodPicker
            key={`${model.periodRange?.period}-${model.periodRange?.from}-${model.periodRange?.to}`}
            period={q.get("period") || model.periodRange?.period || "7d"}
            from={q.get("from") || model.periodRange?.from || ""}
            to={q.get("to") || model.periodRange?.to || ""}
            onChange={(v) => q.set({ period: v.period, from: v.from || null, to: v.to || null })}
          />
          <AdminActionLink
            href={`/admin/community/stats?${new URLSearchParams(
              Object.fromEntries(
                Object.entries({
                  period: model.periodRange?.period ?? "7d",
                  from: model.periodRange?.period === "custom" ? model.periodRange?.from ?? "" : "",
                  to: model.periodRange?.period === "custom" ? model.periodRange?.to ?? "" : "",
                }).filter(([, v]) => v)
              )
            ).toString()}`}
            variant="ghost"
          >
            {t("admin_community_dashboard_stats_details")}
          </AdminActionLink>
        </div>
        <div className={GRID}>
          {postsTotal ? (
            <MetricCard
              label={lbl(postsTotal)}
              value={postsTotal.value}
              href={postsTotal.href}
              sub={t("admin_community_dashboard_posts_breakdown", {
                member: part("community.period.posts_member"),
                imported: part("community.period.posts_imported"),
                active: part("community.period.posts_active_now"),
              })}
            />
          ) : null}
          {otherPeriod.map((m) => (
            <MetricCard key={m.id} label={lbl(m)} value={m.value} href={m.href} />
          ))}
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t("admin_community_dash_recent_actions")} hint={<Link href="/admin/community/audit" className="underline">{t("admin_community_dash_all_audit")}</Link>}>
          <RecentList
            empty={t("admin_community_dash_no_recent_actions")}
            items={model.recent.map((r) => {
              const [who, targetType] = String(r.metaKo ?? "").split(" · ");
              return {
                id: r.id,
                title: communityAuditActionLabel(r.title, t),
                meta: `${who || t("admin_community_dash_admin_fallback")} · ${communityAuditTargetLabel(targetType, t)}`,
                href: r.href,
                at: r.at ?? null,
              };
            })}
          />
        </Section>
        <Section
          title={t("admin_community_dash_recent_reports")}
          hint={<Link href="/admin/community/reports?status=pending" className="underline">{t("admin_community_dash_report_inbox")}</Link>}
        >
          <RecentList
            empty={t("admin_community_dash_no_recent_reports")}
            items={(model.recentReports ?? []).map((r) => {
              const { code, text } = splitCommunityReportReason(r.title);
              const [target, status] = String(r.metaKo ?? "").split(" · ");
              return {
                id: r.id,
                title: `${adminCommunityLabel("report_reason", code, language !== "en").label}${text ? ` · ${text.slice(0, 40)}` : ""}`,
                meta: adminCommunityLabel("report_target", target, language !== "en").label,
                badge: adminCommunityLabel("report_status", status, language !== "en"),
                href: r.href,
                at: r.at ?? null,
              };
            })}
          />
        </Section>
      </div>

      <Section title={t("admin_community_dash_shortcuts")}>
        <div className="flex flex-wrap gap-2">
          {entries.map((e) => (
            <AdminActionLink key={e.id} href={e.href} variant="secondary">
              {lbl(e)}
            </AdminActionLink>
          ))}
        </div>
        {isSuperAdmin && reset ? (
          <p className="pt-2 text-[12px] text-sam-muted">
            {t("admin_community_dashboard_super_admin_only")} ·{" "}
            <Link href={reset.href} prefetch={false} className="underline">
              {lbl(reset)}
            </Link>
          </p>
        ) : null}
      </Section>
    </div>
  );
}

/** 줄 이름 · 이동 버튼 문구 (5단계 S14 · 시안 §4-1) */
const LIVE_LABEL: Record<CommunityLiveSurfaceId, { label: MessageKey; link: MessageKey }> = {
  notices: { label: "admin_info_share_live_row_notices", link: "admin_info_share_live_link_notices" },
  pinned: { label: "admin_info_share_live_row_pinned", link: "admin_info_share_live_link_notices" },
  promotion: { label: "admin_info_share_live_row_promotion", link: "admin_info_share_live_link_ads_list" },
  feed_banner: { label: "admin_info_share_live_row_feed_banner", link: "admin_info_share_live_link_placements" },
  popup: { label: "admin_info_share_live_row_popup", link: "admin_info_share_live_link_placements" },
  ptr: { label: "admin_info_share_live_row_ptr", link: "admin_info_share_live_link_placements" },
  event_banner: { label: "admin_info_share_live_row_event_banner", link: "admin_info_share_live_link_placements" },
};

/** 「지금 앱에 떠 있는 것」 — 공지·고정·상위노출·피드 배너·팝업·당겨서 새로고침·이벤트 배너, 줄마다 그 화면으로 */
function LiveSurfacesSection({ rows }: { rows: CommunityLiveSurfaceRow[] | null }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  return (
    <Section title={t("admin_info_share_live_title")} hint={t("admin_info_share_live_hint")}>
      <AdminManagementTableViewport dataAttrs={{ "data-community-dashboard-live": "1" }}>
        {rows === null ? (
          <p className="px-3 py-4 text-center text-[13px] text-sam-muted">
            <AdminUnavailableChip ko={ko} />
          </p>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-sam-border text-left text-[12px] text-sam-muted">
                <th className="px-3 py-2 font-medium">{t("admin_info_share_live_col_spot")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("admin_info_share_live_col_live")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-sam-border-soft">
              {rows.map((r) => (
                <tr key={r.id} data-community-dashboard-live-row={r.id}>
                  <td className="px-3 py-2 text-sam-fg">{t(LIVE_LABEL[r.id].label)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-sam-fg">
                    {r.count === null ? <AdminUnavailableChip ko={ko} /> : formatAdminNumber(r.count)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <AdminActionLink href={r.href} size="sm" variant="secondary">
                      {t(LIVE_LABEL[r.id].link)}
                    </AdminActionLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </AdminManagementTableViewport>
      <p className="text-[12px] text-sam-muted">{t("admin_info_share_live_global_note")}</p>
    </Section>
  );
}

function RecentList({
  items,
  empty,
}: {
  items: {
    id: string;
    title: string;
    meta: string;
    href?: string;
    at: string | null;
    badge?: { label: string; tone: Parameters<typeof AdminToneBadge>[0]["tone"] };
  }[];
  empty: string;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-4 text-center text-[13px] text-sam-muted">
        {empty}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border bg-sam-surface">
      {items.map((it) => {
        const row = (
          <div className="flex items-start justify-between gap-3 px-3 py-2 text-[13px]">
            <div className="min-w-0">
              <p className="truncate font-medium text-sam-fg">{it.title}</p>
              <p className="text-[12px] text-sam-muted">{it.meta}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1 text-[12px] text-sam-muted">
              {it.badge ? <AdminToneBadge tone={it.badge.tone}>{it.badge.label}</AdminToneBadge> : null}
              <CommunityTimeCell iso={it.at} />
            </div>
          </div>
        );
        return (
          <li key={it.id}>
            {it.href ? (
              <Link href={it.href} prefetch={false} className="block hover:bg-sam-app">
                {row}
              </Link>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}

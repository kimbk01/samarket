"use client";

/**
 * 통합 대시보드 (설계 v4 §3) — 요약 띠 8칸 → 탭 8 → 본문(좌: 지표 6칸(전체 현황 8칸)·추세·공지·바로가기 / 우: 처리 대기 · 최근 활동) → 상태 줄.
 * - 지표 칸: 라벨 · 기간 칩(현재/선택 기간/24시간/최근 7일) · 값 + 단위(건·명·곳·개·₱) · 이동 화살표(→ 필터 적용 화면).
 * - 탭 접근 거부(`denied`, 예: 채팅 탭 · `chats` 권한 없음) = 탭 본문 대신 접근 거부 안내 (G-04).
 * - 추세: 선택 기간이 끝나는 날(PHT)에서 끝나는 7일/30일 — 「어제」면 어제에서 끝난다. 정의가 있는 추세(7일 활성)는 정의를 표시.
 * - 페이지는 스크롤하지 않는다. 오른쪽 목록만 안에서 스크롤, 높이가 모자라면(≈690 미만) 본문만 스크롤.
 * - 수치는 `/api/admin/dashboard/overview` (지표 레지스트리) 에서만 받는다. 지표 값 = 링크로 이동한 화면 값.
 *   실패 = 이전 값 + 「불러오기 실패」(0 금지). 기간을 바꾸면 이전 기간 값은 버린다(다른 기간 값을 남기지 않는다).
 * - 상단: [새로고침](회원목록과 같이 스피너·pressed). 하단 상태 줄: 갱신 시각 · 자동 5분(종 숫자가 바뀌면 바로)/쉼 · 기간(PHT).
 *   수동 새로고침·기간 변경·탭 첫 진입 = ALL_PARTS. 이미 받은 탭 = silent SOFT_TAB_PARTS만.
 *   자동 5분 = AUTO_REFRESH_PARTS(띠·지표·처리 대기)만 · 종 숫자가 바뀌면 바로 1번(최소 30초). 창이 숨겨지면 자동 갱신을 멈춘다.
 *   입력(마우스·키보드·터치) 없이 10분이면 쉬고 「자동 갱신 쉼 — 화면을 누르면 다시 시작」을 보인다(2026-11-29 설계 C).
 *   좁은 폭(≤1024)만 당겨서 새로고침(동일 refreshAll). 수동 연타 = 1비행. 화면을 나가면 진행 중 조회 취소(새 조회가 앞 조회를 취소하지 않음).
 * - 탭은 주소 `?tab=`, 기간은 `?period=` 에 남는다.
 */
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminTabs, adminTabButtonId, adminTabPanelId, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";
import { DibaySpinner } from "@/components/ui/DibaySpinner";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { usePullToRefreshAtDocumentTop } from "@/lib/ui/use-pull-to-refresh-document-top";
import {
  ADMIN_DASHBOARD_DEFAULT_TAB,
  ADMIN_DASHBOARD_TABS,
  parseAdminDashboardTab,
  type AdminDashboardTabId,
} from "@/lib/admin/metrics/registry";
import {
  ADMIN_DASHBOARD_DEFAULT_PERIOD,
  ADMIN_DASHBOARD_PERIOD_LABEL,
  ADMIN_DASHBOARD_PERIODS,
  parseAdminDashboardPeriod,
  type AdminDashboardPeriod,
} from "@/lib/admin/metrics/dashboard-period";
import {
  ADMIN_DASHBOARD_UNIT_SUFFIX,
  adminDashboardPayloadHasErrors,
  formatAdminDashboardValue,
  mergeAdminDashboardBand,
  mergeAdminDashboardMetrics,
  mergeAdminDashboardPending,
  type AdminDashboardBandTile,
  type AdminDashboardMetricValue,
  type AdminDashboardNoticesPayload,
  type AdminDashboardOverviewPayload,
  type AdminDashboardPendingPayload,
  type AdminDashboardRecentPayload,
  type AdminDashboardTrendPayload,
} from "@/lib/admin/metrics/dashboard-overview-contract";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { useAdminAutoRefresh } from "@/lib/admin/use-admin-auto-refresh";
import { useAdminStorePointPendingCount } from "@/components/admin/store-points/admin-store-point-pending-context";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

/**
 * 자동 갱신 주기 = 5분 (2026-12-01 · `scaling-audit-2026-12-01.md` 정정 순서 ④ · Owner 「정정 순서로」).
 * 처리 대기 숫자는 관리자 종(실시간 신호 + 75초 조회)과 같은 출처라, 종 숫자가 바뀌면 그때 바로 다시 읽는다
 * (`adminDashboardBellFingerprint`). 예전: 켜 둔 창 1개가 1분마다 전체 지표를 다시 집계(11-30 하루 Supabase 13,564건).
 */
export const ADMIN_DASHBOARD_REFRESH_MS = 300_000;
/** 종 숫자 변화로 다시 읽는 최소 간격(처리 대기를 읽은 마지막 조회부터) — 신호가 몰려도 60초에 1번. 막힌 변화는 버리지 않고 간격 끝에 1번 */
export const ADMIN_DASHBOARD_BELL_TRIGGER_MIN_GAP_MS = 60_000;

/** 종(처리 대기) 결과 지문 — 숫자가 바뀌었을 때만 달라진다. 아직 못 읽었거나 오류면 null(다시 읽기 신호 아님) */
export function adminDashboardBellFingerprint(input: {
  queueLoadState: "loading" | "ok" | "error";
  queueCategories: readonly { key: string; count: number | null; status: string }[];
}): string | null {
  if (input.queueLoadState !== "ok") return null;
  return input.queueCategories.map((c) => `${c.key}:${c.status}:${c.count ?? "-"}`).join("|");
}
/** 입력(마우스·키보드·터치) 없이 이 시간이 지나면 자동 갱신을 쉰다 — 켜 두고 안 보는 창 (2026-11-29 설계 C) */
export const ADMIN_DASHBOARD_IDLE_PAUSE_MS = 10 * 60_000;
const TABS_ID = "admin-dashboard";
const SIDE_TABS_ID = "admin-dashboard-side";
const ALL_PARTS = "band,metrics,trend,pending,recent,notices";
/** 이미 받은 탭 재진입 = 핵심만 silent (추세·최근·공지는 유지). */
const SOFT_TAB_PARTS = "band,metrics,pending";
/** 자동 갱신(5분·종 변화) = 핵심 지표만 (띠·현재 탭 지표·처리 대기). 추세·최근 활동·공지는 진입·기간 변경·수동 새로고침 때만. */
const AUTO_REFRESH_PARTS = "band,metrics,pending";

export type AdminDashboardTabData = {
  metrics: AdminDashboardMetricValue[];
  shortcuts: NonNullable<AdminDashboardOverviewPayload["shortcuts"]>;
  trend: AdminDashboardTrendPayload | null;
  pending: AdminDashboardPendingPayload | null;
  /** 탭 접근 거부 (서버 접근표 판정) */
  denied?: boolean;
};

export type AdminDashboardInitialState = {
  tab?: AdminDashboardTabId;
  period?: AdminDashboardPeriod;
  band?: AdminDashboardBandTile[];
  tabData?: Partial<Record<AdminDashboardTabId, AdminDashboardTabData>>;
  recent?: AdminDashboardRecentPayload | null;
  notices?: AdminDashboardNoticesPayload | null;
  generatedAt?: string | null;
};

type SidePanel = "pending" | "recent";

const EMPTY_TAB: AdminDashboardTabData = { metrics: [], shortcuts: [], trend: null, pending: null };

const card =
  "rounded-ui-rect border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)]";
const muted = "text-[var(--admin-console-muted)]";
const fg = "text-[var(--admin-console-fg)]";

function markStale(m: AdminDashboardMetricValue): AdminDashboardMetricValue {
  return { ...m, error: m.error ?? "fetch_failed", stale: m.value !== null };
}

function mergeTrend(
  prev: AdminDashboardTrendPayload | null,
  next: AdminDashboardTrendPayload
): AdminDashboardTrendPayload {
  if (next.error && prev && prev.id === next.id && prev.days === next.days && prev.points.length) {
    return { ...next, points: prev.points };
  }
  return next;
}

type DashT = ReturnType<typeof useI18n>["t"];

/** 지표 기간 칩 — 현재 / 오늘(고정) / 24시간·최근 7일(채팅 고정 창) / 선택 기간. */
function periodChipLabel(m: AdminDashboardMetricValue, period: AdminDashboardPeriod, ko: boolean, t: DashT): string {
  if (m.period === "now") return t("admin_dashboard_now");
  if (m.period === "last_24h") return t("admin_dash_chat_period_24h");
  if (m.period === "last_7d") return t("admin_dash_chat_period_7d");
  if (m.period === "today_fixed") return ADMIN_DASHBOARD_PERIOD_LABEL.today[ko ? "ko" : "en"];
  return ADMIN_DASHBOARD_PERIOD_LABEL[period][ko ? "ko" : "en"];
}

/** 값 뒤 단위 (건·명·곳 — ₱ 는 값 앞) */
function unitSuffix(unit: AdminDashboardMetricValue["unit"], ko: boolean): string {
  return ADMIN_DASHBOARD_UNIT_SUFFIX[unit][ko ? "ko" : "en"];
}

function PeriodChip({ label }: { label: string }) {
  return (
    <span
      className={`shrink-0 rounded-full bg-[var(--admin-console-hover)] px-1.5 text-[12px] leading-4 ${muted}`}
      data-admin-metric-period-chip="1"
    >
      {label}
    </span>
  );
}

/** 값 + 실패 표시 (실패 시 이전 값 유지, 없으면 「—」). */
function MetricValueText({
  m,
  className,
  failedLabel,
  ko,
}: {
  m: AdminDashboardMetricValue;
  className: string;
  failedLabel: string;
  ko: boolean;
}) {
  const failed = Boolean(m.error);
  const suffix = m.value === null ? "" : unitSuffix(m.unit, ko);
  return (
    <span className="flex min-w-0 items-baseline gap-1">
      <span className={`${className} tabular-nums`} data-admin-metric-value={m.id}>
        {formatAdminDashboardValue(m.value, m.unit)}
      </span>
      {suffix ? (
        <span className={`shrink-0 text-[13px] ${muted}`} data-admin-metric-unit={m.unit}>
          {suffix}
        </span>
      ) : null}
      {failed ? (
        <span className="truncate text-[12px] font-medium text-sam-warning" data-admin-metric-failed="1">
          {failedLabel}
        </span>
      ) : null}
    </span>
  );
}

function BandTileView({
  tile,
  ko,
  period,
  failedLabel,
  onSelectTab,
  t,
}: {
  tile: AdminDashboardBandTile;
  ko: boolean;
  t: DashT;
  period: AdminDashboardPeriod;
  failedLabel: string;
  onSelectTab: (tab: AdminDashboardTabId) => void;
}) {
  const label = ko ? tile.labelKo : tile.labelEn;
  const short = ko ? tile.shortKo : tile.shortEn;
  const secondary = tile.secondary;
  const metricTip = (m: AdminDashboardMetricValue) =>
    `${ko ? m.labelKo : m.labelEn} (${periodChipLabel(m, period, ko, t)}): ${formatAdminDashboardValue(m.value, m.unit)}${m.value === null ? "" : unitSuffix(m.unit, ko)}`;
  const tip = [metricTip(tile.primary), secondary ? metricTip(secondary) : ""].filter(Boolean).join(" · ");
  // 수정 계획 1-3: 현재 상태 지표에도 「현재」 칩 (기간 적용 대상이 아님을 표시)
  const primaryChip = periodChipLabel(tile.primary, period, ko, t);
  const body = (
    <>
      <span className={`flex min-w-0 items-center gap-1 text-[12px] font-medium leading-4 ${muted}`}>
        <span className="min-w-0 truncate">
          <span className="hidden min-[1280px]:inline">{label}</span>
          <span className="min-[1280px]:hidden">{short}</span>
        </span>
        {primaryChip ? <PeriodChip label={primaryChip} /> : null}
      </span>
      <MetricValueText m={tile.primary} className={`text-[20px] font-bold leading-7 ${fg}`} failedLabel={failedLabel} ko={ko} />
      {secondary ? (
        <span
          className={`block truncate text-[12px] leading-4 tabular-nums ${muted}`}
          data-admin-band-secondary={secondary.id}
        >
          {(ko ? secondary.shortKo ?? secondary.labelKo : secondary.shortEn ?? secondary.labelEn) +
            (secondary.period === "now" ? "" : `(${periodChipLabel(secondary, period, ko, t)})`) +
            " "}
          {formatAdminDashboardValue(secondary.value, secondary.unit)}
          {secondary.value === null ? "" : unitSuffix(secondary.unit, ko)}
          {secondary.error ? ` · ${failedLabel}` : ""}
        </span>
      ) : null}
    </>
  );
  const cls = `${card} flex h-full min-w-0 flex-col justify-center overflow-hidden px-2.5 text-left hover:border-[var(--admin-console-accent)] min-[1280px]:px-3`;
  if (tile.tab) {
    const tab = tile.tab;
    return (
      <AdminListItemButton title={tip} className={cls} data-admin-band-tile={tile.id} onClick={() => onSelectTab(tab)}>
        {body}
      </AdminListItemButton>
    );
  }
  return (
    <Link href={tile.href} prefetch={false} title={tip} className={cls} data-admin-band-tile={tile.id}>
      {body}
    </Link>
  );
}

function MetricTile({
  m,
  ko,
  t,
  period,
  failedLabel,
}: {
  m: AdminDashboardMetricValue;
  ko: boolean;
  t: ReturnType<typeof useI18n>["t"];
  period: AdminDashboardPeriod;
  failedLabel: string;
}) {
  const label = ko ? m.labelKo : m.labelEn;
  return (
    <Link
      href={m.href}
      prefetch={false}
      title={label}
      aria-label={`${t("admin_dash_v4_metric_go", { label })}: ${formatAdminDashboardValue(m.value, m.unit)}${m.value === null ? "" : unitSuffix(m.unit, ko)}`}
      data-admin-metric-tile={m.id}
      className={`${card} group flex h-[76px] min-w-0 flex-col justify-center px-3 hover:border-[var(--admin-console-accent)]`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={`min-w-0 truncate text-[13px] leading-5 ${muted}`}>{label}</span>
        <PeriodChip label={periodChipLabel(m, period, ko, t)} />
        {/* 이동 표시 — 누르면 같은 필터가 걸린 처리 화면으로 간다 */}
        <span aria-hidden className={`ml-auto shrink-0 text-[14px] leading-5 ${muted} group-hover:translate-x-0.5`} data-admin-metric-arrow="1">
          →
        </span>
      </span>
      <MetricValueText m={m} className={`text-[20px] font-bold leading-7 ${fg}`} failedLabel={failedLabel} ko={ko} />
      {m.detail && m.value !== null ? (
        <span className={`block truncate text-[12px] leading-4 tabular-nums ${muted}`} data-admin-metric-detail={m.id}>
          {t(m.detail.labelKey)} {formatAdminDashboardValue(m.detail.value, m.unit)}
          {unitSuffix(m.unit, ko)}
        </span>
      ) : null}
    </Link>
  );
}

/** 막대 추세 — 왼쪽 Y축(최대·중간·0, 단위 포함), 아래 X축(PHT 날짜 MM-DD). */
function TrendView({
  trend,
  ko,
  t,
  failedLabel,
}: {
  trend: AdminDashboardTrendPayload | null;
  ko: boolean;
  t: ReturnType<typeof useI18n>["t"];
  failedLabel: string;
}) {
  const max = Math.max(1, ...(trend?.points ?? []).flatMap((p) => Object.values(p.values)));
  const seriesColors = ["bg-[var(--admin-console-accent)]", "bg-[var(--admin-console-muted)]"];
  const suffix = trend ? unitSuffix(trend.unit, ko) : "";
  const axis = (v: number) => (trend ? `${formatAdminDashboardValue(v, trend.unit)}${suffix}` : "");
  /** 계열별 창 합계 (예: 7일 활성 = 「마지막 로그인」 합계) */
  const seriesTotal = (key: string) => (trend?.points ?? []).reduce((n, p) => n + (p.values[key] ?? 0), 0);
  const definition = trend ? (ko ? trend.definitionKo : trend.definitionEn) : undefined;
  return (
    <section
      data-admin-dashboard-trend={trend?.id ?? ""}
      className={`${card} flex min-h-[160px] flex-1 flex-col px-3 py-2`}
    >
      <header className="flex h-7 shrink-0 items-center gap-2">
        <h2 className={`truncate text-[14px] font-semibold ${fg}`}>{trend ? (ko ? trend.labelKo : trend.labelEn) : "—"}</h2>
        {trend ? (
          <span
            className={`shrink-0 text-[12px] tabular-nums ${muted}`}
            data-admin-trend-days={trend.days}
            data-admin-trend-window={`${trend.fromDay}~${trend.toDay}`}
          >
            {t("admin_dash_v4_trend_window", { from: trend.fromDay.slice(5), to: trend.toDay.slice(5), n: trend.days })}
          </span>
        ) : null}
        {trend?.series.length ? (
          <span className={`flex min-w-0 items-center gap-2 text-[12px] ${muted}`}>
            {trend.series.map((s, i) => (
              <span key={s.key} className="inline-flex items-center gap-1 tabular-nums" data-admin-trend-series-total={s.key}>
                <span className={`inline-block h-2 w-2 rounded-full ${seriesColors[i % 2]}`} aria-hidden />
                {ko ? s.labelKo : s.labelEn}
                {trend.points.length ? ` ${t("admin_dash_v4_trend_total")} ${axis(seriesTotal(s.key))}` : ""}
              </span>
            ))}
          </span>
        ) : null}
        {trend?.error ? <span className="text-[12px] text-sam-warning">{failedLabel}</span> : null}
      </header>
      {definition ? (
        <p className={`shrink-0 text-[12px] leading-4 ${muted}`} data-admin-trend-definition="1">
          {definition}
        </p>
      ) : null}
      {trend && trend.points.length ? (
        <div className="flex min-h-0 flex-1 gap-1 pt-1" role="img" aria-label={ko ? trend.labelKo : trend.labelEn}>
          <div
            className={`flex w-12 shrink-0 flex-col justify-between pb-4 text-right text-[12px] leading-3 tabular-nums ${muted}`}
            data-admin-trend-y-axis="1"
          >
            <span>{axis(max)}</span>
            <span>{axis(Math.round(max / 2))}</span>
            <span>{axis(0)}</span>
          </div>
          <div className="flex min-w-0 flex-1 items-stretch gap-1 border-l border-[var(--admin-console-border)] pl-1">
            {trend.points.map((p, i) => {
              const tip = `${p.key} · ${trend.series
                .map((s) => `${ko ? s.labelKo : s.labelEn} ${formatAdminDashboardValue(p.values[s.key] ?? 0, trend.unit)}`)
                .join(" · ")}`;
              const showLabel = trend.points.length <= 10 || i % 5 === 0 || i === trend.points.length - 1;
              return (
                <div key={p.key} className="flex min-w-0 flex-1 flex-col" title={tip}>
                  <div className="flex min-h-0 flex-1 items-end justify-center gap-px border-b border-[var(--admin-console-border)]">
                    {trend.series.map((s, si) => (
                      <span
                        key={s.key}
                        className={`w-full max-w-4 rounded-t-sm ${seriesColors[si % 2]}`}
                        style={{ height: `${Math.round(((p.values[s.key] ?? 0) / max) * 100)}%`, minHeight: 1 }}
                      />
                    ))}
                  </div>
                  <span className={`h-4 truncate text-center text-[12px] leading-4 tabular-nums ${muted}`}>
                    {showLabel ? p.key.slice(5) : ""}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className={`flex flex-1 items-center justify-center text-[13px] ${muted}`}>{t("admin_dash_v4_trend_empty")}</p>
      )}
    </section>
  );
}

function PendingList({
  pending,
  ko,
  t,
  failedLabel,
}: {
  pending: AdminDashboardPendingPayload | null;
  ko: boolean;
  t: ReturnType<typeof useI18n>["t"];
  failedLabel: string;
}) {
  const items = pending?.items ?? [];
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto" data-admin-dashboard-pending-list="1">
      {pending?.error ? <li className="px-3 pt-2 text-[12px] text-sam-warning">{failedLabel}</li> : null}
      {pending && !pending.complete && !pending.error ? (
        <li className="px-3 pt-2 text-[12px] text-sam-warning">{t("admin_dash_v4_pending_incomplete")}</li>
      ) : null}
      {items.length === 0 ? (
        <li className={`px-3 py-6 text-center text-[13px] ${muted}`}>
          {pending ? t("admin_dash_v4_pending_empty") : t("admin_dash_v4_loading")}
        </li>
      ) : (
        items.map((i) => {
          const rowBody = (
            <>
              <span
                className={`shrink-0 rounded-full px-1.5 text-[12px] font-semibold leading-5 ${i.priority === "P0_CRITICAL" ? "bg-sam-danger-soft text-sam-danger" : "bg-[var(--admin-console-hover)] " + muted}`}
              >
                {i.priority.slice(0, 2)}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13px] font-medium leading-5 ${fg}`}>{ko ? i.titleKo : i.titleEn}</span>
                <span className={`block truncate text-[12px] leading-4 ${muted}`}>
                  {ko ? i.domainKo : i.domainEn}
                  {i.unitNoteKo ? ` · ${ko ? i.unitNoteKo : i.unitNoteEn ?? i.unitNoteKo}` : ""}
                  {i.href ? "" : ` · ${t("admin_dash_v4_pending_no_list")}`}
                </span>
              </span>
              <span className={`shrink-0 text-[16px] font-bold tabular-nums ${fg}`}>
                {formatAdminDashboardValue(i.count, "count")}
              </span>
              {i.status !== "ok" ? <span className="shrink-0 text-[12px] text-sam-warning">{failedLabel}</span> : null}
            </>
          );
          const rowCls =
            "flex h-11 items-center gap-2 border-b border-[var(--admin-console-border)] px-3 min-[1280px]:h-12";
          return (
            <li key={i.key} data-admin-pending-item={i.key}>
              {i.href ? (
                <Link href={i.href} prefetch={false} className={`${rowCls} hover:bg-[var(--admin-console-hover)]`}>
                  {rowBody}
                </Link>
              ) : (
                <div className={rowCls}>{rowBody}</div>
              )}
            </li>
          );
        })
      )}
      {/* 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 이 목록은 같은 원장의 요약 — 묶음별 전체는 「전체 처리 대기함」 한 곳 */}
      <li>
        <Link
          href="/admin/customer-platform"
          prefetch={false}
          data-admin-pending-all-link="1"
          className={`flex h-10 items-center justify-end px-3 text-[12px] font-semibold text-sam-primary hover:bg-[var(--admin-console-hover)]`}
        >
          {t("admin_dash_pending_view_all")}
        </Link>
      </li>
    </ul>
  );
}

function RecentList({
  recent,
  ko,
  t,
  failedLabel,
}: {
  recent: AdminDashboardRecentPayload | null;
  ko: boolean;
  t: ReturnType<typeof useI18n>["t"];
  failedLabel: string;
}) {
  if (!recent) {
    return <p className={`px-3 py-6 text-center text-[13px] ${muted}`}>{t("admin_dash_v4_loading")}</p>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-admin-dashboard-recent-list="1">
      {recent.error ? <p className="px-3 pt-2 text-[12px] text-sam-warning">{failedLabel}</p> : null}
      {recent.groups.map((g) => (
        <section key={g.kind} data-admin-recent-group={g.kind} className="border-b border-[var(--admin-console-border)]">
          <header className="flex h-8 items-center justify-between gap-2 px-3">
            <h3 className={`truncate text-[13px] font-semibold ${fg}`}>{ko ? g.labelKo : g.labelEn}</h3>
            <Link href={g.href} prefetch={false} className={`shrink-0 text-[12px] underline ${muted}`}>
              {t("admin_dash_v4_view_all")}
            </Link>
          </header>
          {g.items.length === 0 ? (
            <p className={`px-3 pb-2 text-[12px] ${muted}`}>{t("admin_dash_v4_recent_empty")}</p>
          ) : (
            <ul>
              {g.items.map((it) => (
                <li key={it.id}>
                  <Link
                    href={it.href}
                    prefetch={false}
                    className="flex h-10 items-center gap-2 px-3 hover:bg-[var(--admin-console-hover)]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[13px] leading-5 ${fg}`}>{it.title || "—"}</span>
                      <span className={`block truncate text-[12px] leading-4 ${muted}`}>{it.sub}</span>
                    </span>
                    <span className={`shrink-0 text-[12px] tabular-nums ${muted}`}>
                      {formatAdminManilaDateTime(it.at).slice(5)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

/** 공지 (고객센터 콘텐츠 최신 5건) — 한 줄 블록, 항목을 누르면 공지 상세로 간다. */
function NoticesStrip({
  notices,
  t,
  failedLabel,
}: {
  notices: AdminDashboardNoticesPayload | null;
  t: ReturnType<typeof useI18n>["t"];
  failedLabel: string;
}) {
  if (!notices) return null;
  const stateLabel = (s: string) =>
    s === "scheduled"
      ? t("admin_dash_v4_notice_state_scheduled")
      : s === "ended"
        ? t("admin_dash_v4_notice_state_ended")
        : s === "hidden"
          ? t("admin_dash_v4_notice_state_hidden")
          : t("admin_dash_v4_notice_state_published");
  return (
    <section
      aria-label={t("admin_dash_v4_notices_title")}
      data-admin-dashboard-notices="1"
      className={`${card} flex h-9 shrink-0 items-center gap-2 overflow-hidden px-3`}
    >
      <h2 className={`shrink-0 text-[13px] font-semibold ${fg}`}>{t("admin_dash_v4_notices_title")}</h2>
      {notices.error ? <span className="shrink-0 text-[12px] text-sam-warning">{failedLabel}</span> : null}
      <ul className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden whitespace-nowrap">
        {notices.items.length === 0 && !notices.error ? (
          <li className={`text-[12px] ${muted}`}>{t("admin_dash_v4_notices_empty")}</li>
        ) : (
          notices.items.map((n) => (
            <li key={n.id} className="min-w-0 shrink" data-admin-notice-item={n.id}>
              <Link href={n.href} prefetch={false} className={`flex min-w-0 items-center gap-1 text-[13px] hover:underline ${fg}`}>
                {n.state !== "published" ? (
                  <span className={`shrink-0 text-[12px] ${muted}`}>[{stateLabel(n.state)}]</span>
                ) : null}
                <span className="min-w-0 max-w-[220px] truncate">{n.title || "—"}</span>
                <span className={`shrink-0 text-[12px] tabular-nums ${muted}`}>
                  {n.at ? formatAdminManilaDateTime(n.at).slice(5, 10) : ""}
                </span>
              </Link>
            </li>
          ))
        )}
      </ul>
      <Link href={notices.href} prefetch={false} className={`shrink-0 text-[12px] underline ${muted}`}>
        {t("admin_dash_v4_view_all")}
      </Link>
    </section>
  );
}

function SidePanelView({
  side,
  onSide,
  pending,
  recent,
  ko,
  t,
  failedLabel,
}: {
  side: SidePanel;
  onSide: (s: SidePanel) => void;
  pending: AdminDashboardPendingPayload | null;
  recent: AdminDashboardRecentPayload | null;
  ko: boolean;
  t: ReturnType<typeof useI18n>["t"];
  failedLabel: string;
}) {
  const sideTabs: AdminTabItem[] = [
    { id: "pending", label: t("admin_dash_v4_pending_title") },
    { id: "recent", label: t("admin_dash_v4_recent_title") },
  ];
  return (
    <section
      id="action-center"
      data-admin-dashboard-pending="1"
      data-admin-dashboard-side={side}
      className={`${card} flex min-h-0 flex-col overflow-hidden max-[1024px]:h-[28rem]`}
    >
      <header className="relative shrink-0">
        <AdminTabs
          tabs={sideTabs}
          ariaLabel={`${t("admin_dash_v4_pending_title")} · ${t("admin_dash_v4_recent_title")}`}
          value={side}
          syncUrl={false}
          onChange={(id) => onSide(id === "recent" ? "recent" : "pending")}
          idBase={SIDE_TABS_ID}
          className="px-3"
        />
        {side === "pending" && pending ? (
          <span
            className={`pointer-events-none absolute right-3 top-0 flex h-10 items-center text-[12px] tabular-nums ${muted}`}
            data-admin-pending-total="1"
          >
            {t("admin_dash_v4_pending_total", { n: formatAdminDashboardValue(pending.total, "count") })}
          </span>
        ) : null}
      </header>
      <div
        id={adminTabPanelId(SIDE_TABS_ID, side)}
        role="tabpanel"
        aria-labelledby={adminTabButtonId(SIDE_TABS_ID, side)}
        className="flex min-h-0 flex-1 flex-col"
      >
      {side === "pending" ? (
        <PendingList pending={pending} ko={ko} t={t} failedLabel={failedLabel} />
      ) : (
        <RecentList recent={recent} ko={ko} t={t} failedLabel={failedLabel} />
      )}
      </div>
    </section>
  );
}

export function AdminDashboardView({ initial }: { initial?: AdminDashboardInitialState }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const pathname = usePathname() ?? "/admin";
  const searchParams = useSearchParams();
  const tab = parseAdminDashboardTab(searchParams?.get("tab") ?? initial?.tab ?? null);
  const period = parseAdminDashboardPeriod(searchParams?.get("period") ?? initial?.period ?? null);
  const failedLabel = t("admin_dash_v4_load_failed");

  const [band, setBand] = useState<AdminDashboardBandTile[]>(initial?.band ?? []);
  const [tabData, setTabData] = useState<Partial<Record<AdminDashboardTabId, AdminDashboardTabData>>>(
    initial?.tabData ?? {}
  );
  const [recent, setRecent] = useState<AdminDashboardRecentPayload | null>(initial?.recent ?? null);
  const [notices, setNotices] = useState<AdminDashboardNoticesPayload | null>(initial?.notices ?? null);
  const [side, setSide] = useState<SidePanel>("pending");
  const [generatedAt, setGeneratedAt] = useState<string | null>(initial?.generatedAt ?? null);
  const [status, setStatus] = useState<"idle" | "loading" | "partial" | "failed">("idle");
  const [ptrEnabled, setPtrEnabled] = useState(false);
  /** 화면에 있는 값의 기간 — 다른 기간 응답·이전 값이 섞이지 않게 한다. */
  const periodRef = useRef<AdminDashboardPeriod>(period);
  const requestSeq = useRef(0);
  const tabDataRef = useRef(tabData);
  tabDataRef.current = tabData;

  /** 진행 중인 조회 수 — 자동 갱신은 다른 조회가 진행 중이면 건너뛴다 (겹침 방지). */
  const inFlightLoads = useRef(0);
  /** 종 지문(아래 `useAdminStorePointPendingCount`) — 조회 시작 때 「이 지문까지 반영함」으로 적는다 */
  const bellFingerprintRef = useRef<string | null>(null);
  const appliedBellFingerprintRef = useRef<string | null>(null);
  const lastPendingLoadAtRef = useRef(0);
  /** 수동 fresh 1비행 — 연타해도 overview 를 겹치지 않는다. */
  const freshInFlight = useRef(false);
  /** 진행 중인 조회 — 화면을 나갈 때만 모두 취소한다 (새 조회가 앞 조회를 취소하지 않는다: 수동 새로고침이 사라지지 않게). */
  const liveControllers = useRef(new Set<AbortController>());

  const load = useCallback(
    async (
      target: AdminDashboardTabId,
      forPeriod: AdminDashboardPeriod,
      parts: string,
      opts: { fresh?: boolean; silent?: boolean } = {}
    ): Promise<"ok" | "error" | "skipped"> => {
    if (opts.fresh) {
      if (freshInFlight.current) return "skipped";
      freshInFlight.current = true;
    }
    const ac = new AbortController();
    liveControllers.current.add(ac);
    const seq = ++requestSeq.current;
    if (parts.includes("pending")) {
      appliedBellFingerprintRef.current = bellFingerprintRef.current;
      lastPendingLoadAtRef.current = Date.now();
    }
    inFlightLoads.current += 1;
    // 자동 갱신은 「불러오는 중」 표시를 바꾸지 않는다 (깜빡임 방지) — 값만 조용히 바꾼다.
    if (!opts.silent) setStatus("loading");
    try {
      const res = await fetch(
        `/api/admin/dashboard/overview?tab=${encodeURIComponent(target)}&parts=${parts}&period=${forPeriod}${
          opts.fresh ? "&fresh=1" : ""
        }`,
        { cache: "no-store", credentials: "same-origin", signal: ac.signal }
      );
      const json = (await res.json().catch(() => null)) as AdminDashboardOverviewPayload | null;
      if (!res.ok || !json || json.ok !== true) throw new Error(`http_${res.status}`);
      if (forPeriod !== periodRef.current) return "skipped";
      if (json.band) setBand((prev) => mergeAdminDashboardBand(prev, json.band ?? []));
      if (json.recent) setRecent(json.recent);
      if (json.notices) {
        const nextNotices = json.notices;
        // 실패면 이전 목록 유지 + 오류 표시 (빈 목록으로 바꾸지 않는다)
        setNotices((prev) => (nextNotices.error && prev ? { ...prev, error: nextNotices.error } : nextNotices));
      }
      setTabData((prev) => {
        const cur = prev[target] ?? EMPTY_TAB;
        const next: AdminDashboardTabData = { ...cur };
        if (json.metrics) next.metrics = mergeAdminDashboardMetrics(cur.metrics, json.metrics);
        if (json.shortcuts) next.shortcuts = json.shortcuts;
        if (json.trend) next.trend = mergeTrend(cur.trend, json.trend);
        if (json.pending) next.pending = cur.pending ? mergeAdminDashboardPending(cur.pending, json.pending) : json.pending;
        next.denied = json.denied === true;
        if (next.denied) {
          next.trend = null;
          next.pending = null;
        }
        return { ...prev, [target]: next };
      });
      const partial = adminDashboardPayloadHasErrors(json);
      // 「갱신 시각」은 요청한 모든 부분이 성공했을 때만 바꾼다.
      if (!partial) setGeneratedAt(json.generatedAt);
      if (seq === requestSeq.current) setStatus(partial ? "partial" : "idle");
      return partial ? "error" : "ok";
    } catch (e) {
      if (ac.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return "skipped";
      if (forPeriod !== periodRef.current) return "skipped";
      // 전체 요청 실패 — 이전 값을 그대로 두고 「불러오기 실패」만 표시 (0 으로 바꾸지 않는다)
      if (seq === requestSeq.current) setStatus("failed");
      if (parts.includes("band")) {
        setBand((prev) =>
          prev.map((b) => ({ ...b, primary: markStale(b.primary), secondary: b.secondary ? markStale(b.secondary) : null }))
        );
      }
      if (parts.includes("recent")) setRecent((prev) => (prev ? { ...prev, error: "fetch_failed" } : prev));
      if (parts.includes("notices")) setNotices((prev) => (prev ? { ...prev, error: "fetch_failed" } : prev));
      setTabData((prev) => {
        const cur = prev[target];
        if (!cur) return prev;
        return {
          ...prev,
          [target]: {
            ...cur,
            metrics: parts.includes("metrics") ? cur.metrics.map(markStale) : cur.metrics,
            pending: parts.includes("pending") && cur.pending ? { ...cur.pending, error: "fetch_failed" } : cur.pending,
            trend: parts.includes("trend") && cur.trend ? { ...cur.trend, error: "fetch_failed" } : cur.trend,
          },
        };
      });
      return "error";
    } finally {
      inFlightLoads.current -= 1;
      liveControllers.current.delete(ac);
      if (opts.fresh) freshInFlight.current = false;
    }
    },
    []
  );

  /** 수동 새로고침 — 전부 · 서버 캐시를 건너뛰고 새로 읽는다 · 연타 1비행. */
  const refreshAll = useCallback(() => {
    void load(tab, periodRef.current, ALL_PARTS, { fresh: true });
  }, [load, tab]);

  const refreshAllForPtr = useCallback(async () => {
    if (freshInFlight.current) return "cancelled" as const;
    const r = await load(tab, periodRef.current, ALL_PARTS, { fresh: true });
    return r === "error" ? ("error" as const) : r === "skipped" ? ("cancelled" as const) : undefined;
  }, [load, tab]);

  // 화면을 나가면 진행 중인 조회를 취소한다.
  useEffect(() => {
    const live = liveControllers.current;
    return () => {
      for (const c of live) c.abort();
      live.clear();
    };
  }, []);

  /** 당겨서 새로고침은 대시보드 본문에서 시작한 손가락만 (열린 사이드 메뉴 위 당김 제외). */
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 1024px)");
    const sync = () => setPtrEnabled(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const { pullPx, refreshing: ptrRefreshing, willReleaseRefresh, result: ptrResult } = usePullToRefreshAtDocumentTop(
    refreshAllForPtr,
    { enabled: ptrEnabled, startRootRef: rootRef }
  );

  // 탭·기간 진입: 기간이 바뀌면 전부. 이미 받은 탭이면 soft silent.
  useEffect(() => {
    if (periodRef.current !== period) {
      periodRef.current = period;
      setBand([]);
      setTabData({});
      setRecent(null);
      setNotices(null);
      setGeneratedAt(null);
      tabDataRef.current = {};
      void load(tab, period, ALL_PARTS);
      return;
    }
    const existing = tabDataRef.current[tab];
    const hasBody = Boolean(
      existing && (existing.denied || existing.metrics.length > 0 || existing.pending != null)
    );
    if (hasBody) {
      void load(tab, period, SOFT_TAB_PARTS, { silent: true });
    } else {
      void load(tab, period, ALL_PARTS);
    }
  }, [load, tab, period]);

  // 자동 갱신(5분) — 핵심 지표만 · 탭이 숨겨지면 멈춤(다시 보이면 주기가 지났을 때만) · 다른 조회 진행 중이면 건너뜀
  const autoRefresh = useCallback(async () => {
    if (inFlightLoads.current > 0) return;
    await load(tab, periodRef.current, AUTO_REFRESH_PARTS, { silent: true });
  }, [load, tab]);
  // 입력 없이 10분이면 쉼(상태 줄 「쉼」) — 입력·창 다시 보임이 오면 바로 1번 + 5분 주기 재개
  const { idle: autoRefreshIdle } = useAdminAutoRefresh(autoRefresh, {
    intervalMs: ADMIN_DASHBOARD_REFRESH_MS,
    idlePauseMs: ADMIN_DASHBOARD_IDLE_PAUSE_MS,
  });

  /**
   * 종 숫자가 바뀌면 핵심 지표를 다시 읽는다 — 마지막으로 처리 대기를 읽은 조회 때의 지문과 다르면 「바뀜」.
   * 막는 조건(창 숨김·쉼·진행 중 조회·60초 간격)에 걸린 바뀜은 버리지 않는다: 간격 끝·창이 다시 보일 때·쉼이 풀린 조회에서 반영.
   * 종이 진입 조회 뒤에 처음 도착하면 그 지문을 기준으로만 쓴다.
   */
  const bell = useAdminStorePointPendingCount();
  const bellFingerprint = adminDashboardBellFingerprint(bell);
  bellFingerprintRef.current = bellFingerprint;
  const autoRefreshIdleRef = useRef(autoRefreshIdle);
  autoRefreshIdleRef.current = autoRefreshIdle;
  const bellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const evaluateBellChange = useCallback(() => {
    if (bellTimerRef.current) {
      clearTimeout(bellTimerRef.current);
      bellTimerRef.current = null;
    }
    const fp = bellFingerprintRef.current;
    if (fp == null) return;
    if (appliedBellFingerprintRef.current == null) {
      appliedBellFingerprintRef.current = fp;
      return;
    }
    if (fp === appliedBellFingerprintRef.current) return;
    if (autoRefreshIdleRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    const waitMs = inFlightLoads.current > 0
      ? 2_000
      : lastPendingLoadAtRef.current + ADMIN_DASHBOARD_BELL_TRIGGER_MIN_GAP_MS - Date.now();
    if (waitMs > 0) {
      bellTimerRef.current = setTimeout(evaluateBellChange, waitMs);
      return;
    }
    void autoRefresh();
  }, [autoRefresh]);
  useEffect(() => {
    evaluateBellChange();
  }, [bellFingerprint, autoRefreshIdle, evaluateBellChange]);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") evaluateBellChange();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (bellTimerRef.current) clearTimeout(bellTimerRef.current);
    };
  }, [evaluateBellChange]);

  const replaceParam = useCallback(
    (key: string, value: string | null) => {
      const sp = new URLSearchParams(searchParams?.toString() ?? "");
      if (value === null) sp.delete(key);
      else sp.set(key, value);
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const selectTab = useCallback(
    (next: AdminDashboardTabId) => replaceParam("tab", next === ADMIN_DASHBOARD_DEFAULT_TAB ? null : next),
    [replaceParam]
  );
  const selectPeriod = useCallback(
    (next: AdminDashboardPeriod) => replaceParam("period", next === ADMIN_DASHBOARD_DEFAULT_PERIOD ? null : next),
    [replaceParam]
  );

  const tabItems: AdminTabItem[] = useMemo(
    () =>
      ADMIN_DASHBOARD_TABS.map((d) => ({
        id: d.id,
        label: (
          <>
            <span className="hidden min-[1280px]:inline">{ko ? d.labelKo : d.labelEn}</span>
            <span className="min-[1280px]:hidden">{ko ? d.shortKo : d.shortEn}</span>
          </>
        ),
      })),
    [ko]
  );

  const data = tabData[tab] ?? EMPTY_TAB;
  const updated = generatedAt ? `${formatAdminManilaDateTime(generatedAt).slice(11)} PHT` : "—";

  const refreshBusy = status === "loading" || ptrRefreshing;

  return (
    <div
      ref={rootRef}
      data-admin-dashboard="v4"
      data-admin-dashboard-tab={tab}
      data-admin-dashboard-period={period}
      className="flex h-full min-h-0 flex-col max-[1024px]:h-auto"
      style={pullPx > 0 ? { transform: `translateY(${Math.min(pullPx, 56)}px)` } : undefined}
    >
      {/* 대시보드 v4 시안: 제목은 화면에 보이지 않고 읽기 도구에만 (표준 머리를 숨겨서 둔다) */}
      <div className="sr-only">
        <AdminPageHeader titleKey="admin_menu_dashboard" />
      </div>

      {(ptrRefreshing || pullPx > 6 || ptrResult === "error") && (
        <div
          className={`mb-1 flex h-8 shrink-0 items-center justify-center text-[12px] ${muted}`}
          data-admin-dashboard-ptr="1"
          aria-hidden
        >
          {ptrRefreshing
            ? t("admin_dash_v4_loading")
            : ptrResult === "error"
              ? failedLabel
              : willReleaseRefresh
                ? t("admin_dash_v4_pull_release")
                : t("admin_dash_v4_pull_hint")}
        </div>
      )}

      <div
        data-admin-dashboard-toolbar="1"
        className="mb-2 flex shrink-0 flex-wrap items-center justify-end gap-2"
      >
        <AdminActionButton
          variant="secondary"
          size="sm"
          onClick={refreshAll}
          disabled={refreshBusy}
          aria-busy={refreshBusy || undefined}
          aria-pressed={refreshBusy || undefined}
          data-admin-dashboard-refresh="1"
          data-admin-dashboard-refreshing={refreshBusy ? "1" : "0"}
          data-cta="refresh"
        >
          {refreshBusy ? <DibaySpinner size="sm" tone="current" decorative /> : null}
          {refreshBusy ? t("admin_dash_v4_loading") : adminCta("refresh", ko)}
        </AdminActionButton>
        {status === "failed" ? <span className="text-[12px] text-sam-warning">{failedLabel}</span> : null}
        {status === "partial" ? (
          <span className="text-[12px] text-sam-warning">{t("admin_dash_v4_partial_failed")}</span>
        ) : null}
      </div>

      <section
        aria-label={t("admin_dash_v4_band_aria")}
        data-admin-dashboard-band="1"
        className="grid shrink-0 auto-rows-[64px] grid-cols-2 gap-2 min-[600px]:grid-cols-4 min-[1024px]:h-[72px] min-[1024px]:auto-rows-auto min-[1024px]:grid-cols-8 min-[1280px]:h-20"
      >
        {band.map((b) => (
          <BandTileView key={b.id} tile={b} ko={ko} period={period} failedLabel={failedLabel} onSelectTab={selectTab} t={t} />
        ))}
      </section>

      <AdminTabs
        tabs={tabItems}
        ariaLabel={t("admin_dash_v4_tabs_aria")}
        defaultValue={ADMIN_DASHBOARD_DEFAULT_TAB}
        idBase={TABS_ID}
        className="mt-3 shrink-0"
      />

      <div
        id={adminTabPanelId(TABS_ID, tab)}
        role="tabpanel"
        aria-labelledby={adminTabButtonId(TABS_ID, tab)}
        data-admin-dashboard-body="1"
        className="mt-3 min-h-0 flex-1 overflow-y-auto max-[1024px]:flex-none max-[1024px]:overflow-visible"
      >
        {data.denied ? (
          <section
            data-admin-dashboard-denied={tab}
            className={`${card} flex h-full min-h-[240px] flex-col items-center justify-center px-4 text-center`}
          >
            <p className={`text-[14px] font-semibold ${fg}`}>{t("admin_dash_tab_denied_title")}</p>
            <p className={`mt-1 text-[13px] ${muted}`}>{t("admin_dash_tab_denied_desc")}</p>
          </section>
        ) : (
          <div className="grid h-full min-h-[420px] grid-cols-1 gap-4 max-[1024px]:h-auto min-[1024px]:grid-cols-[minmax(0,1fr)_316px] min-[1280px]:grid-cols-[minmax(0,1fr)_344px]">
            <div className="flex min-h-0 min-w-0 flex-col gap-3">
              <div className="grid shrink-0 grid-cols-2 gap-2 min-[600px]:grid-cols-3" data-admin-dashboard-metrics="1">
                {data.metrics.map((m) => (
                  <MetricTile key={m.id} m={m} ko={ko} t={t} period={period} failedLabel={failedLabel} />
                ))}
              </div>
              <TrendView trend={data.trend} ko={ko} t={t} failedLabel={failedLabel} />
              <NoticesStrip notices={notices} t={t} failedLabel={failedLabel} />
              {data.shortcuts.length ? (
                <nav
                  aria-label={t("admin_dash_v4_shortcuts")}
                  data-admin-dashboard-shortcuts="1"
                  className="flex h-8 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden whitespace-nowrap"
                >
                  {data.shortcuts.map((s) => (
                    <Link
                      key={s.id}
                      href={s.href}
                      prefetch={false}
                      className="sam-btn sam-btn--outline sam-btn--sm shrink-0"
                      data-admin-dashboard-shortcut={s.id}
                    >
                      {ko ? s.labelKo : s.labelEn}
                    </Link>
                  ))}
                </nav>
              ) : null}
            </div>
            <SidePanelView
              side={side}
              onSide={setSide}
              pending={data.pending}
              recent={recent}
              ko={ko}
              t={t}
              failedLabel={failedLabel}
            />
          </div>
        )}
      </div>

      {/* 줄바꿈 허용 — 좁은 폭(1024)에서 기간 선택·(PHT)가 본문 밖으로 잘리지 않게 (R10) */}
      <footer
        data-admin-dashboard-status="1"
        className={`mt-2 flex min-h-8 min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px] ${muted}`}
      >
        <span className="tabular-nums" data-admin-dashboard-updated="1">
          {t("admin_dash_v4_updated", { time: updated })}
        </span>
        <span data-admin-dashboard-auto-refresh={autoRefreshIdle ? "idle" : "on"}>
          · {t(autoRefreshIdle ? "admin_dash_v4_auto_refresh_idle" : "admin_dash_v4_auto_refresh")}
        </span>
        <span
          className="ml-auto flex flex-wrap items-center gap-1"
          role="group"
          aria-label={t("admin_dash_v4_period_label")}
        >
          <span>{t("admin_dash_v4_period_label")}:</span>
          {ADMIN_DASHBOARD_PERIODS.map((p) => (
            <AdminChipButton
              key={p}
              selected={period === p}
              data-admin-dashboard-period-option={p}
              onClick={() => selectPeriod(p)}
            >
              {ADMIN_DASHBOARD_PERIOD_LABEL[p][ko ? "ko" : "en"]}
            </AdminChipButton>
          ))}
          <span className="whitespace-nowrap">(PHT)</span>
        </span>
      </footer>
    </div>
  );
}

/** `useSearchParams` 를 쓰므로 Suspense 경계 안에서 렌더한다. */
export function AdminDashboardPage({ initial }: { initial?: AdminDashboardInitialState } = {}) {
  return (
    <Suspense fallback={<div data-admin-dashboard="v4" className="h-full" aria-busy="true" />}>
      <AdminDashboardView initial={initial} />
    </Suspense>
  );
}

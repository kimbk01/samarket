"use client";

/**
 * 마켓 대시보드 (설계 v2 §E · 마켓 재감사 v2 §4-8·§5-3 · 시안 「마켓 대시보드」)
 * ① 처리 대기(기간 무관) ② 거래글 ③ 거래(판매자 ↔ 구매자) ④ 공통 관리 — 마켓분 ⑤ 기간 통계(선택 기간, 필리핀 시간).
 * 카드 링크는 같은 조건(기간 기준 포함)의 목록으로만 건다 — 그런 목록이 없으면 링크를 걸지 않는다 (D-5).
 * 값을 확인하지 못한 지표는 「확인 불가」 (0 으로 표시하지 않음).
 * URL: period=today|7d|30d|custom (+from,to)
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useCommunityQueryState, CommunityTimeCell } from "@/components/admin/community/kit/CommunityAdminKit";
import { CommunityStatsPeriodPicker } from "@/components/admin/community/dashboard/CommunityStatsPeriodPicker";
import type { CommunityAdminLoad } from "@/components/admin/community/members/use-community-admin-data";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminUnavailableChip } from "@/components/admin/ui/AdminToneBadge";
import { AdminErrorState, AdminLoadingState, AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { buildAdminPrelaunchResetHref, DOMAIN_RESET_SCOPE_PRESETS } from "@/lib/admin/prelaunch-reset/domain-reset-entry";
import type { TradePostTab } from "@/lib/admin/trade-admin/trade-post-tabs";
import { formatTradePoints } from "@/components/admin/trade/kit/TradeAdminKit";
import { tradeAuditActionLabel, tradeAuditTargetLabel } from "@/components/admin/trade/audit/TradeAuditPage";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { getAdminActionQueueCategoryDef } from "@/lib/admin/admin-action-queue-registry";

type N = number | null;

type OverviewResponse = {
  ok?: boolean;
  error?: string;
  periodKind?: string;
  period?: { fromDate: string | null; toDate: string | null };
  pending?: {
    openReports: N;
    promotionReview: N;
    openSupport: N;
    activeRestrictions: N;
    overduePromotions: N;
  };
  current?: Record<TradePostTab, N> & { activePromotions: N };
  inPeriod?: {
    newPosts: N;
    completed: N;
    adminCompletedNoTime: N;
    reportsReceived: N;
    reportsProcessed: N;
    chatsStarted: N;
    promotionsStarted: N;
    promotionsEnded: N;
    promotionPointsUsed: N;
    promotionPointsRefunded: N;
    supportReceived: N;
    adminActions: N;
  };
  byCategory?: { id: string | null; name: string; count: number }[] | null;
  byRegion?: { lguId: string | null; name: string; count: number }[] | null;
  recentActions?: { id: string; at: string; action: string; targetType: string; targetId: string; actorId: string | null }[] | null;
  market?: {
    pending: { disputes: N; withdrawnVisible: N; openAppeals: N; disputeTitles?: string[]; withdrawnVisibleTitles?: string[] };
    posts: { appVisibleSold: N; shownSoldAll?: N; soldVisibleDays: N; ownerDeletedAlsoAdminDeleted: N; inactiveCategoryNames: string[] | null };
    deals: { completed: N; soldNoBuyer: N; newChats: N };
    reportScopes?: { openPost: N; openUser: N; openChat?: N; receivedPost: N; receivedUser: N; receivedChat?: N; processedChat?: N };
  } | null;
  errors?: string[];
};

const PERIODS = ["today", "7d", "30d", "custom"];
/** 상위노출 승인 대기 목록 = 처리 대기 레지스트리 주소 하나 (전체 광고 · 상위노출 · 마켓 · 승인 대기) */
const TRADE_PROMO_PENDING_HREF = getAdminActionQueueCategoryDef("trade_promo_pending").listHref ?? "/admin/advertising/ads?group=promotion&domain=trade&status=pending";
const GRID = "grid gap-2 sm:grid-cols-2 lg:grid-cols-4";

function n(v: N | undefined): N {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function MetricValue({ value, points }: { value: N; points?: boolean }) {
  const { language } = useI18n();
  if (value === null) return <AdminUnavailableChip ko={language !== "en"} />;
  return (
    <span className="text-[20px] font-bold leading-7 tabular-nums text-sam-fg">{points ? formatTradePoints(value) : formatAdminNumber(value)}</span>
  );
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-[16px] font-semibold text-sam-fg">{title}</h2>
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
  points,
}: {
  label: string;
  value: N;
  href?: string;
  sub?: ReactNode;
  danger?: boolean;
  points?: boolean;
}) {
  const body = (
    <div
      className={[
        "flex h-full flex-col justify-between gap-2 rounded-ui-rect border bg-sam-surface p-3",
        danger && (value ?? 0) > 0 ? "border-sam-danger" : "border-sam-border",
        href ? "hover:border-sam-primary" : "",
      ].join(" ")}
    >
      <span className={["text-[13px] font-medium", danger && (value ?? 0) > 0 ? "text-sam-danger" : "text-sam-muted"].join(" ")}>
        {label}
      </span>
      <MetricValue value={value} points={points} />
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

/** 거래글+회원(신고함) + 거래 채팅(채팅 신고 큐) — 하나라도 모르면 「확인 불가」(null) (F2) */
function sumN(a: N | undefined, b: N | undefined): N {
  return a == null || b == null ? null : a + b;
}

/**
 * 거래 신고 카드 안내 줄 — 거래 신고 화면 3탭(거래글·회원·거래 채팅)마다 그 탭 목록 링크 (추가 감사 F2).
 * 거래 채팅 목록(채팅 신고 큐)에는 기간 거름이 없어, 기간 카드에서는 「기간 거름 없음」을 함께 적는다.
 */
function ReportScopeLinks({
  post,
  user,
  chat,
  query,
  chatQuery,
  chatNoPeriod,
}: {
  post: N;
  user: N;
  chat: N;
  query: string;
  chatQuery: string;
  chatNoPeriod?: boolean;
}) {
  const { t } = useI18n();
  const parts: { key: string; label: string; href: string }[] = [
    { key: "post", label: t("admin_trade_v2_e_dash_scope_post", { n: formatAdminNumber(post ?? 0) }), href: `/admin/trade/reports?${query}&scope=post` },
    { key: "user", label: t("admin_trade_v2_e_dash_scope_user", { n: formatAdminNumber(user ?? 0) }), href: `/admin/trade/reports?${query}&scope=user` },
    {
      key: "chat",
      label: t(chatNoPeriod ? "admin_trade_v2_e_dash_scope_chat_no_period" : "admin_trade_v2_e_dash_scope_chat", {
        n: chat == null ? "—" : formatAdminNumber(chat),
      }),
      href: `/admin/trade/reports?scope=chat&${chatQuery}`,
    },
  ];
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
      {parts.map((p, i) => (
        <span key={p.key} className="inline-flex items-center gap-2">
          {i > 0 ? <span aria-hidden>·</span> : null}
          <Link href={p.href} prefetch={false} className="underline hover:text-sam-primary">
            {p.label}
          </Link>
        </span>
      ))}
    </span>
  );
}

/** 두 숫자 카드 (판매자 숨김 · 삭제 — D-6) — 숫자마다 자기 목록으로 */
function MetricPairCard({
  label,
  values,
  sub,
}: {
  label: string;
  values: { value: N; href: string }[];
  sub?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
      <span className="text-[13px] font-medium text-sam-muted">{label}</span>
      <span className="flex items-center gap-2">
        {values.map((v, i) => (
          <span key={v.href} className="flex items-center gap-2">
            {i > 0 ? <span className="text-sam-muted">·</span> : null}
            <Link href={v.href} prefetch={false} className="rounded-ui-rect hover:underline">
              <MetricValue value={v.value} />
            </Link>
          </span>
        ))}
      </span>
      {sub ? <span className="text-[12px] text-sam-muted">{sub}</span> : null}
    </div>
  );
}

function PairText({ a, b, points }: { a: N; b: N; points?: boolean }) {
  const { language } = useI18n();
  const one = (v: N) => (v === null ? <AdminUnavailableChip ko={language !== "en"} /> : <span>{points ? formatTradePoints(v) : formatAdminNumber(v)}</span>);
  return (
    <span className="inline-flex items-center gap-1 tabular-nums font-semibold text-sam-fg">
      {one(a)}
      <span className="text-sam-muted">·</span>
      {one(b)}
    </span>
  );
}

function EmptyBox({ text }: { text: string }) {
  return (
    <p className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-4 text-center text-[13px] text-sam-muted">{text}</p>
  );
}

type OverviewFetchResult =
  | { kind: "ok"; data: OverviewResponse }
  | { kind: "error"; code: string; httpStatus: number }
  | { kind: "aborted" };

/**
 * 대시보드 요청 1번 — 취소되면(기간을 다시 바꿈) `aborted` 로 끝나고 화면 상태를 바꾸지 않는다 (최종 감사 §6).
 * 서버(`/api/admin/trade/overview`)는 같은 취소 신호로 사전 조회 뒤 나머지 조회를 시작하지 않는다.
 */
export async function fetchTradeOverviewOnce(
  url: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<OverviewFetchResult> {
  try {
    const res = await fetchImpl(url, { credentials: "include", cache: "no-store", signal });
    const json = (await res.json().catch(() => ({}))) as OverviewResponse;
    if (signal.aborted) return { kind: "aborted" };
    if (!res.ok || json.ok === false) return { kind: "error", code: json.error || `http_${res.status}`, httpStatus: res.status };
    return { kind: "ok", data: json };
  } catch {
    if (signal.aborted) return { kind: "aborted" };
    return { kind: "error", code: "network_error", httpStatus: 0 };
  }
}

/** 기간이 바뀌면 이전 요청을 취소한다 — 마지막 기간의 응답만 화면에 그린다 */
function useTradeOverview(url: string | null) {
  const [state, setState] = useState<CommunityAdminLoad<OverviewResponse>>({ status: "loading", data: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    const ctrl = new AbortController();
    setState((s) => ({ status: "loading", data: s.data }));
    void fetchTradeOverviewOnce(url, ctrl.signal).then((r) => {
      if (r.kind === "aborted" || ctrl.signal.aborted) return;
      // 실패해도 직전 정상 값은 지우지 않는다 (공용 조회 훅과 같은 규칙)
      if (r.kind === "error") setState((s) => ({ status: "error", data: s.data, code: r.code, httpStatus: r.httpStatus }));
      else setState({ status: "ok", data: r.data });
    });
    return () => ctrl.abort();
  }, [url, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { state, reload };
}

export function TradeDashboardPage() {
  const { t } = useI18n();
  const q = useCommunityQueryState();
  const rawPeriod = q.get("period");
  const period = PERIODS.includes(rawPeriod) ? rawPeriod : "7d";
  const from = period === "custom" ? q.get("from") : "";
  const to = period === "custom" ? q.get("to") : "";
  const customIncomplete = period === "custom" && (!from || !to);

  const periodQs = new URLSearchParams({ period });
  if (period === "custom") {
    periodQs.set("from", from);
    periodQs.set("to", to);
  }
  const periodSuffix = periodQs.toString();

  const { state, reload } = useTradeOverview(
    customIncomplete ? null : `/api/admin/trade/overview?${periodSuffix}`
  );
  const data = state.data;
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  useEffect(() => {
    if (state.status === "ok") setLoadedAt(new Date().toISOString());
  }, [state]);

  const pending = data?.pending;
  const current = data?.current;
  const inPeriod = data?.inPeriod;
  const errors = data?.errors ?? [];
  const range = data?.period;
  const rangeText =
    range?.fromDate && range?.toDate ? (range.fromDate === range.toDate ? range.fromDate : `${range.fromDate} ~ ${range.toDate}`) : "";

  const postsHref = (tab: TradePostTab | "withdrawn") => `/admin/posts-management?tab=${tab}`;
  const adminCompletedNoTime = n(inPeriod?.adminCompletedNoTime);
  const market = data?.market ?? null;
  const soldAll = n(market?.posts.shownSoldAll);
  const appVisibleSold = n(market?.posts.appVisibleSold);
  const soldDays = n(market?.posts.soldVisibleDays);
  const soldOutside = soldAll !== null && appVisibleSold !== null && soldDays !== null ? Math.max(0, soldAll - appVisibleSold) : null;
  const overlap = n(market?.posts.ownerDeletedAlsoAdminDeleted);
  const inactiveNames = market?.posts.inactiveCategoryNames ?? null;
  const allPosts = n(current?.all);

  return (
    <div data-trade-dashboard="1" className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="sam-text-page-title font-semibold text-sam-fg">{t("admin_trade_dash_title")}</h1>
          <p className="mt-1 sam-text-body text-sam-muted">{t("admin_trade_dash_subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-sam-muted">
          <span>{t("admin_trade_dash_last_updated", { time: loadedAt ? `${formatAdminManilaDateTime(loadedAt).slice(11)} PHT` : "—" })}</span>
          <AdminActionButton variant="secondary" disabled={state.status === "loading" || customIncomplete} onClick={reload}>
            {state.status === "loading" ? t("admin_trade_dash_refreshing") : t("admin_trade_dash_refresh")}
          </AdminActionButton>
        </div>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <CommunityStatsPeriodPicker
          key={`${period}-${from}-${to}`}
          period={period}
          from={from}
          to={to}
          onChange={(v) => q.set({ period: v.period === "7d" ? null : v.period, from: v.from || null, to: v.to || null })}
        />
      </div>

      {customIncomplete ? (
        <EmptyBox text={t("admin_trade_dash_custom_incomplete")} />
      ) : state.status === "error" ? (
        <AdminErrorState ko code={state.code} httpStatus={state.httpStatus} onRetry={reload} />
      ) : !data ? (
        <AdminLoadingState ko />
      ) : (
        <>
          {errors.length > 0 ? (
            <div role="status" className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg">
              {t("admin_trade_dashboard_partial_metrics_failed")}
              <AdminTechDetails ko>
                {errors.map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </AdminTechDetails>
            </div>
          ) : null}

          <Section title={t("admin_trade_dash_pending")} hint={t("admin_trade_dash_pending_hint")}>
            <div className={GRID}>
              <MetricCard
                label={t("admin_trade_v2_a_dash_disputes")}
                value={n(market?.pending.disputes)}
                href="/admin/trade-flow?tab=dispute"
                sub={market?.pending.disputeTitles?.length ? market.pending.disputeTitles.join(" · ") : undefined}
                danger
              />
              <MetricCard
                label={t("admin_trade_v2_a_dash_withdrawn_visible")}
                value={n(market?.pending.withdrawnVisible)}
                href="/admin/posts-management?tab=withdrawn&shown=1"
                sub={market?.pending.withdrawnVisibleTitles?.length ? market.pending.withdrawnVisibleTitles.join(" · ") : undefined}
                danger
              />
              {/* 추가 감사 F2: 숫자 = 거래 신고 화면 3탭 합계 · 탭마다 자기 목록 링크 (카드 전체 링크는 한 탭만 열어 숫자와 달랐다) */}
              <MetricCard
                label={t("admin_trade_v2_a_dash_open_reports")}
                value={market?.reportScopes ? sumN(pending?.openReports, market.reportScopes.openChat) : n(pending?.openReports)}
                href={market?.reportScopes ? undefined : "/admin/trade/reports?tab=open"}
                sub={
                  market?.reportScopes ? (
                    <ReportScopeLinks
                      post={n(market.reportScopes.openPost)}
                      user={n(market.reportScopes.openUser)}
                      chat={n(market.reportScopes.openChat)}
                      query="tab=open"
                      chatQuery="status=open"
                    />
                  ) : (
                    t("admin_trade_v2_a_dash_open_reports_hint")
                  )
                }
                danger
              />
              <MetricCard label={t("admin_trade_dash_open_support")} value={n(pending?.openSupport)} href="/admin/trade/support" danger />
              <MetricCard
                label={t("admin_trade_v2_a_dash_open_appeals")}
                value={n(market?.pending.openAppeals)}
                href="/admin/trade/support?type=appeal"
              />
              {/* D-3(1차 감사): 숫자 = 거래 제한만 — 목록도 같은 종류 거름 */}
              <MetricCard
                label={t("admin_trade_dash_active_restrictions")}
                value={n(pending?.activeRestrictions)}
                href="/admin/trade/restrictions?kind=trade_restriction"
              />
            </div>
          </Section>

          <Section
            title={
              allPosts === null
                ? t("admin_trade_v2_a_dash_posts_section", { n: "—" })
                : t("admin_trade_v2_a_dash_posts_section", { n: formatAdminNumber(allPosts) })
            }
          >
            <div className={GRID}>
              <MetricCard label={t("admin_trade_v2_a_dash_app_selling")} value={n(current?.selling)} href={postsHref("selling")} />
              {/* D-2·D-3: 앱 목록과 같은 판매완료 노출 기간 — 같은 기간 거름이 있는 목록이 없어 링크 없음 (D-5) */}
              <MetricCard
                label={t("admin_trade_v2_a_dash_app_sold")}
                value={appVisibleSold}
                sub={
                  soldOutside !== null && soldDays !== null && soldOutside > 0
                    ? t("admin_trade_v2_a_dash_app_sold_hint", { days: soldDays, n: formatAdminNumber(soldOutside) })
                    : undefined
                }
              />
              <MetricCard label={t("admin_trade_post_tab_admin_hidden")} value={n(current?.admin_hidden)} href={postsHref("admin_hidden")} />
              <MetricCard label={t("admin_trade_post_tab_admin_deleted")} value={n(current?.admin_deleted)} href={postsHref("admin_deleted")} />
              <MetricPairCard
                label={t("admin_trade_v2_a_dash_owner_hidden_deleted")}
                values={[
                  { value: n(current?.owner_hidden), href: postsHref("owner_hidden") },
                  { value: n(current?.owner_deleted), href: postsHref("owner_deleted") },
                ]}
                sub={overlap !== null && overlap > 0 ? t("admin_trade_v2_a_dash_owner_overlap_hint", { n: formatAdminNumber(overlap) }) : undefined}
              />
              <MetricCard
                label={t("admin_trade_v2_a_dash_inactive_topic")}
                value={n(current?.unclassified)}
                href={postsHref("unclassified")}
                sub={inactiveNames && inactiveNames.length > 0 ? inactiveNames.join(" · ") : undefined}
              />
            </div>
          </Section>

          <Section title={t("admin_trade_v2_a_dash_deals_section")}>
            <div className={GRID}>
              <MetricCard
                label={t("admin_trade_v2_a_dash_deal_completed")}
                value={n(market?.deals.completed)}
                href="/admin/trade-flow?tab=completed"
              />
              <MetricCard
                label={t("admin_trade_v2_a_dash_deal_dispute")}
                value={n(market?.pending.disputes)}
                href="/admin/trade-flow?tab=dispute"
              />
              <MetricCard
                label={t("admin_trade_v2_a_dash_sold_no_buyer")}
                value={n(market?.deals.soldNoBuyer)}
                href="/admin/posts-management?tab=sold&buyer=none"
              />
              <MetricCard
                label={t("admin_trade_v2_a_dash_deal_new_chats")}
                value={n(market?.deals.newChats)}
                href={
                  range?.fromDate && range?.toDate
                    ? `/admin/trade-flow?tab=all&dateField=created&period=custom&from=${range.fromDate}&to=${range.toDate}`
                    : undefined
                }
                sub={rangeText ? t("admin_trade_dash_range_pht", { range: rangeText }) : undefined}
              />
            </div>
          </Section>

          <Section title={t("admin_trade_v2_a_common_title")}>
            <div className="overflow-x-auto rounded-ui-rect border border-sam-border bg-sam-surface">
              <table className="w-full min-w-[560px] border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-sam-border bg-sam-app text-left text-sam-muted">
                    <th className="px-3 py-2 font-medium">{t("admin_trade_v2_a_common_th_item")}</th>
                    <th className="px-3 py-2 font-medium">{t("admin_trade_v2_a_common_th_count")}</th>
                    <th className="px-3 py-2 font-medium">{t("admin_trade_v2_a_common_th_open")}</th>
                  </tr>
                </thead>
                <tbody>
                  <CommonRow label={t("admin_trade_v2_a_common_promo")} count={<PairText a={n(current?.activePromotions)} b={n(pending?.promotionReview)} />}>
                    <CommonLink href="/admin/advertising/ads?group=promotion&domain=trade">{t("admin_trade_v2_a_common_open")}</CommonLink>
                    {/* 승인 대기 숫자 = 처리 대기 trade_promo_pending 과 같은 거름 목록 (감사 3단계 DB6) */}
                    <CommonLink href={TRADE_PROMO_PENDING_HREF}>{t("admin_trade_v2_a_common_open_review")}</CommonLink>
                    <span className="text-[12px] text-sam-muted">{t("admin_trade_v2_a_common_from_ads")}</span>
                  </CommonRow>
                  <CommonRow
                    label={t("admin_trade_v2_a_common_promo_points")}
                    count={<PairText a={n(inPeriod?.promotionPointsUsed)} b={n(inPeriod?.promotionPointsRefunded)} points />}
                  >
                    {/* 사용 = 상위노출 주문 원장(차감·보류·해제) · 환급 = 환급 행만 — 같은 기간 */}
                    <CommonLink href={`/admin/trade/points?type=promotion_order&${periodSuffix}`}>{t("admin_trade_v2_a_common_used")}</CommonLink>
                    <CommonLink href={`/admin/trade/points?type=promotion_order&entryType=refund&${periodSuffix}`}>
                      {t("admin_trade_v2_a_common_refunded")}
                    </CommonLink>
                    <span className="text-[12px] text-sam-muted">{t("admin_trade_v2_a_common_from_points")}</span>
                  </CommonRow>
                  <CommonRow label={t("admin_trade_v2_a_common_charges")} count={<span className="text-sam-muted">{t("admin_trade_v2_a_common_charges_shared")}</span>}>
                    <CommonLink href="/admin/advertising/charges?charge=point">{t("admin_trade_v2_a_common_open")}</CommonLink>
                    <span className="text-[12px] text-sam-muted">{t("admin_trade_v2_a_common_from_charges")}</span>
                  </CommonRow>
                  <CommonRow label={t("admin_trade_v2_a_common_inbox")} count={<span className="text-sam-muted">—</span>}>
                    <CommonLink href="/admin/reports">{t("admin_trade_v2_a_common_reports")}</CommonLink>
                    <CommonLink href="/admin/support">{t("admin_trade_v2_a_common_support")}</CommonLink>
                  </CommonRow>
                  <tr>
                    <td className="px-3 py-2 text-sam-fg">{t("admin_trade_v2_a_common_payment")}</td>
                    <td className="px-3 py-2 text-[12px] text-sam-muted" colSpan={2}>
                      {t("admin_trade_v2_a_common_payment_note")}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={t("admin_trade_dash_period_stats")} hint={rangeText ? t("admin_trade_dash_range_pht", { range: rangeText }) : undefined}>
            <div className={GRID}>
              <MetricCard
                label={t("admin_trade_dash_new_posts")}
                value={n(inPeriod?.newPosts)}
                href={`/admin/posts-management?tab=all&${periodSuffix}`}
              />
              {/* 판매자 완료 처리 시각 기준 — 같은 기준으로 거르는 목록이 없어 링크 없음 (D-5) */}
              <MetricCard
                label={t("admin_trade_listing_completed")}
                value={n(inPeriod?.completed)}
                sub={
                  adminCompletedNoTime === null
                    ? t("admin_trade_dash_admin_completed_unknown")
                    : adminCompletedNoTime > 0
                      ? t("admin_trade_dash_admin_completed_n", { n: formatAdminNumber(adminCompletedNoTime) })
                      : undefined
                }
              />
              <MetricCard
                label={t("admin_trade_dash_reports_received")}
                value={market?.reportScopes ? sumN(inPeriod?.reportsReceived, market.reportScopes.receivedChat) : n(inPeriod?.reportsReceived)}
                href={market?.reportScopes ? undefined : `/admin/trade/reports?tab=all&${periodSuffix}`}
                sub={
                  market?.reportScopes ? (
                    <ReportScopeLinks
                      post={n(market.reportScopes.receivedPost)}
                      user={n(market.reportScopes.receivedUser)}
                      chat={n(market.reportScopes.receivedChat)}
                      query={`tab=all&${periodSuffix}`}
                      chatQuery="status=all"
                      chatNoPeriod
                    />
                  ) : undefined
                }
              />
              {/* 처리 시각 기준 — 거래 신고 목록 기간은 접수일이라 링크 없음 (D-5). 거래 채팅 신고 포함 (F2) */}
              <MetricCard
                label={t("admin_trade_dash_reports_processed")}
                value={market?.reportScopes ? sumN(inPeriod?.reportsProcessed, market.reportScopes.processedChat) : n(inPeriod?.reportsProcessed)}
              />
              {/* 접수일 기준 — 거래 문의 목록에 기간 거름이 없어 링크 없음 (D-5) */}
              <MetricCard label={t("admin_trade_dash_support_received")} value={n(inPeriod?.supportReceived)} />
              <MetricCard
                label={t("admin_trade_dash_admin_actions")}
                value={n(inPeriod?.adminActions)}
                href={`/admin/trade/audit?${periodSuffix}`}
              />
            </div>
          </Section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t("admin_trade_dash_by_category")}>
              <TopList
                rows={data.byCategory ?? null}
                render={(r) => ({ key: r.id ?? "none", name: r.name, count: r.count })}
              />
            </Section>
            <Section title={t("admin_trade_dash_by_region")} hint={<Link href="/admin/trade/regions" className="underline">{t("admin_trade_dash_all_regions")}</Link>}>
              <TopList
                rows={data.byRegion ?? null}
                render={(r) => ({
                  key: r.lguId ?? "none",
                  name: r.name,
                  count: r.count,
                  href: r.lguId ? `/admin/posts-management?lguId=${encodeURIComponent(r.lguId)}` : undefined,
                })}
              />
            </Section>
          </div>

          <Section
            title={t("admin_trade_dash_recent_actions")}
            hint={
              <span className="flex gap-3">
                <Link href="/admin/trade/audit" className="underline">{t("admin_trade_dash_all_audit")}</Link>
                <Link href={buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.trade)} className="underline">
                  {t("admin_trade_dashboard_cleanup_test_data")}
                </Link>
              </span>
            }
          >
            {data.recentActions === null || data.recentActions === undefined ? (
              <EmptyBox text={t("admin_trade_dash_recent_unavailable")} />
            ) : data.recentActions.length === 0 ? (
              <EmptyBox text={t("admin_trade_dash_recent_empty")} />
            ) : (
              <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border bg-sam-surface">
                {data.recentActions.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/admin/trade/audit?targetType=${encodeURIComponent(r.targetType)}&targetId=${encodeURIComponent(r.targetId)}`}
                      prefetch={false}
                      className="flex items-start justify-between gap-3 px-3 py-2 text-[13px] hover:bg-sam-app"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-sam-fg">{tradeAuditActionLabel(t, r.action)}</span>
                        <span className="block text-[12px] text-sam-muted">{tradeAuditTargetLabel(t, r.targetType)}</span>
                      </span>
                      <span className="shrink-0 text-[12px] text-sam-muted">
                        <CommunityTimeCell iso={r.at} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

function TopList<T>({
  rows,
  render,
}: {
  rows: T[] | null;
  render: (r: T) => { key: string; name: string; count: number; href?: string };
}) {
  const { t } = useI18n();
  if (rows === null) return <EmptyBox text={t("admin_trade_dash_unavailable")} />;
  if (rows.length === 0) return <EmptyBox text={t("admin_trade_dash_no_items")} />;
  return (
    <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border bg-sam-surface">
      {rows.map((raw) => {
        const r = render(raw);
        const line = (
          <span className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
            <span className="min-w-0 truncate text-sam-fg">{r.name}</span>
            <span className="shrink-0 font-semibold text-sam-fg">{formatAdminNumber(r.count)}</span>
          </span>
        );
        return (
          <li key={r.key}>
            {r.href ? (
              <Link href={r.href} prefetch={false} className="block hover:bg-sam-app">
                {line}
              </Link>
            ) : (
              line
            )}
          </li>
        );
      })}
    </ul>
  );
}

function CommonRow({ label, count, children }: { label: string; count: ReactNode; children: ReactNode }) {
  return (
    <tr className="border-b border-sam-border-soft">
      <td className="px-3 py-2 text-sam-fg">{label}</td>
      <td className="px-3 py-2 whitespace-nowrap">{count}</td>
      <td className="px-3 py-2">
        <span className="flex flex-wrap items-center gap-2">{children}</span>
      </td>
    </tr>
  );
}

function CommonLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <AdminActionLink href={href} variant="secondary" size="sm">
      {children}
    </AdminActionLink>
  );
}

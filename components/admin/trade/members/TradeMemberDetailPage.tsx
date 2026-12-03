"use client";

/**
 * 판매자·구매자 상세 `/admin/trade/members/[userId]` (설계 v2 §C-6 · 재감사 v2 U-1~U-5 · G-6).
 * ① 머리말(이름·계정 상태·조치 버튼) ② 요약 카드: 판매글(앱 노출·관리자 숨김) · 판매 완료 · 구매 완료 · 구매 문의 채팅 ·
 *    받은 후기 · 받은 신고 · 한 신고 ③ 탭: 판매글 · 구매 완료 · 구매 문의 · 받은 신고 · 한 신고 · 후기 · 거래 제한 · 상위노출 ·
 *    포인트 · 문의 · 계정 조치.
 * 모든 조회·조치는 거래 Admin 경로(/api/admin/trade/...)와 고객지원 목록 API 만 쓴다. 연락처는 표시하지 않는다.
 * 최종 감사: 요약은 한 번만(summary=only) · 거래 탭·쪽 이동은 요약 없이(summary=0) · 상위노출·포인트·계정 조치·문의는 탭을 열 때만 ·
 * 머리말·카드에 필요한 거래 제한·신고는 건수 계산 없이(counts=0). 거래 상태·후기 라벨 = trade-deal-flow-labels.ts(D6·U3).
 * 받은·한 신고에 거래 채팅 신고(채팅 신고 큐 domain=trade · target=회원 · 전체 상태) 건수·링크(D9).
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  COMMUNITY_TD,
  CommunityActionSheet,
  CommunityPagination,
  CommunityStatusBadge,
  CommunityTable,
  CommunityTabs,
  CommunityTimeCell,
  CommunityTimeline,
  useCommunityQueryState,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge, AdminUnavailableChip } from "@/components/admin/ui/AdminToneBadge";
import { useCommunityAdminJson, type CommunityAdminLoad } from "@/components/admin/community/members/use-community-admin-data";
import {
  communityActionFetch,
  type CommunityBanner,
} from "@/components/admin/community/reports/community-report-admin-shared";
import {
  TradeStageBadge,
  TradeMemberCell,
  TradeVisibilityBadges,
  formatTradePoints,
  formatTradePostPrice,
  tradeDetailHref,
  tradeErrorText,
} from "@/components/admin/trade/kit/TradeAdminKit";
import {
  tradeRestrictionScopeLabel,
  TradeAddRestrictionSheet,
  TradeRevokeRestrictionSheet,
  TradeSanctionStateBadge,
  tradeSanctionKindLabel,
  tradeSanctionPeriodText,
  type TradeRestrictionRow,
} from "@/components/admin/trade/restrictions/TradeRestrictionsPage";
import {
  TradeReportStatusBadge,
  tradeReportReasonLabel,
  tradeReportTargetLabel,
} from "@/components/admin/trade/reports/TradeReportsPage";
import { TradePointAdjustSheet } from "@/components/admin/trade/points/TradePointsPage";
import { tradeAccountStatusKey } from "@/components/admin/trade/members/TradeMembersPage";
import { adminSupportStatusTone } from "@/components/admin/support/admin-support-status";
import { supportCategoryLabel } from "@/lib/support/support-display-labels";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { SELLER_STAGE_LABEL_KEYS } from "@/lib/admin/trade-admin/trade-post-tabs";
import { tradeDealFlowStatusLabelKey, tradeReviewTypeLabelKey } from "@/lib/admin/trade-admin/trade-deal-flow-labels";
import {
  tradeMemberChatReportCountUrl,
  tradeMemberChatReportsHref,
  tradeMemberSummaryUrl,
  tradeMemberTradeTabUrl,
} from "@/lib/admin/trade-flow/trade-member-links";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { readAdminReturnToFromSearch } from "@/lib/admin/admin-operation-return-context";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { toastCommunityBanner } from "@/components/admin/trade/trade-result-toast";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

type Rec = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const LIST_PAGE_SIZE = 20;
const SIDE_LIMIT = 50;
const REASON_MIN = 2;

/** 재감사 v2 U-2 — 시안 「판매자·구매자 상세」 탭 순서 */
const TABS: { value: string; labelKey: MessageKey }[] = [
  { value: "listings", labelKey: "admin_trade_member_tab_listings" },
  { value: "bought", labelKey: "admin_trade_v2_d_tab_bought" },
  { value: "buyer", labelKey: "admin_trade_v2_d_tab_buyer" },
  { value: "reports", labelKey: "admin_trade_v2_d_tab_reports_received" },
  { value: "made_reports", labelKey: "admin_trade_v2_d_tab_reports_made" },
  { value: "reviews", labelKey: "admin_trade_v2_d_tab_reviews" },
  { value: "restrictions", labelKey: "admin_trade_members_th_restriction" },
  { value: "promotions", labelKey: "admin_trade_v2_d_tab_promotions" },
  { value: "points", labelKey: "admin_trade_v2_d_tab_points" },
  { value: "support", labelKey: "admin_trade_v2_d_tab_support" },
  { value: "account", labelKey: "admin_trade_member_tab_account" },
];

/** 거래 회원 탭 API(`/api/admin/trade/members/[id]/trade`) 구역 — 그 밖 탭은 요약만 쓰려고 listings 를 읽는다 */
type TradeApiSection = "listings" | "buyer" | "bought" | "reviews";
const TRADE_API_SECTIONS: readonly string[] = ["listings", "buyer", "bought", "reviews"];

type Metric = { ok: true; value: number } | { ok: false; error?: string };
type TradeTabResponse = {
  ok?: boolean;
  error?: string;
  section?: string;
  summary?: Partial<
    Record<
      | "listings"
      | "visibleListings"
      | "adminHiddenListings"
      | "bought"
      | "reviewsReceived"
      | "reviewsWritten"
      | "selling"
      | "reserved"
      | "completed"
      | "buyerChats"
      | "tradeChats",
      Metric
    >
  >;
  page?: number;
  pageSize?: number;
  total?: Metric;
  listings?: Array<{
    id: string;
    title: string;
    status: string;
    listingState: string;
    price: number | null;
    currency?: string | null;
    moderationState?: string;
    ownerState?: string;
    isFreeShare?: boolean;
    meta?: Record<string, unknown> | null;
    tradeType?: string | null;
    createdAt: string;
    updatedAt: string | null;
  }>;
  buyer?: Array<{ id: string; postId: string; postTitle: string; tradeFlowStatus: string; roomId: string | null; sellerId: string }>;
  bought?: Array<{
    id: string;
    postId: string;
    title: string;
    sellerId: string;
    sellerLabel: string | null;
    soldAt: string | null;
    tradeFlowStatus?: string;
    reviewId: string | null;
  }>;
  reviews?: Array<{
    id: string;
    direction: "received" | "written";
    postId: string;
    postTitle: string;
    counterpartId: string;
    counterpartLabel: string | null;
    publicReviewType: string;
    hiddenByAdmin: boolean;
    disputed: boolean;
    createdAt: string;
  }>;
};
type RowsResponse = { ok?: boolean; error?: string; total?: number; rows?: Rec[] };
type ModerationResponse = { ok?: boolean; error?: string; events?: Rec[] };
type SupportCaseRow = {
  id: string;
  public_case_no?: string | null;
  subject?: string | null;
  category?: string | null;
  status: string;
  created_at: string;
  last_message_at?: string | null;
};
type SupportResponse = { ok?: boolean; error?: string; total?: number; cases?: SupportCaseRow[] };
type QueueCountResponse = { ok?: boolean; error?: string; total?: number };


const MOD_ACTION_LABEL: Record<string, MessageKey> = {
  warn: "admin_trade_member_act_warn",
  suspend: "admin_trade_member_act_suspend",
  ban: "admin_trade_member_act_ban",
  restore: "admin_trade_member_act_restore",
};

const POINT_RELATED: Record<string, MessageKey> = {
  promotion_order: "admin_trade_member_pt_promo",
  trade_post_ad: "admin_trade_member_pt_legacy_ad",
  admin_manual: "admin_trade_confirm_source_admin",
};
const POINT_ENTRY: Record<string, MessageKey> = {
  spend: "admin_trade_points_entry_spend",
  refund: "admin_trade_points_entry_refund",
  hold: "admin_trade_points_entry_hold",
  capture: "admin_trade_member_pt_capture",
  release: "admin_trade_points_entry_hold_release",
  admin_credit: "admin_trade_points_op_credit",
  admin_debit: "admin_trade_points_op_debit",
  admin_adjust: "admin_trade_member_pt_adjust",
  charge: "admin_trade_member_pt_charge",
  reward: "admin_trade_points_op_credit",
  reverse: "admin_trade_points_op_debit",
  expire: "admin_trade_member_pt_expire",
};
function pointTypeLabel(t: Translate, relatedType: string, entryType: string): string {
  const r = t(POINT_RELATED[relatedType] ?? "admin_trade_audit_target_other");
  const e = POINT_ENTRY[entryType];
  return e ? `${r} ${t(e)}` : r;
}

/** U-5: 「사용 불가」·상태 안내는 지금 관리자 언어를 따른다 (고정 한국어 금지) */
function useKo(): boolean {
  const { language } = useI18n();
  return language !== "en";
}

function MetricText({ m }: { m: Metric | undefined }) {
  const ko = useKo();
  if (!m || !m.ok) return <AdminUnavailableChip ko={ko} />;
  return <>{formatAdminNumber(m.value)}</>;
}

function rowsOf(st: CommunityAdminLoad<RowsResponse>): Rec[] | null {
  return st.status === "ok" ? st.data.rows ?? [] : null;
}

/** 요약 카드 하나 (시안 「판매자·구매자 상세」 카드) */
function SummaryCard({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-trade-member-card="1">
      <div className="text-[12px] text-sam-muted">{label}</div>
      <div className="mt-1 text-[20px] font-semibold tabular-nums text-sam-fg">{value}</div>
      {hint ? <div className="mt-0.5 text-[12px] text-sam-muted">{hint}</div> : null}
    </div>
  );
}

type Sheet =
  | { kind: "add" }
  | { kind: "revoke"; row: Rec }
  | { kind: "account"; action: "warn" | "suspend" | "ban" | "restore" }
  | { kind: "points" }
  | null;

export function TradeMemberDetailPage({ userId }: { userId: string }) {
  const { t } = useI18n();
  const ko = useKo();
  const qs = useCommunityQueryState();
  const sp = useSearchParams();
  const backHref = readAdminReturnToFromSearch(sp) ?? "/admin/trade/members";
  const tab = TABS.some((x) => x.value === qs.get("tab")) ? (qs.get("tab") as string) : "listings";
  const listPage = Math.max(1, Number(qs.get("lp") || 1) || 1);
  const uid = encodeURIComponent(userId);
  const [sheet, setSheet] = useState<Sheet>(null);
  const toast = useAdminToast();

  const tradeTab = TRADE_API_SECTIONS.includes(tab);
  // 요약 카드 = 한 번만 읽는다 (탭·쪽 이동마다 12개 건수를 다시 세지 않는다)
  const summaryLoad = useCommunityAdminJson<TradeTabResponse>(tradeMemberSummaryUrl(userId));
  const trade = useCommunityAdminJson<TradeTabResponse>(
    tradeTab ? tradeMemberTradeTabUrl(userId, tab, listPage, LIST_PAGE_SIZE) : null
  );
  const moderation = useCommunityAdminJson<ModerationResponse>(
    tab === "account" ? `/api/admin/trade/members/${uid}/moderation` : null
  );
  // 머리말(제한 배지·해제 버튼)에 필요 — 항상
  const restrictions = useCommunityAdminJson<RowsResponse>(
    `/api/admin/trade/restrictions?userId=${uid}&status=all&limit=${SIDE_LIMIT}`
  );
  // 받은 신고 = 회원 본인 신고 + 이 회원 거래글 신고 · 한 신고 = reporter_id — 카드 숫자에 필요, 탭 건수 계산은 끈다(counts=0)
  const reports = useCommunityAdminJson<RowsResponse>(
    `/api/admin/trade/reports?sellerId=${uid}&tab=all&limit=${SIDE_LIMIT}&counts=0`
  );
  const madeReports = useCommunityAdminJson<RowsResponse>(
    `/api/admin/trade/reports?reporterId=${uid}&tab=all&limit=${SIDE_LIMIT}&counts=0`
  );
  // D9: 거래 채팅 신고 (신고자·대상 모두) — 채팅 신고 큐 건수
  const chatReports = useCommunityAdminJson<QueueCountResponse>(tradeMemberChatReportCountUrl(userId));
  // 머리말 — 이름·계정 상태 (공용 회원 정보)
  const member = useCommunityAdminJson<RowsResponse>(`/api/admin/trade/members?userId=${uid}&limit=1`);
  const memberRow = rowsOf(member.state)?.[0] ?? null;
  const promotions = useCommunityAdminJson<RowsResponse>(
    tab === "promotions" ? `/api/admin/trade/promotions?userId=${uid}&tab=all&limit=${SIDE_LIMIT}` : null
  );
  const points = useCommunityAdminJson<RowsResponse>(
    tab === "points" ? `/api/admin/trade/points?userId=${uid}&period=all&limit=${SIDE_LIMIT}` : null
  );
  // 문의 = 이 회원이 낸 마켓 문의 (고객지원 목록 API · 마켓 범위) — 탭을 열 때만 읽는다
  const support = useCommunityAdminJson<SupportResponse>(
    tab === "support" ? `/api/admin/support/cases?group=trade&tab=ALL&requester_user_id=${uid}&limit=${SIDE_LIMIT}` : null
  );
  const chatReportTotal =
    chatReports.state.status === "ok" && typeof chatReports.state.data.total === "number" ? chatReports.state.data.total : null;

  const restrictionRows = rowsOf(restrictions.state);
  const reportRows = rowsOf(reports.state);
  const madeReportRows = rowsOf(madeReports.state);
  const promotionRows = rowsOf(promotions.state);
  const pointRows = rowsOf(points.state);
  const events = moderation.state.status === "ok" ? moderation.state.data.events ?? [] : null;

  // 이름 — 거래 화면 응답에 실린 회원 표시명 중 먼저 찾은 것
  const label =
    s(memberRow?.label).trim() ||
    (restrictionRows ?? []).map((r) => s(r.user_label).trim()).find(Boolean) ||
    (promotionRows ?? []).map((r) => s(r.user_label).trim()).find(Boolean) ||
    (pointRows ?? []).map((r) => s(r.userNickname).trim()).find(Boolean) ||
    (reportRows ?? [])
      .filter((r) => s(r.target_user_id) === userId)
      .map((r) => s(r.target_user_label).trim())
      .find(Boolean) ||
    t("admin_trade_points_member");

  // 계정 상태 — 공용 회원 정보(profiles.status) 우선, 없으면 최근 계정 조치 결과
  const lastStatus = memberRow
    ? s(memberRow.account_status)
    : events
      ? s(events.find((e) => s(e.to_status))?.to_status)
      : null;
  const accountKey = lastStatus === null ? null : tradeAccountStatusKey(lastStatus);
  const activeRestrictions = (restrictionRows ?? []).filter(
    (r) => s(r.status) === "active" && s(r.sanction_type) === "trade_restriction"
  );
  // 계정 조치·경고 = 중앙 회원 관리와 같은 `users` 키 · 포인트 지급·회수 = `point` 키 (서버 가드가 최종 판정)
  const accountAction = useAdminRouteAction("/admin/trade/members"); // 접근표 action = users (어드민 감사 2단계 결정 2)
  const pointAction = useAdminRouteAction("/admin/trade/points");
  const withdrawn = accountKey === "withdrawn";

  const reloadAll = () => {
    summaryLoad.reload();
    if (tradeTab) trade.reload();
    if (tab === "account") moderation.reload();
    chatReports.reload();
    member.reload();
    restrictions.reload();
    reports.reload();
    madeReports.reload();
    if (tab === "promotions") promotions.reload();
    if (tab === "points") points.reload();
  };
  const afterSheet = (b: CommunityBanner) => {
    setSheet(null);
    toastCommunityBanner(toast, b);
    reloadAll();
  };

  const sum = summaryLoad.state.data?.summary ?? {};
  const reportsTotal = (st: CommunityAdminLoad<RowsResponse>, rows: Rec[] | null): ReactNode =>
    rows === null ? <AdminUnavailableChip ko={ko} /> : formatAdminNumber(st.data?.total ?? rows.length);

  return (
    <div data-trade-member-detail="1" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={backHref} className="text-[13px] font-medium text-sam-muted underline">
          {t("admin_trade_back_to_list")}
        </Link>
      </div>

      <AdminPageHeader title={label} />
      <header className="-mt-4 flex flex-wrap items-center gap-2">
        {accountKey ? <CommunityStatusBadge domain="account_status" value={accountKey} /> : null}
        {activeRestrictions.map((r) => (
          <AdminToneBadge key={s(r.id)} tone="danger">
            {t("admin_trade_member_scope_restriction_badge", { scope: tradeRestrictionScopeLabel(t, s(r.restriction)) ?? t("admin_trade") })}
          </AdminToneBadge>
        ))}
      </header>

      {/* 머리말 버튼 — 시안 순서: 거래 활동 제한 · 경고 · 계정 조치 · 포인트 지급·회수 · 회원 전체 정보 */}
      <div className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        <AdminActionButton variant="danger" onClick={() => setSheet({ kind: "add" })}>
          {t("admin_trade_activity_restriction")}
        </AdminActionButton>
        {activeRestrictions.map((r) => (
          <AdminActionButton key={s(r.id)} variant="neutral" onClick={() => setSheet({ kind: "revoke", row: r })}>
            {t("admin_trade_member_lift_scope_restriction", { scope: tradeRestrictionScopeLabel(t, s(r.restriction)) ?? t("admin_trade") })}
          </AdminActionButton>
        ))}
        <AdminActionButton
          variant="secondary"
          disabled={!accountKey || withdrawn || !accountAction.allowed}
          title={accountAction.reason ?? undefined}
          onClick={() => setSheet({ kind: "account", action: "warn" })}
        >
          {t("admin_trade_v2_d_btn_warn")}
        </AdminActionButton>
        <AdminActionButton variant="secondary" onClick={() => qs.set({ tab: "account", lp: null })}>
          {t("admin_trade_member_account_action")}
        </AdminActionButton>
        <AdminActionButton
          variant="secondary"
          disabled={!pointAction.allowed}
          title={pointAction.reason ?? undefined}
          onClick={() => setSheet({ kind: "points" })}
        >
          {t("admin_trade_points_adjust_heading")}
        </AdminActionButton>
        <Link
          href={`/admin/users/${uid}`}
          className="inline-flex min-h-10 items-center rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[13px] font-medium text-sam-fg hover:bg-sam-app"
        >
          {t("admin_trade_member_full_info")}
        </Link>
      </div>


      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7" data-trade-member-summary="1">
        <SummaryCard
          label={t("admin_trade_member_tab_listings")}
          value={<MetricText m={sum.listings} />}
          hint={
            sum.visibleListings?.ok && sum.adminHiddenListings?.ok
              ? t("admin_trade_v2_d_listings_hint", {
                  visible: formatAdminNumber(sum.visibleListings.value),
                  hidden: formatAdminNumber(sum.adminHiddenListings.value),
                })
              : undefined
          }
        />
        <SummaryCard label={t("admin_trade_v2_d_card_sold")} value={<MetricText m={sum.completed} />} />
        <SummaryCard label={t("admin_trade_v2_d_tab_bought")} value={<MetricText m={sum.bought} />} />
        <SummaryCard label={t("admin_trade_v2_d_card_buyer_chats")} value={<MetricText m={sum.buyerChats} />} />
        <SummaryCard label={t("admin_trade_v2_d_card_reviews_received")} value={<MetricText m={sum.reviewsReceived} />} />
        <SummaryCard label={t("admin_trade_v2_d_tab_reports_received")} value={reportsTotal(reports.state, reportRows)} />
        <SummaryCard label={t("admin_trade_v2_d_tab_reports_made")} value={reportsTotal(madeReports.state, madeReportRows)} />
        {/* 재감사: 채팅 신고 큐는 회원 = 신고자 또는 피신고자로 찾으므로 받은·한 신고로 나눌 수 없다 → 합계 카드 1개 */}
        <SummaryCard
          label={t("admin_trade_v2_g_member_chat_reports_card")}
          value={chatReportTotal === null ? "—" : formatAdminNumber(chatReportTotal)}
          hint={t("admin_trade_v2_g_member_chat_reports_hint")}
        />
      </div>

      <CommunityTabs tabs={TABS.map((x) => ({ value: x.value, label: t(x.labelKey) }))} value={tab} onChange={(v) => qs.set({ tab: v === "listings" ? null : v, lp: null })} />
      <div className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">
        {TRADE_API_SECTIONS.includes(tab) ? (
          <TradeSection
            tab={tab as TradeApiSection}
            st={trade.state}
            reload={trade.reload}
            userId={userId}
            selfHref={qs.selfHref}
            page={listPage}
            onPage={(p) => qs.set({ lp: p > 1 ? p : null }, { keepPage: true })}
          />
        ) : tab === "reports" ? (
          <ReportsSection st={reports.state} reload={reports.reload} userId={userId} selfHref={qs.selfHref} chatReportTotal={chatReportTotal} />
        ) : tab === "made_reports" ? (
          <MadeReportsSection
            st={madeReports.state}
            reload={madeReports.reload}
            userId={userId}
            selfHref={qs.selfHref}
            chatReportTotal={chatReportTotal}
          />
        ) : tab === "restrictions" ? (
          <RestrictionsSection
            st={restrictions.state}
            reload={restrictions.reload}
            userId={userId}
            selfHref={qs.selfHref}
            onAdd={() => setSheet({ kind: "add" })}
            onRevoke={(row) => setSheet({ kind: "revoke", row })}
          />
        ) : tab === "promotions" ? (
          <PromotionsSection st={promotions.state} reload={promotions.reload} userId={userId} selfHref={qs.selfHref} />
        ) : tab === "points" ? (
          <PointsSection
            st={points.state}
            reload={points.reload}
            userId={userId}
            adjustAllowed={pointAction.allowed}
            adjustTitle={pointAction.reason ?? undefined}
            onAdjust={() => setSheet({ kind: "points" })}
          />
        ) : tab === "support" ? (
          <SupportSection st={support.state} reload={support.reload} selfHref={qs.selfHref} />
        ) : (
          <AccountSection
            st={moderation.state}
            reload={moderation.reload}
            accountKey={accountKey}
            onAction={(action) => setSheet({ kind: "account", action })}
          />
        )}
      </div>

      <AdminTechDetails ko={ko}>
        <div>{t("admin_trade_member_id", { id: userId })}</div>
      </AdminTechDetails>

      {sheet?.kind === "add" ? (
        <TradeAddRestrictionSheet
          initialMember={{ id: userId, label }}
          lockMember
          onClose={() => setSheet(null)}
          onSettled={afterSheet}
        />
      ) : null}
      {sheet?.kind === "revoke" ? (
        <TradeRevokeRestrictionSheet row={sheet.row} onClose={() => setSheet(null)} onSettled={afterSheet} />
      ) : null}
      {sheet?.kind === "account" ? (
        <AccountActionSheet
          userId={userId}
          label={label}
          accountKey={accountKey}
          action={sheet.action}
          onClose={() => setSheet(null)}
          onSettled={afterSheet}
        />
      ) : null}
      {sheet?.kind === "points" ? (
        <TradePointAdjustSheet
          initialMember={{ user_id: userId, label }}
          lockMember
          onClose={() => setSheet(null)}
          onDone={(message) => afterSheet({ tone: "success", text: message })}
        />
      ) : null}
    </div>
  );
}

/* ───────── 탭 내용 ───────── */

function Empty({ text }: { text: string }) {
  const ko = useKo();
  return (
    <div className="p-4">
      <AdminEmptyState ko={ko} message={text} />
    </div>
  );
}

function LoadGate<T>({
  st,
  reload,
  children,
}: {
  st: CommunityAdminLoad<T>;
  reload: () => void;
  children: (data: T) => ReactNode;
}) {
  const ko = useKo();
  if (st.status === "loading" && !st.data) return <AdminLoadingState ko={ko} />;
  if (st.status === "error") return <AdminErrorState ko={ko} code={st.code} httpStatus={st.httpStatus} onRetry={reload} />;
  return <>{children(st.data as T)}</>;
}

function FooterLinks({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-3 border-t border-sam-border-soft px-3 py-2 text-[13px]">{children}</div>;
}

function TradeSection({
  tab,
  st,
  reload,
  userId,
  selfHref,
  page,
  onPage,
}: {
  tab: TradeApiSection;
  st: CommunityAdminLoad<TradeTabResponse>;
  reload: () => void;
  userId: string;
  selfHref: string;
  page: number;
  onPage: (p: number) => void;
}) {
  const { t } = useI18n();
  const ko = useKo();
  const uid = encodeURIComponent(userId);
  // 탭 전환 직후 이전 구역 응답이 남아 있으면 로딩으로 본다
  const stale = st.data && st.data.section !== tab;
  if (stale && st.status === "loading") return <AdminLoadingState ko={ko} />;
  return (
    <LoadGate st={st} reload={reload}>
      {(d: TradeTabResponse) => {
        const total = d.total && d.total.ok ? d.total.value : null;
        const pager =
          total !== null && total > LIST_PAGE_SIZE ? (
            <div className="border-t border-sam-border-soft p-2">
              <CommunityPagination page={page} pageSize={LIST_PAGE_SIZE} total={total} onPage={onPage} />
            </div>
          ) : null;
        if (d.total && !d.total.ok) {
          return <AdminErrorState ko={ko} code="load_failed" httpStatus={500} onRetry={reload} />;
        }
        if (tab === "listings") {
          const list = d.listings ?? [];
          return (
            <>
              {list.length === 0 ? (
                <Empty text={t("admin_trade_member_listings_empty")} />
              ) : (
                <CommunityTable
                  head={[
                    t("admin_trade_member_th_title"),
                    t("admin_trade_member_th_price"),
                    t("admin_trade_v2_d_th_visibility"),
                    t("admin_trade_member_sale_status"),
                    t("admin_trade_th_created"),
                  ]}
                >
                  {list.map((r) => {
                    const visible = (r.moderationState ?? "visible") === "visible" && (r.ownerState ?? "none") === "none";
                    const stageKey = SELLER_STAGE_LABEL_KEYS[r.listingState];
                    return (
                      <tr key={r.id} className="border-b border-sam-border-soft">
                        <td className={COMMUNITY_TD}>
                          <Link
                            href={tradeDetailHref(`/admin/products/${encodeURIComponent(r.id)}`, selfHref)}
                            className="font-medium text-[var(--admin-console-accent)] hover:underline"
                          >
                            {r.title || t("admin_trade_posts_no_title")}
                          </Link>
                        </td>
                        <td className={`${COMMUNITY_TD} whitespace-nowrap`}>{formatTradePostPrice({ price: r.price, is_free_share: r.isFreeShare, meta: r.meta, trade_type: r.tradeType, title: r.title, meta_currency: r.currency })}</td>
                        <td className={COMMUNITY_TD}>
                          <TradeVisibilityBadges moderationState={r.moderationState} ownerState={r.ownerState} />
                        </td>
                        <td className={COMMUNITY_TD}>
                          {/* U-1: 앱에 안 보이는 글의 판매 단계는 회색 — 「판매중」을 앱에서 파는 중으로 읽지 않게 */}
                          {visible ? (
                            <TradeStageBadge value={r.listingState} />
                          ) : (
                            <AdminToneBadge tone="neutral">{stageKey ? t(stageKey) : "—"}</AdminToneBadge>
                          )}
                        </td>
                        <td className={COMMUNITY_TD}>
                          <CommunityTimeCell iso={r.createdAt || null} />
                        </td>
                      </tr>
                    );
                  })}
                </CommunityTable>
              )}
              {pager}
              <FooterLinks>
                <Link href={tradeDetailHref(`/admin/posts-management?sellerId=${uid}`, selfHref)} className="text-[var(--admin-console-accent)] underline">
                  {t("admin_trade_member_view_posts")}
                </Link>
              </FooterLinks>
            </>
          );
        }
        if (tab === "bought") {
          const list = d.bought ?? [];
          return (
            <>
              {list.length === 0 ? (
                <Empty text={t("admin_trade_v2_d_bought_empty")} />
              ) : (
                <CommunityTable
                  head={[
                    t("admin_trade_audit_target_post"),
                    t("admin_trade_v2_d_th_seller"),
                    t("admin_trade_v2_d_th_completed_at"),
                    t("admin_trade_v2_d_tab_reviews"),
                    t("admin_trade_v2_d_th_deal"),
                  ]}
                >
                  {list.map((r) => (
                    <tr key={r.id} className="border-b border-sam-border-soft">
                      <td className={COMMUNITY_TD}>
                        {r.postId ? (
                          <Link
                            href={tradeDetailHref(`/admin/products/${encodeURIComponent(r.postId)}`, selfHref)}
                            className="font-medium text-[var(--admin-console-accent)] hover:underline"
                          >
                            {r.title || t("admin_trade_posts_no_title")}
                          </Link>
                        ) : (
                          <span className="text-sam-muted">{t("admin_trade_member_deleted_post")}</span>
                        )}
                      </td>
                      <td className={COMMUNITY_TD}>
                        <TradeMemberCell userId={r.sellerId} label={r.sellerLabel} returnTo={selfHref} />
                      </td>
                      <td className={COMMUNITY_TD}>
                        <CommunityTimeCell iso={r.soldAt} absolute />
                      </td>
                      <td className={COMMUNITY_TD}>
                        {r.reviewId ? (
                          <Link
                            href={tradeDetailHref(`/admin/reviews/${encodeURIComponent(r.reviewId)}`, selfHref)}
                            className="text-[var(--admin-console-accent)] hover:underline"
                          >
                            {t("admin_trade_v2_d_review_written")}
                          </Link>
                        ) : (
                          <span className="text-sam-muted">{t("admin_trade_v2_d_review_none")}</span>
                        )}
                      </td>
                      <td className={COMMUNITY_TD}>
                        <Link
                          href={tradeDetailHref(`/admin/trade-flow?productChatId=${encodeURIComponent(r.id)}`, selfHref)}
                          className="text-[var(--admin-console-accent)] underline"
                        >
                          {t("admin_trade_v2_d_view_deal")}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </CommunityTable>
              )}
              {pager}
            </>
          );
        }
        if (tab === "reviews") {
          const list = d.reviews ?? [];
          return (
            <>
              {list.length === 0 ? (
                <Empty text={t("admin_trade_v2_d_reviews_empty")} />
              ) : (
                <CommunityTable
                  head={[
                    t("admin_trade_v2_d_th_direction"),
                    t("admin_trade_audit_target_post"),
                    t("admin_trade_v2_d_th_counterpart"),
                    t("admin_trade_v2_d_th_rating"),
                    t("admin_trade_th_status"),
                    t("admin_trade_th_created"),
                  ]}
                >
                  {list.map((r) => (
                    <tr key={r.id} className="border-b border-sam-border-soft">
                      <td className={COMMUNITY_TD}>
                        <Link
                          href={tradeDetailHref(`/admin/reviews/${encodeURIComponent(r.id)}`, selfHref)}
                          className="font-medium text-[var(--admin-console-accent)] hover:underline"
                        >
                          {r.direction === "received" ? t("admin_trade_v2_d_review_received") : t("admin_trade_v2_d_review_written_by")}
                        </Link>
                      </td>
                      <td className={COMMUNITY_TD}>
                        {r.postId ? (
                          <Link
                            href={tradeDetailHref(`/admin/products/${encodeURIComponent(r.postId)}`, selfHref)}
                            className="text-[var(--admin-console-accent)] hover:underline"
                          >
                            {r.postTitle || t("admin_trade_posts_no_title")}
                          </Link>
                        ) : (
                          <span className="text-sam-muted">{t("admin_trade_member_deleted_post")}</span>
                        )}
                      </td>
                      <td className={COMMUNITY_TD}>
                        <TradeMemberCell userId={r.counterpartId} label={r.counterpartLabel} returnTo={selfHref} />
                      </td>
                      <td className={COMMUNITY_TD}>
                        {(() => {
                          const key = tradeReviewTypeLabelKey(r.publicReviewType);
                          return key ? t(key) : "—";
                        })()}
                      </td>
                      <td className={COMMUNITY_TD}>
                        <span className="flex flex-wrap gap-1">
                          {r.hiddenByAdmin ? (
                            <AdminToneBadge tone="warning">{t("admin_trade_v2_d_review_hidden")}</AdminToneBadge>
                          ) : (
                            <AdminToneBadge tone="success">{t("admin_trade_kit_visible")}</AdminToneBadge>
                          )}
                          {r.disputed ? <AdminToneBadge tone="danger">{t("admin_trade_v2_d_review_disputed")}</AdminToneBadge> : null}
                        </span>
                      </td>
                      <td className={COMMUNITY_TD}>
                        <CommunityTimeCell iso={r.createdAt || null} />
                      </td>
                    </tr>
                  ))}
                </CommunityTable>
              )}
              {pager}
            </>
          );
        }
        const list = d.buyer ?? [];
        return (
          <>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_member_buyer_empty")} />
            ) : (
              <CommunityTable head={[t("admin_trade_audit_target_post"), t("admin_trade_member_th_progress"), t("admin_trade_v2_d_th_deal")]}>
                {list.map((r) => (
                  <tr key={r.id} className="border-b border-sam-border-soft">
                    <td className={COMMUNITY_TD}>
                      {r.postId ? (
                        <Link
                          href={tradeDetailHref(`/admin/products/${encodeURIComponent(r.postId)}`, selfHref)}
                          className="font-medium text-[var(--admin-console-accent)] hover:underline"
                        >
                          {r.postTitle || t("admin_trade_posts_no_title")}
                        </Link>
                      ) : (
                        <span className="text-sam-muted">{t("admin_trade_member_deleted_post")}</span>
                      )}
                    </td>
                    <td className={COMMUNITY_TD}>
                      {(() => {
                        const key = tradeDealFlowStatusLabelKey(r.tradeFlowStatus);
                        return key ? t(key) : t("admin_trade_label_unknown");
                      })()}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <Link
                        href={tradeDetailHref(`/admin/trade-flow?productChatId=${encodeURIComponent(r.id)}`, selfHref)}
                        className="text-[var(--admin-console-accent)] underline"
                      >
                        {t("admin_trade_v2_d_view_deal")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </CommunityTable>
            )}
            {pager}
            <FooterLinks>
              {/* G-6: 마켓 › 거래 채팅방 (메신저 메뉴 주소 아님) */}
              <Link href={tradeDetailHref(`/admin/chats/trade?buyerId=${uid}`, selfHref)} className="text-[var(--admin-console-accent)] underline">
                {t("admin_trade_v2_d_view_buyer_chats")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function ReportsSection({
  st,
  reload,
  userId,
  selfHref,
  chatReportTotal,
}: {
  st: CommunityAdminLoad<RowsResponse>;
  reload: () => void;
  userId: string;
  selfHref: string;
  chatReportTotal: number | null;
}) {
  const { t } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: RowsResponse) => {
        const list = d.rows ?? [];
        return (
          <>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_member_reports_empty")} />
            ) : (
              <CommunityTable head={[t("admin_trade_reports_received"), t("admin_trade_audit_target"), t("admin_trade_reports_reason"), t("admin_trade_reports_reporter"), t("admin_trade_th_status")]}>
                {list.map((r) => (
                  <tr key={s(r.id)} className="border-b border-sam-border-soft">
                    <td className={COMMUNITY_TD}>
                      <CommunityTimeCell iso={s(r.created_at) || null} />
                    </td>
                    <td className={COMMUNITY_TD}>
                      {(r.post as Rec | null)?.title ? s((r.post as Rec).title) : tradeReportTargetLabel(t, s(r.target_type))}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <Link
                        href={tradeDetailHref(`/admin/trade/reports?tab=all&reportId=${encodeURIComponent(s(r.id))}`, selfHref)}
                        className="font-medium text-[var(--admin-console-accent)] hover:underline"
                      >
                        {tradeReportReasonLabel(t, s(r.reason_code))}
                      </Link>
                      {s(r.reason_text) ? <p className="line-clamp-1 sam-text-xxs text-sam-muted">{s(r.reason_text)}</p> : null}
                    </td>
                    <td className={COMMUNITY_TD}>{s(r.reporter_label) || t("admin_trade_points_member")}</td>
                    <td className={COMMUNITY_TD}>
                      <TradeReportStatusBadge value={s(r.status)} />
                    </td>
                  </tr>
                ))}
              </CommunityTable>
            )}
            {/* 재검토 11: 거래 신고 화면은 탭별 목록 — 거래글·회원 탭을 바로 연다 (숫자 = 목록). 거래 채팅 신고 = 채팅 신고 큐(target=회원, 최종 감사 D9) */}
            <FooterLinks>
              <span className="text-sam-muted">{t("admin_trade_member_view_all_reports")}</span>
              <Link
                href={tradeDetailHref(`/admin/trade/reports?tab=all&scope=post&sellerId=${encodeURIComponent(userId)}`, selfHref)}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_v2_a_reports_scope_post")}
              </Link>
              <Link
                href={tradeDetailHref(`/admin/trade/reports?tab=all&scope=user&sellerId=${encodeURIComponent(userId)}`, selfHref)}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_v2_a_reports_scope_user")}
              </Link>
              <Link href={tradeDetailHref(tradeMemberChatReportsHref(userId), selfHref)} className="text-[var(--admin-console-accent)] underline">
                {chatReportTotal !== null
                  ? t("admin_trade_v2_g_member_chat_reports_link", { total: formatAdminNumber(chatReportTotal) })
                  : t("admin_trade_v2_a_reports_scope_chat")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function MadeReportsSection({
  st,
  reload,
  userId,
  selfHref,
  chatReportTotal,
}: {
  st: CommunityAdminLoad<RowsResponse>;
  reload: () => void;
  userId: string;
  selfHref: string;
  chatReportTotal: number | null;
}) {
  const { t } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: RowsResponse) => {
        const list = d.rows ?? [];
        return (
          <>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_v2_d_reports_made_empty")} />
            ) : (
              <CommunityTable head={[t("admin_trade_reports_received"), t("admin_trade_audit_target"), t("admin_trade_reports_reason"), t("admin_trade_th_status")]}>
                {list.map((r) => (
                  <tr key={s(r.id)} className="border-b border-sam-border-soft">
                    <td className={COMMUNITY_TD}>
                      <CommunityTimeCell iso={s(r.created_at) || null} />
                    </td>
                    <td className={COMMUNITY_TD}>
                      {(r.post as Rec | null)?.title
                        ? s((r.post as Rec).title)
                        : s(r.target_user_label) || tradeReportTargetLabel(t, s(r.target_type))}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <Link
                        href={tradeDetailHref(`/admin/trade/reports?tab=all&reportId=${encodeURIComponent(s(r.id))}`, selfHref)}
                        className="font-medium text-[var(--admin-console-accent)] hover:underline"
                      >
                        {tradeReportReasonLabel(t, s(r.reason_code))}
                      </Link>
                      {s(r.reason_text) ? <p className="line-clamp-1 sam-text-xxs text-sam-muted">{s(r.reason_text)}</p> : null}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <TradeReportStatusBadge value={s(r.status)} />
                    </td>
                  </tr>
                ))}
              </CommunityTable>
            )}
            {/* 재검토 11: 거래 신고 화면은 탭별 목록 — 거래글·회원 탭을 바로 연다 (숫자 = 목록). 거래 채팅 신고 = 채팅 신고 큐(target=회원, 최종 감사 D9) */}
            <FooterLinks>
              <span className="text-sam-muted">{t("admin_trade_member_view_all_reports")}</span>
              <Link
                href={tradeDetailHref(`/admin/trade/reports?tab=all&scope=post&reporterId=${encodeURIComponent(userId)}`, selfHref)}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_v2_a_reports_scope_post")}
              </Link>
              <Link
                href={tradeDetailHref(`/admin/trade/reports?tab=all&scope=user&reporterId=${encodeURIComponent(userId)}`, selfHref)}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_v2_a_reports_scope_user")}
              </Link>
              <Link href={tradeDetailHref(tradeMemberChatReportsHref(userId), selfHref)} className="text-[var(--admin-console-accent)] underline">
                {chatReportTotal !== null
                  ? t("admin_trade_v2_g_member_chat_reports_link", { total: formatAdminNumber(chatReportTotal) })
                  : t("admin_trade_v2_a_reports_scope_chat")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function RestrictionsSection({
  st,
  reload,
  userId,
  selfHref,
  onAdd,
  onRevoke,
}: {
  st: CommunityAdminLoad<RowsResponse>;
  reload: () => void;
  userId: string;
  selfHref: string;
  onAdd: () => void;
  onRevoke: (row: Rec) => void;
}) {
  const { t } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: RowsResponse) => {
        const list = (d.rows ?? []) as unknown as TradeRestrictionRow[];
        return (
          <>
            <div className="flex justify-end border-b border-sam-border-soft p-2">
              <AdminActionButton variant="primary" onClick={onAdd}>
                {t("admin_trade_add_restriction")}
              </AdminActionButton>
            </div>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_restrict_empty_all")} />
            ) : (
              <CommunityTable head={[t("admin_trade_restrict_kind_legend"), t("admin_trade_restrict_th_scope"), t("admin_trade_post_ads_th_period"), t("admin_trade_flow_th_reason"), t("admin_trade_audit_actor"), t("admin_trade_th_status"), t("admin_trade_restrict_th_handle")]}>
                {list.map((r) => (
                  <tr key={r.id} className="border-b border-sam-border-soft">
                    <td className={COMMUNITY_TD}>{tradeSanctionKindLabel(t, r.sanction_type)}</td>
                    <td className={COMMUNITY_TD}>
                      {r.sanction_type === "warning" ? "—" : tradeRestrictionScopeLabel(t, s(r.restriction)) ?? t("admin_trade_restrict_scope_unknown")}
                    </td>
                    <td className={`${COMMUNITY_TD} whitespace-nowrap`}>{tradeSanctionPeriodText(t, r)}</td>
                    <td className={COMMUNITY_TD}>
                      <p className="line-clamp-3 max-w-[16rem] whitespace-pre-wrap">{r.reason || "—"}</p>
                      {r.revoked_at ? (
                        <p className="mt-1 max-w-[16rem] sam-text-xxs text-sam-muted">{t("admin_trade_member_revoked_reason", { reason: r.revoke_reason || "—" })}</p>
                      ) : null}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <span className="flex flex-col">
                        <span>{r.created_by_label ?? t("admin_trade_confirm_source_admin")}</span>
                        <span className="sam-text-xxs text-sam-muted">
                          <CommunityTimeCell iso={r.created_at} />
                        </span>
                      </span>
                    </td>
                    <td className={COMMUNITY_TD}>
                      <TradeSanctionStateBadge row={r} />
                    </td>
                    <td className={COMMUNITY_TD}>
                      {r.status === "active" ? (
                        <AdminActionButton
                          variant="secondary"
                          className="min-h-8 px-2 py-1 text-[12px]"
                          onClick={() => onRevoke(r as unknown as Rec)}
                        >
                          {t("admin_trade_filter_clear")}
                        </AdminActionButton>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </CommunityTable>
            )}
            <FooterLinks>
              <Link
                href={tradeDetailHref(`/admin/trade/restrictions?tab=all&userId=${encodeURIComponent(userId)}`, selfHref)}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_member_view_restrictions")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function PromotionsSection({
  st,
  reload,
  userId,
  selfHref,
}: {
  st: CommunityAdminLoad<RowsResponse>;
  reload: () => void;
  userId: string;
  selfHref: string;
}) {
  const { t } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: RowsResponse) => {
        const list = d.rows ?? [];
        return (
          <>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_member_promos_empty")} />
            ) : (
              <CommunityTable head={[t("admin_trade_audit_target_post"), t("admin_trade_post_ads_th_period"), t("admin_trade_member_th_points_paid"), t("admin_trade_points_entry_refund"), t("admin_trade_th_status")]}>
                {list.map((r) => (
                  <tr key={s(r.id)} className="border-b border-sam-border-soft">
                    <td className={COMMUNITY_TD}>
                      {s(r.target_id) ? (
                        <Link
                          href={tradeDetailHref(`/admin/products/${encodeURIComponent(s(r.target_id))}`, selfHref)}
                          className="font-medium text-[var(--admin-console-accent)] hover:underline"
                        >
                          {s(r.target_title) || t("admin_trade_audit_target_post")}
                        </Link>
                      ) : (
                        s(r.target_title) || "—"
                      )}
                    </td>
                    <td className={`${COMMUNITY_TD} whitespace-nowrap`}>
                      {r.start_at ? formatAdminManilaDateTime(s(r.start_at)).slice(0, 10) : "—"} ~{" "}
                      {r.end_at ? formatAdminManilaDateTime(s(r.end_at)).slice(0, 10) : "—"}
                    </td>
                    <td className={`${COMMUNITY_TD} whitespace-nowrap`}>{formatTradePoints(r.point_cost)}</td>
                    <td className={`${COMMUNITY_TD} whitespace-nowrap`}>
                      {n(r.refund_points) ? formatTradePoints(r.refund_points) : "—"}
                    </td>
                    <td className={COMMUNITY_TD}>
                      <CommunityStatusBadge domain="promotion_status" value={s(r.order_status)} />
                    </td>
                  </tr>
                ))}
              </CommunityTable>
            )}
            <FooterLinks>
              <Link
                href={tradeDetailHref(
                  `/admin/advertising/ads?group=promotion&domain=trade&advertiser=${encodeURIComponent(userId)}`,
                  selfHref
                )}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_member_view_all_promotions")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function PointsSection({
  st,
  reload,
  userId,
  adjustAllowed,
  adjustTitle,
  onAdjust,
}: {
  st: CommunityAdminLoad<RowsResponse>;
  reload: () => void;
  userId: string;
  adjustAllowed: boolean;
  adjustTitle?: string;
  onAdjust: () => void;
}) {
  const { t } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: RowsResponse) => {
        const list = d.rows ?? [];
        return (
          <>
            <div className="flex justify-end border-b border-sam-border-soft p-2">
              <AdminActionButton variant="primary" disabled={!adjustAllowed} title={adjustTitle} onClick={onAdjust}>
                {t("admin_trade_points_adjust_heading")}
              </AdminActionButton>
            </div>
            {list.length === 0 ? (
              <Empty text={t("admin_trade_member_points_empty")} />
            ) : (
              <CommunityTable head={[t("admin_trade_th_time"), t("admin_trade_points_th_type"), t("admin_trade_th_points"), t("admin_trade_points_th_balance"), t("admin_trade_points_th_detail")]}>
                {list.map((r) => {
                  const amt = n(r.amount) ?? 0;
                  return (
                    <tr key={s(r.id)} className="border-b border-sam-border-soft">
                      <td className={COMMUNITY_TD}>
                        <CommunityTimeCell iso={s(r.createdAt) || null} absolute />
                      </td>
                      <td className={COMMUNITY_TD}>{pointTypeLabel(t, s(r.relatedType), s(r.entryType))}</td>
                      <td className={`${COMMUNITY_TD} whitespace-nowrap ${amt < 0 ? "text-sam-danger" : "text-sam-success"}`}>
                        {amt > 0 ? "+" : ""}
                        {formatAdminNumber(amt)} P
                      </td>
                      <td className={`${COMMUNITY_TD} whitespace-nowrap`}>{formatTradePoints(r.balanceAfter)}</td>
                      <td className={COMMUNITY_TD}>{s(r.description) || "—"}</td>
                    </tr>
                  );
                })}
              </CommunityTable>
            )}
            <FooterLinks>
              <Link
                href={`/admin/trade/points?userId=${encodeURIComponent(userId)}&period=all`}
                className="text-[var(--admin-console-accent)] underline"
              >
                {t("admin_trade_member_view_all_points")}
              </Link>
            </FooterLinks>
          </>
        );
      }}
    </LoadGate>
  );
}

function SupportSection({
  st,
  reload,
  selfHref,
}: {
  st: CommunityAdminLoad<SupportResponse>;
  reload: () => void;
  selfHref: string;
}) {
  const { t, safeT } = useI18n();
  return (
    <LoadGate st={st} reload={reload}>
      {(d: SupportResponse) => {
        const list = d.cases ?? [];
        return list.length === 0 ? (
          <Empty text={t("admin_trade_v2_d_support_empty")} />
        ) : (
          <CommunityTable
            head={[
              t("admin_community_support_col_case"),
              t("admin_community_support_col_category"),
              t("admin_community_support_col_status"),
              t("admin_community_support_col_last_message"),
            ]}
          >
            {list.map((c) => (
              <tr key={c.id} className="border-b border-sam-border-soft">
                <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                  <Link
                    href={tradeDetailHref(`/admin/support/${encodeURIComponent(c.id)}`, selfHref)}
                    className="font-medium text-[var(--admin-console-accent)] hover:underline"
                  >
                    {c.subject || t("admin_community_support_no_subject")}
                  </Link>
                  {c.public_case_no ? <div className="text-[12px] text-sam-muted">{c.public_case_no}</div> : null}
                </td>
                <td className={COMMUNITY_TD}>{supportCategoryLabel(safeT, c.category ?? null)}</td>
                <td className={COMMUNITY_TD}>
                  <AdminToneBadge tone={adminSupportStatusTone(c.status)}>{supportAdminStatusLabel(c.status, t)}</AdminToneBadge>
                </td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={c.last_message_at || c.created_at} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        );
      }}
    </LoadGate>
  );
}

function AccountSection({
  st,
  reload,
  accountKey,
  onAction,
}: {
  st: CommunityAdminLoad<ModerationResponse>;
  reload: () => void;
  accountKey: string | null;
  onAction: (a: "warn" | "suspend" | "ban" | "restore") => void;
}) {
  const { t } = useI18n();
  const ko = useKo();
  const k = accountKey ?? "active";
  const withdrawn = k === "withdrawn";
  // MB-01: 계정 조치 = 중앙 회원 관리(/admin/users)와 같은 `users` 키 — 서버 가드가 최종 판정
  const accountAction = useAdminRouteAction("/admin/trade/members"); // 접근표 action = users (어드민 감사 2단계 결정 2)
  const blocked = !accountAction.allowed;
  const blockedTitle = accountAction.reason ?? undefined;
  return (
    <div className="space-y-3 p-3" id="account">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-sam-muted">{t("admin_trade_member_account_status")}</span>
        {accountKey ? <CommunityStatusBadge domain="account_status" value={accountKey} /> : <AdminUnavailableChip ko={ko} />}
      </div>
      {withdrawn ? (
        <p className="text-[13px] text-sam-muted">{t("admin_trade_member_withdrawn_no_action")}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <AdminActionButton variant="secondary" disabled={!accountKey || blocked} title={blockedTitle} onClick={() => onAction("warn")}>
            {t("admin_trade_member_account_warning")}
          </AdminActionButton>
          {k === "active" ? (
            <AdminActionButton variant="danger" disabled={!accountKey || blocked} title={blockedTitle} onClick={() => onAction("suspend")}>
              {t("admin_trade_member_account_suspend")}
            </AdminActionButton>
          ) : null}
          {k !== "blocked" ? (
            <AdminActionButton variant="danger" disabled={!accountKey || blocked} title={blockedTitle} onClick={() => onAction("ban")}>
              {t("admin_trade_member_account_ban")}
            </AdminActionButton>
          ) : null}
          {k === "suspended" || k === "blocked" ? (
            <AdminActionButton variant="primary" disabled={blocked} title={blockedTitle} onClick={() => onAction("restore")}>
              {t("admin_trade_member_account_restore")}
            </AdminActionButton>
          ) : null}
        </div>
      )}
      {!withdrawn && blocked && accountAction.reason ? (
        <p className="text-[12px] text-sam-muted" data-admin-action-denied="1">
          {t("admin_trade_member_account_action_disabled", { reason: accountAction.reason })}
        </p>
      ) : null}
      <h3 className="pt-2 text-[13px] font-semibold text-sam-fg">{t("admin_trade_member_account_actions_log")}</h3>
      <LoadGate st={st} reload={reload}>
        {(d: ModerationResponse) => (
          <CommunityTimeline
            emptyText={t("admin_trade_member_account_empty")}
            items={(d.events ?? []).map((e) => ({
              id: s(e.id),
              at: s(e.created_at),
              actor: t("admin_trade_confirm_source_admin"),
              action: t(MOD_ACTION_LABEL[s(e.action)] ?? "admin_trade_member_tab_account"),
              reason: s(e.reason).replace(/^\[SUCCESS\]\s*/, "") || null,
            }))}
          />
        )}
      </LoadGate>
    </div>
  );
}

const ACCOUNT_SHEET: Record<
  "warn" | "suspend" | "ban" | "restore",
  { title: MessageKey; confirm: MessageKey; notice: MessageKey; destructive: boolean; ok: MessageKey }
> = {
  warn: {
    title: "admin_trade_member_act_warn",
    confirm: "admin_trade_member_act_warn",
    notice: "admin_trade_member_warn_notice",
    destructive: false,
    ok: "admin_trade_member_warn_ok",
  },
  suspend: {
    title: "admin_trade_member_act_suspend",
    confirm: "admin_trade_member_act_suspend",
    notice: "admin_trade_member_suspend_notice",
    destructive: true,
    ok: "admin_trade_member_suspend_ok",
  },
  ban: {
    title: "admin_trade_member_act_ban",
    confirm: "admin_trade_member_act_ban",
    notice: "admin_trade_member_ban_notice",
    destructive: true,
    ok: "admin_trade_member_ban_ok",
  },
  restore: {
    title: "admin_trade_member_act_restore",
    confirm: "admin_trade_restrict_revoke_btn",
    notice: "admin_trade_member_restore_notice",
    destructive: false,
    ok: "admin_trade_member_restore_ok",
  },
};

function AccountActionSheet({
  userId,
  label,
  accountKey,
  action,
  onClose,
  onSettled,
}: {
  userId: string;
  label: string;
  accountKey: string | null;
  action: "warn" | "suspend" | "ban" | "restore";
  onClose: () => void;
  onSettled: (b: CommunityBanner) => void;
}) {
  const { t } = useI18n();
  const cfg = ACCOUNT_SHEET[action];
  return (
    <CommunityActionSheet
      title={t(cfg.title)}
      rows={[
        { label: t("admin_trade_points_member"), value: label },
        {
          label: t("admin_trade_dash_current"),
          value: accountKey ? <CommunityStatusBadge domain="account_status" value={accountKey} /> : t("admin_trade_dash_unavailable"),
        },
      ]}
      notice={t(cfg.notice)}
      reason={{ minLength: REASON_MIN, placeholder: t("admin_trade_member_reason_ph") }}
      destructive={cfg.destructive}
      confirmLabel={t(cfg.confirm)}
      onClose={onClose}
      onSubmit={async (reason) => {
        const { result } = await communityActionFetch(
          `/api/admin/trade/members/${encodeURIComponent(userId)}/moderation`,
          "POST",
          { action, reason }
        );
        return result;
      }}
      onSettled={(k: CommunitySheetSettle) =>
        onSettled(
          k === "done"
            ? { tone: "success", text: t(cfg.ok) }
            : k === "stale"
              ? { tone: "warning", text: `${t("admin_community_post_stale")}. ${t("admin_trade_member_stale_hint")}` }
              : { tone: "error", text: tradeErrorText("not_found") }
        )
      }
    />
  );
}


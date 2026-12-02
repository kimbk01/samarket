/**
 * 거래 대시보드 집계 SSOT (설계 v2 §E). 서버 전용.
 * - 처리 대기(기간 무관) · 현재 상태 · 기간 통계(Asia/Manila [from, to)) 를 서로 다른 영역으로 돌려준다.
 * - 게시물 건수는 목록과 같은 조건 함수(`countTradePosts`)를 쓴다 → 지표 = 목록 total.
 * - 조회 실패는 null (화면 「확인 불가」, 0 과 구분) + errors 배열.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildTradeAppVisibleAndGroups,
  countTradePosts,
  loadTradePostsContext,
  parseTradePostsFilter,
  type TradePostsContext,
} from "@/lib/admin/trade-admin/trade-posts-query";
import { applyPostgrestAndGroup } from "@/lib/posts/apply-postgrest-and-group";
import { applySupportCaseTabFilter, applyTradeReportTabFilter } from "@/lib/admin/metrics/admin-metric-filters";
import { translate } from "@/lib/i18n/messages";
import { TRADE_POST_TABS, type TradePostTab } from "@/lib/admin/trade-admin/trade-post-tabs";
import {
  SUPPORT_TRADE_CATEGORY,
  SUPPORT_TRADE_REFERENCE_TYPES,
  supportTradeAppealOrFilter,
  supportTradeScopeOrFilter,
} from "@/lib/support/support-community-filter";
import { applyTradeReportScopeFilter } from "@/lib/admin/trade-admin/trade-report-scope";
import { TRADE_DEAL_TAB_FLOW_STATUSES } from "@/lib/admin/trade-admin/trade-deal-status";
import { loadTradeWithdrawnSellerIds } from "@/lib/admin/trade-admin/trade-withdrawn-sellers";
import { loadTradeChatReportOpenCount, loadTradeChatReportPeriodCounts } from "@/lib/admin/trade-admin/trade-chat-report-counts";
import { resolveTradeSoldVisibleWindow } from "@/lib/trade/marketplace/sold-visible-window.server";

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
type Q = any;

export const TRADE_AUDIT_TARGET_TYPES = [
  "trade_post",
  "post",
  "trade_report",
  "trade_restriction",
  "trade_promotion_order",
  "trade_ad_product",
  "trade_category",
  "trade_settings",
  "transaction_review",
  "product_chat",
  // G-4 (마켓 재감사 v2): 샘플 상품(진열) 변경도 마켓 운영 기록에 나온다
  "trade_showcase_item",
] as const;

/** 처리 대기 문의 상태 (거래 문의 범위 · open_support) */
export const TRADE_OPEN_SUPPORT_STATUSES = ["OPEN", "WAITING_ADMIN"] as const;

/**
 * 거래 문의 범위·홍보 포인트 원장 집계 RPC (20270601182000_r7_trade_overview_promo_stats.sql).
 * 거래 홍보 주문 id 를 N건만 모아 in(...) 으로 거르거나 원장 행을 N행만 읽어 합산하지 않는다 — 전체 데이터 기준 DB 집계.
 * 문의 범위 상수는 supportTradeScopeOrFilter 와 같은 정의(SUPPORT_TRADE_REFERENCE_TYPES · SUPPORT_TRADE_CATEGORY)를 인자로 넘긴다.
 */
export const TRADE_OVERVIEW_PROMO_STATS_RPC = "admin_trade_overview_promo_stats";

export type TradeOverview = {
  period: { fromIso: string | null; toIso: string | null; fromDate: string | null; toDate: string | null };
  pending: {
    openReports: number | null;
    promotionReview: number | null;
    openSupport: number | null;
    activeRestrictions: number | null;
    overduePromotions: number | null;
  };
  current: Record<TradePostTab, number | null> & { activePromotions: number | null };
  inPeriod: {
    newPosts: number | null;
    completed: number | null;
    adminCompletedNoTime: number | null;
    reportsReceived: number | null;
    reportsProcessed: number | null;
    chatsStarted: number | null;
    promotionsStarted: number | null;
    promotionsEnded: number | null;
    promotionPointsUsed: number | null;
    promotionPointsRefunded: number | null;
    supportReceived: number | null;
    adminActions: number | null;
  };
  byCategory: { id: string | null; name: string; count: number }[] | null;
  byRegion: { lguId: string | null; name: string; count: number }[] | null;
  recentActions: { id: string; at: string; action: string; targetType: string; targetId: string; actorId: string | null }[] | null;
  /** 마켓 재감사 v2 대시보드 칸 (D-2·D-4·D-6) — 요약 모드(`summaryOnly`)는 null */
  market: TradeMarketOverview | null;
  errors: string[];
};

/**
 * 마켓 대시보드 v2 칸 (docs/audit/admin-trade-market-audit-2026-12-02.md §4-8 · 시안 「마켓 대시보드」).
 * 모두 서버 head count — 이동하는 목록과 같은 조건 정의를 쓴다.
 */
export type TradeMarketOverview = {
  pending: {
    /** 분쟁 거래 = product_chats `TRADE_DEAL_TAB_FLOW_STATUSES.dispute` (거래 내역 분쟁 탭) */
    disputes: number | null;
    /** 탈퇴 회원 노출 글 = `loadTradeWithdrawnSellerIds` 판매자 + 관리자 노출 + 판매자 노출 */
    withdrawnVisible: number | null;
    /** 답변 대기 이의신청 = 거래 문의 화면 `type=appeal` 처리 대기 탭과 같은 조건 */
    openAppeals: number | null;
    /** 시안 카드 안내 줄 — 분쟁 거래 글 제목(최대 3) */
    disputeTitles: string[];
    /** 시안 카드 안내 줄 — 탈퇴 회원 노출 글 제목(최대 3) */
    withdrawnVisibleTitles: string[];
  };
  posts: {
    /** 앱 노출 판매완료 = 노출 + 판매완료 + 판매완료 노출 기간 안 (앱 목록 `sold-visible-window` 와 같은 기준) */
    appVisibleSold: number | null;
    /** 노출 자격(관리자·판매자 노출) 판매완료 글 전체 — 「기간 지나 앱 목록 밖」 = 이것 − appVisibleSold */
    shownSoldAll: number | null;
    /** 판매완료 노출 기간(일) — 판매완료 시각 칸이 없으면 null (기간 거름 없음) */
    soldVisibleDays: number | null;
    /** 판매자 삭제 글 중 관리자 삭제와 겹치는 건수 (D-6) */
    ownerDeletedAlsoAdminDeleted: number | null;
    /** 비활성 주제 이름 */
    inactiveCategoryNames: string[] | null;
  };
  deals: {
    /** 완료(구매자 확정) = `TRADE_DEAL_TAB_FLOW_STATUSES.completed` (거래 내역 완료 탭) */
    completed: number | null;
    /** 구매자 없는 판매완료 = 글 판매완료 + `sold_buyer_id` 없음 (게시물 목록 `buyer=none`) */
    soldNoBuyer: number | null;
    /** 기간 안 새 거래 채팅 = product_chats.created_at [from, to) */
    newChats: number | null;
  };
  /** 거래 신고 숫자의 탭별 나눔 — 카드 링크가 숫자가 있는 탭을 연다 (숫자 = 목록, 재감사 v2 재검토 3) */
  /** 거래 신고 화면 3탭(거래글·회원·거래 채팅)과 같은 범위 — 추가 감사 F2 에서 거래 채팅 추가 */
  reportScopes: {
    openPost: number | null;
    openUser: number | null;
    openChat: number | null;
    receivedPost: number | null;
    receivedUser: number | null;
    receivedChat: number | null;
  };
};

async function headCount(q: Q, errors: string[], label: string): Promise<number | null> {
  try {
    const { count, error } = await q;
    if (error) {
      errors.push(`${label}:${error.message}`);
      return null;
    }
    return typeof count === "number" ? count : null;
  } catch (e) {
    errors.push(`${label}:${e instanceof Error ? e.message : "error"}`);
    return null;
  }
}

export type LoadTradeOverviewOptions = {
  /**
   * true = 처리 대기·현재 상태·기간 건수만 (통합 대시보드 · 거래 도메인 공통 모델용).
   * 홍보 포인트 합계·카테고리/지역 분포·최근 조치는 건너뛰고 null 로 둔다. 기본 false (거래 대시보드 전체).
   */
  summaryOnly?: boolean;
};

export async function loadTradeOverview(
  sb: SupabaseClient,
  period: { fromIso: string | null; toIso: string | null; fromDate: string | null; toDate: string | null },
  options: LoadTradeOverviewOptions = {}
): Promise<TradeOverview> {
  const summaryOnly = options.summaryOnly === true;
  const errors: string[] = [];
  const s = sb as Q;
  const nowIso = new Date().toISOString();
  const range = (q: Q, col: string): Q => {
    let x = q;
    if (period.fromIso) x = x.gte(col, period.fromIso);
    if (period.toIso) x = x.lt(col, period.toIso);
    return x;
  };
  const head = (table: string) => s.from(table).select("id", { count: "exact", head: true });

  const ctxRes = await loadTradePostsContext(sb);
  if (!ctxRes.ok) errors.push(`posts_context:${ctxRes.error}`);
  const promoStatsReq = (async () => {
    try {
      const { data, error } = await sb.rpc(TRADE_OVERVIEW_PROMO_STATS_RPC, {
        p_from: period.fromIso ?? null,
        p_to: period.toIso ?? null,
        p_open_statuses: [...TRADE_OPEN_SUPPORT_STATUSES],
        p_reference_types: [...SUPPORT_TRADE_REFERENCE_TYPES],
        p_category: SUPPORT_TRADE_CATEGORY,
        p_with_points: !summaryOnly,
      });
      if (error) {
        errors.push(`trade_promo_stats:${error.message}`);
        return null;
      }
      return (data ?? null) as Record<string, unknown> | null;
    } catch (e) {
      errors.push(`trade_promo_stats:${e instanceof Error ? e.message : "error"}`);
      return null;
    }
  })();
  const statNum = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  // 현재 상태 = 목록 기본 필터(주소 필터 없음)와 같은 해석 — 거래글 목록 탭 건수와 같은 값
  const listDefault = parseTradePostsFilter(new URLSearchParams());
  const postCounts = ctxRes.ok && listDefault.ok
    ? await Promise.all(
        TRADE_POST_TABS.map(async (t) => [t, await countTradePosts(sb, t, listDefault.filter, ctxRes.ctx)] as const)
      )
    : TRADE_POST_TABS.map((t) => [t, null] as const);

  // 추가 감사 F2: 거래 신고 = 거래 신고 화면 3탭(거래글·회원·거래 채팅) 합계 — 거래 채팅은 채팅 신고 큐(domain=trade)
  const openChatReq = loadTradeChatReportOpenCount(sb).then((v) => {
    if (v == null) errors.push("open_reports_chat");
    return v;
  });
  const chatPeriodReq = loadTradeChatReportPeriodCounts(sb, period).then((v) => {
    if (v.received == null) errors.push("reports_period_chat");
    return v;
  });
  const [
    openReportsPostUser,
    promotionReview,
    promoStats,
    activeRestrictions,
    overduePromotions,
    activePromotions,
    newPosts,
    completed,
    adminCompletedNoTime,
    reportsReceivedPostUser,
    reportsProcessedPostUser,
    chatsStarted,
    promotionsStarted,
    promotionsEnded,
    adminActions,
  ] = await Promise.all([
    // D-1: 마켓 신고 범위(거래글·회원) — 거래 신고 목록과 같은 함수 (`trade-report-scope.ts`). 거래 채팅은 아래에서 더한다.
    headCount(applyTradeReportScopeFilter(applyTradeReportTabFilter(head("reports"), "open")), errors, "open_reports"),
    headCount(head("point_promotion_orders").eq("domain", "trade").eq("order_status", "pending_review"), errors, "promo_review"),
    promoStatsReq,
    headCount(
      head("sanctions")
        .eq("scope", "trade")
        .eq("sanction_type", "trade_restriction")
        .is("revoked_at", null)
        .or(`end_at.is.null,end_at.gt.${nowIso}`),
      errors,
      "active_restrictions"
    ),
    headCount(
      head("point_promotion_orders").eq("domain", "trade").eq("order_status", "active").lt("end_at", nowIso),
      errors,
      "overdue_promotions"
    ),
    headCount(
      head("point_promotion_orders")
        .eq("domain", "trade")
        .eq("order_status", "active")
        .lte("start_at", nowIso)
        .gt("end_at", nowIso),
      errors,
      "active_promotions"
    ),
    ctxRes.ok
      ? countTradePosts(sb, "all", { fromIso: period.fromIso, toIso: period.toIso }, ctxRes.ctx)
      : Promise.resolve(null),
    // 거래 완료 = 판매자 완료 처리 시각 (product_chats.seller_completed_at). 완료 시각을 만들지 않는다.
    headCount(range(head("product_chats").not("seller_completed_at", "is", null), "seller_completed_at"), errors, "completed"),
    // 판매자 완료 절차 없이 관리자가 완료로 정정한 건 — 완료 시각 없음, 따로 센다
    headCount(range(head("audit_logs").eq("action", "trade_post.force_complete"), "created_at"), errors, "admin_completed"),
    headCount(range(applyTradeReportScopeFilter(head("reports")), "created_at"), errors, "reports_received"),
    headCount(
      range(applyTradeReportScopeFilter(head("reports")).not("resolved_at", "is", null), "resolved_at"),
      errors,
      "reports_processed"
    ),
    headCount(range(head("chat_rooms").eq("room_type", "item_trade"), "created_at"), errors, "chats_started"),
    headCount(range(head("point_promotion_orders").eq("domain", "trade").not("start_at", "is", null).not("order_status", "in", "(pending_review,rejected,cancelled)"), "start_at"), errors, "promo_started"),
    headCount(range(head("point_promotion_orders").eq("domain", "trade").not("ended_at", "is", null), "ended_at"), errors, "promo_ended"),
    headCount(range(head("audit_logs").in("target_type", [...TRADE_AUDIT_TARGET_TYPES]), "created_at"), errors, "admin_actions"),
  ]);
  const [openChat, chatPeriod] = await Promise.all([openChatReq, chatPeriodReq]);
  const receivedChat = chatPeriod.received;
  const sumOrNull = (a: number | null, b: number | null): number | null => (a == null || b == null ? null : a + b);
  const openReports = sumOrNull(openReportsPostUser, openChat);
  const reportsReceived = sumOrNull(reportsReceivedPostUser, receivedChat);
  const reportsProcessed = sumOrNull(reportsProcessedPostUser, chatPeriod.processed);

  // 거래 문의(처리 대기·기간 접수) · 홍보 포인트 사용·환급 — RPC 한 번 (전체 데이터 기준).
  // 요약 모드는 원장 합계를 생략(p_with_points=false → null). RPC 실패는 null + errors (0 과 구분).
  const openSupport = promoStats ? statNum(promoStats.open_support) : null;
  const supportReceived = promoStats ? statNum(promoStats.support_received) : null;
  const promotionPointsUsed = promoStats && !summaryOnly ? statNum(promoStats.points_used) : null;
  const promotionPointsRefunded = promoStats && !summaryOnly ? statNum(promoStats.points_refunded) : null;

  // 기간 내 신규 글 — 카테고리·지역 분포 (DB 집계 · 상위 10). 행 상한 없음 — 실패만 null + errors.
  //   카테고리 = admin_trade_category_stats · 지역 = admin_trade_region_stats (거래 지역 화면과 같은 지역 판정)
  let byCategory: TradeOverview["byCategory"] = null;
  let byRegion: TradeOverview["byRegion"] = null;
  if (!summaryOnly) {
    const [catRes, regionRes] = await Promise.all([
      s.rpc("admin_trade_category_stats", { p_from: period.fromIso, p_to: period.toIso, p_limit: 10 }),
      s.rpc("admin_trade_region_stats", { p_from: period.fromIso, p_to: period.toIso, p_limit: 10, p_offset: 0 }),
    ]);
    if (catRes.error) errors.push(`distribution_category:${catRes.error.message}`);
    else {
      const rows = (((catRes.data ?? {}) as { rows?: unknown[] }).rows ?? []) as {
        id: string | null;
        name: string | null;
        count: number;
      }[];
      byCategory = rows.map((r) => ({
        id: r.id ?? null,
        name: r.id
          ? (r.name ?? translate("ko", "admin_trade_metrics_unknown_category"))
          : translate("ko", "admin_trade_metrics_no_category"),
        count: Number(r.count) || 0,
      }));
    }
    const region = (regionRes.data ?? {}) as { ok?: boolean; error?: string; rows?: unknown[] };
    if (regionRes.error || region.ok === false) {
      errors.push(`distribution_region:${regionRes.error?.message ?? region.error ?? "error"}`);
    } else {
      byRegion = ((region.rows ?? []) as { lgu_id: string | null; name: string; posts: number }[]).map((r) => ({
        lguId: r.lgu_id ?? null,
        name: r.name,
        count: Number(r.posts) || 0,
      }));
    }
  }

  let recentActions: TradeOverview["recentActions"] = null;
  if (!summaryOnly) {
    const { data, error } = await s
      .from("audit_logs")
      .select("id, created_at, action, target_type, target_id, actor_id")
      .in("target_type", [...TRADE_AUDIT_TARGET_TYPES])
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) errors.push(`recent_actions:${error.message}`);
    else
      recentActions = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        at: String(r.created_at),
        action: String(r.action ?? ""),
        targetType: String(r.target_type ?? ""),
        targetId: String(r.target_id ?? ""),
        actorId: r.actor_id ? String(r.actor_id) : null,
      }));
  }

  const market = summaryOnly
    ? null
    : await loadTradeMarketOverview(sb, { range, head }, errors, ctxRes.ok ? ctxRes.ctx : null, {
        openChat,
        receivedChat,
      });

  return {
    period,
    pending: { openReports, promotionReview, openSupport, activeRestrictions, overduePromotions },
    current: { ...(Object.fromEntries(postCounts) as Record<TradePostTab, number | null>), activePromotions },
    inPeriod: {
      newPosts,
      completed,
      adminCompletedNoTime,
      reportsReceived,
      reportsProcessed,
      chatsStarted,
      promotionsStarted,
      promotionsEnded,
      promotionPointsUsed,
      promotionPointsRefunded,
      supportReceived,
      adminActions,
    },
    byCategory,
    byRegion,
    recentActions,
    market,
    errors,
  };
}

/** 탈퇴 회원 판매자 id 를 나눠 거는 크기 (주소 길이) */
const WITHDRAWN_CHUNK = 150;

async function loadTradeMarketOverview(
  sb: SupabaseClient,
  helpers: { range: (q: Q, col: string) => Q; head: (table: string) => Q },
  errors: string[],
  /** 게시물 탭 건수와 같은 사전 조회(탈퇴 회원·활성 주제·판매완료 노출 기간) — 다시 읽지 않는다 */
  postsCtx: TradePostsContext | null,
  /** 거래 채팅 신고 (처리 대기 · 기간 접수) — loadTradeOverview 가 1번 읽은 값 */
  chatReports: { openChat: number | null; receivedChat: number | null }
): Promise<TradeMarketOverview> {
  const { range, head } = helpers;
  const s = sb as Q;
  const visible = (q: Q): Q => q.eq("moderation_state", "visible").eq("owner_state", "none");

  const withdrawnTitles: string[] = [];
  const withdrawnVisibleReq = (async (): Promise<number | null> => {
    const ids = postsCtx?.withdrawnSellerIds ? { ok: true as const, ids: postsCtx.withdrawnSellerIds } : await loadTradeWithdrawnSellerIds(sb);
    if (!ids.ok) {
      errors.push(`withdrawn_sellers:${ids.error}`);
      return null;
    }
    if (ids.ids.length > 0) {
      const { data, error } = await visible(s.from("posts").select("title"))
        .in("user_id", ids.ids.slice(0, WITHDRAWN_CHUNK))
        .order("created_at", { ascending: false })
        .limit(3);
      if (error) errors.push(`withdrawn_titles:${error.message}`);
      else for (const r of (data ?? []) as { title: string | null }[]) if (r.title) withdrawnTitles.push(String(r.title));
    }
    let sum = 0;
    for (let i = 0; i < ids.ids.length; i += WITHDRAWN_CHUNK) {
      const n = await headCount(
        visible(head("posts")).in("user_id", ids.ids.slice(i, i + WITHDRAWN_CHUNK)),
        errors,
        "withdrawn_visible"
      );
      if (n === null) return null;
      sum += n;
    }
    return sum;
  })();

  // 「앱 노출 판매완료」 = 게시물 목록 「앱 노출」 탭과 같은 식(사용자 앱 `trade_list_page`) 중 판매완료 글 (재검토 9)
  const soldVisibleReq = (async (): Promise<{ count: number | null; days: number | null; allShown: number | null }> => {
    const w = await resolveTradeSoldVisibleWindow();
    // 활성 주제를 모르면 앱 노출 여부도 모른다 — 0 으로 쓰지 않고 「확인 불가」(null)
    if (!postsCtx) return { count: null, days: w.soldAtReady ? w.days : null, allShown: null };
    // 「기간 지나 앱 목록 밖」의 빼기 기준 = 앱 노출 식에서 판매완료 기간만 뺀 것(활성 주제·삭제 아님 포함 — 재검토 2-6)
    const allGroups = buildTradeAppVisibleAndGroups(postsCtx.activeTradeCategoryIds, "1970-01-01T00:00:00.000Z");
    let allQ = visible(head("posts")).eq("status", "sold");
    if (allGroups) applyPostgrestAndGroup(allQ, `(${allGroups.join(",")})`);
    else allQ = allQ.eq("id", "00000000-0000-0000-0000-000000000000");
    const allShown = await headCount(allQ, errors, "shown_sold_all");
    const groups = buildTradeAppVisibleAndGroups(postsCtx.activeTradeCategoryIds, w.soldAtReady ? w.sinceIso : null);
    if (!groups) return { count: 0, days: w.soldAtReady ? w.days : null, allShown };
    const q = visible(head("posts")).eq("status", "sold");
    applyPostgrestAndGroup(q, `(${groups.join(",")})`);
    return { count: await headCount(q, errors, "app_visible_sold"), days: w.soldAtReady ? w.days : null, allShown };
  })();

  const disputeTitlesReq = (async (): Promise<string[]> => {
    const { data, error } = await s
      .from("product_chats")
      .select("post_id")
      .in("trade_flow_status", [...TRADE_DEAL_TAB_FLOW_STATUSES.dispute])
      .order("updated_at", { ascending: true })
      .limit(3);
    if (error) {
      errors.push(`dispute_titles:${error.message}`);
      return [];
    }
    const postIds = [...new Set(((data ?? []) as { post_id: string | null }[]).map((r) => r.post_id).filter(Boolean) as string[])];
    if (postIds.length === 0) return [];
    const { data: posts, error: pErr } = await s.from("posts").select("id, title").in("id", postIds);
    if (pErr) {
      errors.push(`dispute_titles:${pErr.message}`);
      return [];
    }
    const byId = new Map(((posts ?? []) as { id: string; title: string | null }[]).map((p) => [p.id, String(p.title ?? "")]));
    return postIds.map((id) => byId.get(id) ?? "").filter(Boolean);
  })();

  const inactiveCatsReq = (async (): Promise<string[] | null> => {
    const { data, error } = await s.from("categories").select("name").eq("type", "trade").eq("is_active", false);
    if (error) {
      errors.push(`inactive_categories:${error.message}`);
      return null;
    }
    return ((data ?? []) as { name: string | null }[]).map((r) => String(r.name ?? "").trim()).filter(Boolean);
  })();

  const [disputes, withdrawnVisible, openAppeals, soldVisible, ownerDeletedAlsoAdminDeleted, inactiveCategoryNames, completed, soldNoBuyer, newChats, disputeTitles] =
    await Promise.all([
      headCount(head("product_chats").in("trade_flow_status", [...TRADE_DEAL_TAB_FLOW_STATUSES.dispute]), errors, "deal_disputes"),
      withdrawnVisibleReq,
      headCount(
        applySupportCaseTabFilter(head("support_cases"), "ACTIONABLE")
          .or(supportTradeScopeOrFilter())
          .or(supportTradeAppealOrFilter()),
        errors,
        "open_appeals"
      ),
      soldVisibleReq,
      headCount(
        head("posts").eq("owner_state", "owner_deleted").eq("moderation_state", "admin_deleted"),
        errors,
        "owner_admin_deleted_overlap"
      ),
      inactiveCatsReq,
      headCount(head("product_chats").in("trade_flow_status", [...TRADE_DEAL_TAB_FLOW_STATUSES.completed]), errors, "deal_completed"),
      headCount(head("posts").eq("seller_listing_state", "completed").is("sold_buyer_id", null), errors, "sold_no_buyer"),
      headCount(range(head("product_chats"), "created_at"), errors, "deal_new_chats"),
      disputeTitlesReq,
    ]);
  const { openChat, receivedChat } = chatReports;
  const [openPost, openUser, receivedPost, receivedUser] = await Promise.all([
    headCount(applyTradeReportScopeFilter(applyTradeReportTabFilter(head("reports"), "open"), "post"), errors, "open_reports_post"),
    headCount(applyTradeReportScopeFilter(applyTradeReportTabFilter(head("reports"), "open"), "user"), errors, "open_reports_user"),
    headCount(range(applyTradeReportScopeFilter(head("reports"), "post"), "created_at"), errors, "reports_received_post"),
    headCount(range(applyTradeReportScopeFilter(head("reports"), "user"), "created_at"), errors, "reports_received_user"),
  ]);

  return {
    pending: { disputes, withdrawnVisible, openAppeals, disputeTitles, withdrawnVisibleTitles: withdrawnTitles },
    posts: {
      appVisibleSold: soldVisible.count,
      shownSoldAll: soldVisible.allShown,
      soldVisibleDays: soldVisible.days,
      ownerDeletedAlsoAdminDeleted,
      inactiveCategoryNames,
    },
    deals: { completed, soldNoBuyer, newChats },
    reportScopes: { openPost, openUser, openChat, receivedPost, receivedUser, receivedChat },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

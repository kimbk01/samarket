/**
 * Member Control Center — Trade tab.
 * Authority: posts.user_id + seller_listing_state; product_chats seller_id/buyer_id metadata.
 * DO NOT: chat body, guessed joins, hardcoded 0 display SSOT.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { asCount, asLatest, loadTitlesById, type OverviewMetric } from "@/lib/admin-users/member-tab-query";
import { buildTradeAppVisibleAndGroups } from "@/lib/admin/trade-admin/trade-posts-query";
import { resolveTradeSoldVisibleWindow } from "@/lib/trade/marketplace/sold-visible-window.server";
import { TRADE_DEAL_TAB_FLOW_STATUSES } from "@/lib/admin/trade-admin/trade-deal-status";
import { applyPostgrestAndGroup } from "@/lib/posts/apply-postgrest-and-group";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/**
 * 구역: listings 판매글 · buyer 구매 문의(거래 채팅) · bought 구매 완료 · reviews 후기(받은·쓴).
 * bought·reviews = 마켓 판매자·구매자 상세 재감사 v2 U-2 (docs/audit/admin-trade-market-audit-2026-12-02.md).
 * 최종 감사 D7: 구매 완료 = `product_chats` buyer_id = 회원 · 거래 상태가 거래 내역 「완료」 탭(`TRADE_DEAL_TAB_FLOW_STATUSES.completed`)
 *   — 분쟁 거래는 구매 완료가 아니다. D8: 앱 노출 = 게시물 목록 「앱 노출」과 같은 식(`buildTradeAppVisibleAndGroups`).
 */

/** 구매 완료 = 거래 내역 「완료」 탭과 같은 상태 (단일 정의 import) */
const BOUGHT_FLOWS = [...TRADE_DEAL_TAB_FLOW_STATUSES.completed];
export type MemberTradeSection = "listings" | "buyer" | "bought" | "reviews";

export type MemberTradeSummary = {
  listings: OverviewMetric<number>;
  /** 판매글 중 앱 노출 — 게시물 목록 「앱 노출」 탭과 같은 식(노출·숨김 아님·삭제 아님·활성 주제·판매완료 노출 기간, D8) */
  visibleListings: OverviewMetric<number>;
  /** 판매글 중 관리자 숨김 (moderation_state = admin_hidden) */
  adminHiddenListings: OverviewMetric<number>;
  /** 구매 완료 = 이 회원이 구매자인 거래 중 확정·후기 완료 (product_chats, D7) */
  bought: OverviewMetric<number>;
  /** 받은 후기 (transaction_reviews.reviewee_id) */
  reviewsReceived: OverviewMetric<number>;
  /** 쓴 후기 (transaction_reviews.reviewer_id) */
  reviewsWritten: OverviewMetric<number>;
  selling: OverviewMetric<number>;
  reserved: OverviewMetric<number>;
  completed: OverviewMetric<number>;
  buyerChats: OverviewMetric<number>;
  tradeChats: OverviewMetric<number>;
  lastListingAt: OverviewMetric<string | null>;
};

export type MemberTradeListingRow = {
  id: string;
  title: string;
  status: string;
  listingState: string;
  price: number | null;
  /** 글 가격 통화 (meta.currency) — 없으면 null */
  currency: string | null;
  /** 관리자 노출 (visible · admin_hidden · admin_deleted) */
  moderationState: string;
  /** 판매자 노출 (none · owner_hidden · owner_deleted) */
  ownerState: string;
  /** 가격 없는 부동산·렌터카·일자리 글의 주제별 가격 표시용 (재감사 v2 U-3) */
  isFreeShare: boolean;
  meta: Record<string, unknown> | null;
  tradeType: string | null;
  createdAt: string;
  updatedAt: string | null;
};

export type MemberTradeBoughtRow = {
  /** 거래(product_chats) id */
  id: string;
  postId: string;
  title: string;
  sellerId: string;
  sellerLabel: string | null;
  /** 구매 확정 시각 (buyer_confirmed_at) */
  soldAt: string | null;
  tradeFlowStatus: string;
  /** 이 회원(구매자)이 이 거래에 쓴 후기 id — 없으면 null */
  reviewId: string | null;
};

export type MemberTradeReviewRow = {
  id: string;
  /** received = 이 회원이 받은 후기 · written = 이 회원이 쓴 후기 */
  direction: "received" | "written";
  postId: string;
  postTitle: string;
  counterpartId: string;
  counterpartLabel: string | null;
  publicReviewType: string;
  hiddenByAdmin: boolean;
  disputed: boolean;
  createdAt: string;
};

export type MemberTradeBuyerRow = {
  id: string;
  postId: string;
  postTitle: string;
  tradeFlowStatus: string;
  roomId: string | null;
  sellerId: string;
};

export type MemberTradeTabPayload = {
  summary: MemberTradeSummary;
  section: MemberTradeSection;
  page: number;
  pageSize: number;
  total: OverviewMetric<number>;
  listings: MemberTradeListingRow[];
  buyer: MemberTradeBuyerRow[];
  bought: MemberTradeBoughtRow[];
  reviews: MemberTradeReviewRow[];
};

async function loadProfileLabels(sb: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const map = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await sb.from("profiles").select("id, nickname, username").in("id", unique.slice(i, i + 200));
    if (error) break;
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const label = str(row, "nickname") || str(row, "username");
      if (label) map.set(str(row, "id"), label);
    }
  }
  return map;
}

function str(row: Record<string, unknown>, key: string): string {
  return String(row[key] ?? "").trim();
}

/** 요약·구역 합계가 같은 조건을 쓰도록 건수 조회를 한 곳에 둔다 */
function countQueries(sb: SupabaseClient, uid: string) {
  const posts = () => sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid);
  return {
    listings: () => asCount(posts()),
    buyerChats: () => asCount(sb.from("product_chats").select("id", { count: "exact", head: true }).eq("buyer_id", uid)),
    bought: () =>
      asCount(
        sb.from("product_chats").select("id", { count: "exact", head: true }).eq("buyer_id", uid).in("trade_flow_status", BOUGHT_FLOWS),
      ),
    reviewsReceived: () => asCount(sb.from("transaction_reviews").select("id", { count: "exact", head: true }).eq("reviewee_id", uid)),
    reviewsWritten: () => asCount(sb.from("transaction_reviews").select("id", { count: "exact", head: true }).eq("reviewer_id", uid)),
  };
}

/** D8: 게시물 목록 「앱 노출」과 같은 식 — 활성 거래 주제·판매완료 노출 기간이 필요하다 */
async function countVisibleListings(sb: SupabaseClient, uid: string): Promise<OverviewMetric<number>> {
  const [catsRes, soldWindow] = await Promise.all([
    sb.from("categories").select("id, is_active").eq("type", "trade"),
    resolveTradeSoldVisibleWindow().catch(() => null),
  ]);
  if (catsRes.error) return { ok: false, error: dbErrorCode("categories_failed", "[member-trade-tab]", catsRes.error) };
  const active = ((catsRes.data ?? []) as { id: string; is_active: boolean | null }[])
    .filter((c) => c.is_active !== false)
    .map((c) => c.id);
  const groups = buildTradeAppVisibleAndGroups(active, soldWindow?.sinceIso ?? null);
  if (!groups) return { ok: true, value: 0 };
  const q = sb
    .from("posts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid)
    .eq("moderation_state", "visible")
    .eq("owner_state", "none");
  // PostgREST and 그룹 — 빌더의 url 은 protected 라 게시물 목록(trade-posts-query)과 같이 넓혀 넘긴다
  applyPostgrestAndGroup(q as unknown as { url: URL }, `(${groups.join(",")})`);
  return asCount(q);
}

async function loadSummary(sb: SupabaseClient, uid: string): Promise<MemberTradeSummary> {
  const c = countQueries(sb, uid);
  const [
    listings,
    selling,
    reserved,
    completed,
    buyerChats,
    sellerChats,
    lastListingAt,
    visibleListings,
    adminHiddenListings,
    bought,
    reviewsReceived,
    reviewsWritten,
  ] = await Promise.all([
    c.listings(),
    asCount(
      sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("seller_listing_state", "inquiry"),
    ),
    asCount(
      sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("seller_listing_state", "reserved"),
    ),
    asCount(
      sb
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid)
        .or("seller_listing_state.eq.completed,status.eq.sold"),
    ),
    c.buyerChats(),
    asCount(sb.from("product_chats").select("id", { count: "exact", head: true }).eq("seller_id", uid)),
    asLatest(
      sb.from("posts").select("created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(1),
      "created_at",
    ),
    countVisibleListings(sb, uid),
    asCount(
      sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("moderation_state", "admin_hidden"),
    ),
    c.bought(),
    c.reviewsReceived(),
    c.reviewsWritten(),
  ]);

  const tradeChats: OverviewMetric<number> =
    buyerChats.ok && sellerChats.ok
      ? { ok: true, value: buyerChats.value + sellerChats.value }
      : {
          ok: false,
          error: !buyerChats.ok ? buyerChats.error : !sellerChats.ok ? sellerChats.error : "count_failed",
        };

  return {
    listings,
    visibleListings,
    adminHiddenListings,
    bought,
    reviewsReceived,
    reviewsWritten,
    selling,
    reserved,
    completed,
    buyerChats,
    tradeChats,
    lastListingAt,
  };
}

function sumMetrics(a: OverviewMetric<number>, b: OverviewMetric<number>): OverviewMetric<number> {
  if (a.ok && b.ok) return { ok: true, value: a.value + b.value };
  return { ok: false, error: !a.ok ? a.error : !b.ok ? b.error : "count_failed" };
}

/** 요약 없이 구역 합계만 (쪽 이동 — 요약 12개 건수를 다시 세지 않는다) */
async function loadSectionTotal(sb: SupabaseClient, uid: string, section: MemberTradeSection): Promise<OverviewMetric<number>> {
  const c = countQueries(sb, uid);
  if (section === "listings") return c.listings();
  if (section === "bought") return c.bought();
  if (section === "buyer") return c.buyerChats();
  const [received, written] = await Promise.all([c.reviewsReceived(), c.reviewsWritten()]);
  return sumMetrics(received, written);
}

/**
 * summary 모드: full(기본 — 요약 + 구역) · skip(구역만, 요약 null) · only(요약만, 구역 행 없음).
 * 회원 상세는 요약을 한 번만(only) 읽고, 탭·쪽 이동은 skip 으로 읽는다.
 */
export type MemberTradeSummaryMode = "full" | "skip" | "only";

export type MemberTradeTabResult =
  | MemberTradeTabPayload
  | (Omit<MemberTradeTabPayload, "summary"> & { summary: null });

export async function loadMemberTradeTab(
  sb: SupabaseClient,
  userId: string,
  opts: { section: MemberTradeSection; page: number; pageSize: number; from: number; to: number; summary?: MemberTradeSummaryMode },
): Promise<MemberTradeTabResult> {
  const uid = userId.trim();
  const mode: MemberTradeSummaryMode = opts.summary ?? "full";
  const base = {
    section: opts.section,
    page: opts.page,
    pageSize: opts.pageSize,
    total: { ok: true, value: 0 } as OverviewMetric<number>,
    listings: [] as MemberTradeListingRow[],
    buyer: [] as MemberTradeBuyerRow[],
    bought: [] as MemberTradeBoughtRow[],
    reviews: [] as MemberTradeReviewRow[],
  };
  if (mode === "only") {
    const summary = await loadSummary(sb, uid);
    return { ...base, summary };
  }
  const [summary, sectionTotal] = await Promise.all([
    mode === "full" ? loadSummary(sb, uid) : Promise.resolve(null),
    mode === "skip" ? loadSectionTotal(sb, uid, opts.section) : Promise.resolve(null),
  ]);
  const totalOf = (fromSummary: (s: MemberTradeSummary) => OverviewMetric<number>): OverviewMetric<number> =>
    summary ? fromSummary(summary) : (sectionTotal ?? { ok: false, error: "count_failed" });
  const empty = summary ? { ...base, summary } : { ...base, summary: null };

  if (opts.section === "listings") {
    const { data, error } = await sb
      .from("posts")
      .select(
        "id, title, status, seller_listing_state, moderation_state, owner_state, price, is_free_share, trade_type, meta, created_at, updated_at, meta_currency:meta->>currency",
      )
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .range(opts.from, opts.to);
    if (error) return { ...empty, total: { ok: false, error: dbErrorCode("load_failed", "[member-trade-tab]", error) } };
    return {
      ...empty,
      total: totalOf((x) => x.listings),
      listings: ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        id: str(row, "id"),
        title: str(row, "title"),
        status: str(row, "status"),
        listingState: str(row, "seller_listing_state"),
        price: row.price == null || row.price === "" ? null : Number(row.price),
        currency: str(row, "meta_currency") || null,
        moderationState: str(row, "moderation_state") || "visible",
        ownerState: str(row, "owner_state") || "none",
        isFreeShare: row.is_free_share === true,
        meta: row.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : null,
        tradeType: str(row, "trade_type") || null,
        createdAt: str(row, "created_at"),
        updatedAt: str(row, "updated_at") || null,
      })),
    };
  }

  if (opts.section === "bought") {
    const { data, error } = await sb
      .from("product_chats")
      .select("id, post_id, seller_id, trade_flow_status, buyer_confirmed_at")
      .eq("buyer_id", uid)
      .in("trade_flow_status", BOUGHT_FLOWS)
      .order("buyer_confirmed_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(opts.from, opts.to);
    if (error) return { ...empty, total: { ok: false, error: dbErrorCode("load_failed", "[member-trade-tab]", error) } };
    const rows = (data ?? []) as Record<string, unknown>[];
    const chatIds = rows.map((row) => str(row, "id"));
    const [titles, labels, reviewsRes] = await Promise.all([
      loadTitlesById(
        sb,
        "posts",
        rows.map((row) => str(row, "post_id")),
      ),
      loadProfileLabels(
        sb,
        rows.map((row) => str(row, "seller_id")),
      ),
      chatIds.length
        ? sb.from("transaction_reviews").select("id, room_id").eq("reviewer_id", uid).in("room_id", chatIds)
        : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    ]);
    const reviewByChat = new Map<string, string>();
    for (const r of (reviewsRes.data ?? []) as Record<string, unknown>[]) {
      if (!reviewByChat.has(str(r, "room_id"))) reviewByChat.set(str(r, "room_id"), str(r, "id"));
    }
    return {
      ...empty,
      total: totalOf((x) => x.bought),
      bought: rows.map((row) => {
        const id = str(row, "id");
        const postId = str(row, "post_id");
        const sellerId = str(row, "seller_id");
        return {
          id,
          postId,
          title: titles.get(postId) ?? "",
          sellerId,
          sellerLabel: labels.get(sellerId) ?? null,
          soldAt: str(row, "buyer_confirmed_at") || null,
          tradeFlowStatus: str(row, "trade_flow_status"),
          reviewId: reviewByChat.get(id) ?? null,
        };
      }),
    };
  }

  if (opts.section === "reviews") {
    const { data, error } = await sb
      .from("transaction_reviews")
      .select("id, product_id, reviewer_id, reviewee_id, public_review_type, is_hidden_by_admin, disputed_at, created_at")
      .or(`reviewee_id.eq.${uid},reviewer_id.eq.${uid}`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(opts.from, opts.to);
    if (error) return { ...empty, total: { ok: false, error: dbErrorCode("load_failed", "[member-trade-tab]", error) } };
    const rows = (data ?? []) as Record<string, unknown>[];
    const counterpart = (row: Record<string, unknown>) =>
      str(row, "reviewee_id") === uid ? str(row, "reviewer_id") : str(row, "reviewee_id");
    const [titles, labels] = await Promise.all([
      loadTitlesById(
        sb,
        "posts",
        rows.map((row) => str(row, "product_id")),
      ),
      loadProfileLabels(sb, rows.map(counterpart)),
    ]);
    return {
      ...empty,
      // 받은 후기와 쓴 후기 합 (자기 자신에게 쓴 후기는 없음 — 둘이 겹치지 않음)
      total: totalOf((x) => sumMetrics(x.reviewsReceived, x.reviewsWritten)),
      reviews: rows.map((row) => {
        const postId = str(row, "product_id");
        const other = counterpart(row);
        const direction: MemberTradeReviewRow["direction"] = str(row, "reviewee_id") === uid ? "received" : "written";
        return {
          id: str(row, "id"),
          direction,
          postId,
          postTitle: titles.get(postId) ?? "",
          counterpartId: other,
          counterpartLabel: labels.get(other) ?? null,
          publicReviewType: str(row, "public_review_type"),
          hiddenByAdmin: row.is_hidden_by_admin === true,
          disputed: Boolean(str(row, "disputed_at")),
          createdAt: str(row, "created_at"),
        };
      }),
    };
  }

  const { data, error } = await sb
    .from("product_chats")
    .select("id, post_id, seller_id, buyer_id, trade_flow_status, community_messenger_room_id")
    .eq("buyer_id", uid)
    .order("id", { ascending: false })
    .range(opts.from, opts.to);
  if (error) return { ...empty, total: { ok: false, error: dbErrorCode("load_failed", "[member-trade-tab]", error) } };
  const rows = (data ?? []) as Record<string, unknown>[];
  const titles = await loadTitlesById(
    sb,
    "posts",
    rows.map((row) => str(row, "post_id")),
  );
  return {
    ...empty,
    total: totalOf((x) => x.buyerChats),
    buyer: rows.map((row) => {
      const postId = str(row, "post_id");
      return {
        id: str(row, "id"),
        postId,
        postTitle: titles.get(postId) ?? "",
        tradeFlowStatus: str(row, "trade_flow_status"),
        roomId: str(row, "community_messenger_room_id") || null,
        sellerId: str(row, "seller_id"),
      };
    }),
  };
}

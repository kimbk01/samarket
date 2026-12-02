/**
 * Member Control Center — Trade tab.
 * Authority: posts.user_id + seller_listing_state; product_chats seller_id/buyer_id metadata.
 * DO NOT: chat body, guessed joins, hardcoded 0 display SSOT.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { asCount, asLatest, loadTitlesById, type OverviewMetric } from "@/lib/admin-users/member-tab-query";

/**
 * 구역: listings 판매글 · buyer 구매 문의(거래 채팅) · bought 구매 완료(posts.sold_buyer_id) · reviews 후기(받은·쓴).
 * bought·reviews = 마켓 판매자·구매자 상세 재감사 v2 U-2 (docs/audit/admin-trade-market-audit-2026-12-02.md).
 */
export type MemberTradeSection = "listings" | "buyer" | "bought" | "reviews";

export type MemberTradeSummary = {
  listings: OverviewMetric<number>;
  /** 판매글 중 앱 노출(관리자 노출 + 판매자 숨김·삭제 없음) — 관리자 목록 「판매중」 탭과 같은 노출 기준 (U-1) */
  visibleListings: OverviewMetric<number>;
  /** 판매글 중 관리자 숨김 (moderation_state = admin_hidden) */
  adminHiddenListings: OverviewMetric<number>;
  /** 구매 완료 = 이 회원이 구매자로 확정된 글 (posts.sold_buyer_id) */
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
  id: string;
  title: string;
  sellerId: string;
  sellerLabel: string | null;
  soldAt: string | null;
  /** 이 회원(구매자)이 이 글에 쓴 후기 id — 없으면 null */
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

async function loadSummary(sb: SupabaseClient, uid: string): Promise<MemberTradeSummary> {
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
    asCount(sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid)),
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
    asCount(sb.from("product_chats").select("id", { count: "exact", head: true }).eq("buyer_id", uid)),
    asCount(sb.from("product_chats").select("id", { count: "exact", head: true }).eq("seller_id", uid)),
    asLatest(
      sb.from("posts").select("created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(1),
      "created_at",
    ),
    asCount(
      sb
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid)
        .eq("moderation_state", "visible")
        .eq("owner_state", "none"),
    ),
    asCount(
      sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("moderation_state", "admin_hidden"),
    ),
    asCount(sb.from("posts").select("id", { count: "exact", head: true }).eq("sold_buyer_id", uid)),
    asCount(sb.from("transaction_reviews").select("id", { count: "exact", head: true }).eq("reviewee_id", uid)),
    asCount(sb.from("transaction_reviews").select("id", { count: "exact", head: true }).eq("reviewer_id", uid)),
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

export async function loadMemberTradeTab(
  sb: SupabaseClient,
  userId: string,
  opts: { section: MemberTradeSection; page: number; pageSize: number; from: number; to: number },
): Promise<MemberTradeTabPayload> {
  const uid = userId.trim();
  const summary = await loadSummary(sb, uid);
  const empty: MemberTradeTabPayload = {
    summary,
    section: opts.section,
    page: opts.page,
    pageSize: opts.pageSize,
    total: { ok: true, value: 0 },
    listings: [],
    buyer: [],
    bought: [],
    reviews: [],
  };

  if (opts.section === "listings") {
    const { data, error } = await sb
      .from("posts")
      .select(
        "id, title, status, seller_listing_state, moderation_state, owner_state, price, is_free_share, trade_type, meta, created_at, updated_at, meta_currency:meta->>currency",
      )
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .range(opts.from, opts.to);
    if (error) return { ...empty, total: { ok: false, error: error.message } };
    return {
      ...empty,
      total: summary.listings,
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
      .from("posts")
      .select("id, title, user_id, sold_at")
      .eq("sold_buyer_id", uid)
      .order("sold_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(opts.from, opts.to);
    if (error) return { ...empty, total: { ok: false, error: error.message } };
    const rows = (data ?? []) as Record<string, unknown>[];
    const postIds = rows.map((row) => str(row, "id"));
    const [labels, reviewsRes] = await Promise.all([
      loadProfileLabels(
        sb,
        rows.map((row) => str(row, "user_id")),
      ),
      postIds.length
        ? sb.from("transaction_reviews").select("id, product_id").eq("reviewer_id", uid).in("product_id", postIds)
        : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    ]);
    const reviewByPost = new Map<string, string>();
    for (const r of (reviewsRes.data ?? []) as Record<string, unknown>[]) {
      if (!reviewByPost.has(str(r, "product_id"))) reviewByPost.set(str(r, "product_id"), str(r, "id"));
    }
    return {
      ...empty,
      total: summary.bought,
      bought: rows.map((row) => {
        const id = str(row, "id");
        const sellerId = str(row, "user_id");
        return {
          id,
          title: str(row, "title"),
          sellerId,
          sellerLabel: labels.get(sellerId) ?? null,
          soldAt: str(row, "sold_at") || null,
          reviewId: reviewByPost.get(id) ?? null,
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
    if (error) return { ...empty, total: { ok: false, error: error.message } };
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
      total: sumMetrics(summary.reviewsReceived, summary.reviewsWritten),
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
  if (error) return { ...empty, total: { ok: false, error: error.message } };
  const rows = (data ?? []) as Record<string, unknown>[];
  const titles = await loadTitlesById(
    sb,
    "posts",
    rows.map((row) => str(row, "post_id")),
  );
  return {
    ...empty,
    total: summary.buyerChats,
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

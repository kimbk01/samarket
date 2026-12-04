/**
 * 거래 게시물 관리자 조회 SSOT (설계 v2 §C-2 · §E-5 · §F-1-0).
 * 목록 · 탭 건수 · 대시보드 지표가 모두 이 파일의 같은 조건 함수를 쓴다 → 숫자와 목록이 일치한다.
 *
 * - 범위 = posts 전체 행 (type 조건 없음 — D-01). 서비스 롤로 `posts` 를 직접 읽는다 (노출 컬럼 포함).
 * - 「앱 노출」 = 사용자 앱 거래 목록(DB 함수 `trade_list_page` · 구간 조회 `tradeSoldVisibleOrFilter`)과 같은 식
 *   (재감사 v2 D-3): 노출(관리자·판매자) · 숨김 아님 · 삭제 아님 · 활성 주제 · 판매완료면 노출 기간
 *   (`completedVisibleDays`, `resolveTradeSoldVisibleWindow`) 안. 예전에는 판매완료를 모두 뺐다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildTradePostsStatusAndTradeCategoryOnlyAndFilter } from "@/lib/posts/trade-posts-category-filter";
import { resolveTradeSoldVisibleWindow } from "@/lib/trade/marketplace/sold-visible-window.server";
import {
  parseTradePostBuyerFilter,
  TRADE_POST_DISPUTE_FLOW_STATUS,
  type TradePostBuyerFilter,
} from "@/lib/admin/trade-admin/trade-deal-status";
import { applyPostgrestAndGroup } from "@/lib/posts/apply-postgrest-and-group";
import {
  escapeAdminIlike,
  sanitizeAdminListSearch,
  isAdminListUuid,
  quotePostgrestOrValue,
} from "@/lib/admin/pagination/parse-admin-list-page";
import type { TradePostSort, TradePostTab } from "@/lib/admin/trade-admin/trade-post-tabs";
import { TRADE_REPORT_OPEN_STATUSES } from "@/lib/admin/metrics/admin-metric-filters";
import {
  communityAdminUuidOrNull,
  parseCommunityAdminPeriodFromSearch,
} from "@/lib/admin/community-admin/community-admin-period";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/** 대기 신고 상태 = 거래 신고 목록 「대기」 탭 (`admin-metric-filters` 단일 정의) */
export const TRADE_ADMIN_OPEN_REPORT_STATUSES = TRADE_REPORT_OPEN_STATUSES;

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
type Q = any;

export type TradePostsFilter = {
  q?: string;
  sellerId?: string | null;
  categoryId?: string | null;
  tradeType?: "product" | "job" | null;
  lguId?: string | null;
  fromIso?: string | null;
  toIso?: string | null;
  priceMin?: number | null;
  priceMax?: number | null;
  /** 재감사 v2 B-5: 거래완료 구매자 거름 — set = 구매자 확정 · none = 구매자 없는 판매완료 · dispute = 분쟁 거래 있음(M1) (`trade-deal-status`) */
  buyer?: TradePostBuyerFilter | null;
  /** 재감사 v2 B-5: 구매자(`sold_buyer_id`) */
  buyerId?: string | null;
  /** 재감사 v2 (대시보드 「탈퇴 회원 노출 글」 카드 = 목록): shown = 관리자 노출 + 판매자 노출 글만 */
  shown?: boolean;
};

function numOrNull(v: string | null): number | null {
  if (v == null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 주소 → 목록 필터 (`/api/admin/trade/posts` 와 통합 대시보드 「판매중·거래완료·관리자 숨김」이 같은 해석을 쓴다).
 * 기간 기본값 = 전체.
 */
export function parseTradePostsFilter(
  sp: URLSearchParams
): { ok: true; filter: TradePostsFilter } | { ok: false; error: string } {
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return { ok: false, error: period.error };
  const tradeTypeRaw = (sp.get("tradeType") ?? "").trim();
  const lguRaw = (sp.get("lguId") ?? "").trim();
  return {
    ok: true,
    filter: {
      q: sp.get("q") ?? "",
      sellerId: communityAdminUuidOrNull(sp.get("sellerId")),
      categoryId: communityAdminUuidOrNull(sp.get("categoryId")),
      tradeType: tradeTypeRaw === "product" || tradeTypeRaw === "job" ? tradeTypeRaw : null,
      /** 필리핀 PSGC 또는 한국 `KR:11680` (감사 2026-11-10: `:` 가 막혀 필터가 사라짐) */
      lguId: /^[0-9A-Za-z_-]{1,40}$/.test(lguRaw) || /^KR:\d{5}$/.test(lguRaw) ? lguRaw : null,
      fromIso: period.fromIso,
      toIso: period.toIso,
      priceMin: numOrNull(sp.get("priceMin")),
      priceMax: numOrNull(sp.get("priceMax")),
      buyer: parseTradePostBuyerFilter(sp.get("buyer")),
      buyerId: communityAdminUuidOrNull(sp.get("buyerId")),
      shown: sp.get("shown") === "1",
    },
  };
}

/** 탭 조건에 필요한 사전 조회 결과 (요청마다 1회) */
export type TradePostsContext = {
  /** 활성 거래 카테고리 (사용자 앱 노출 기준) */
  activeTradeCategoryIds: string[];
  /** 전체 거래 카테고리 (비활성 포함) */
  allTradeCategoryIds: string[];
  /** lguId 필터 → 레거시 region/city 매핑 */
  legacyLguPairs: { regionId: string; cityIds: string[] }[];
  /** 거름 「분쟁」(M1)일 때만 — 분쟁 거래가 있는 글 id */
  disputePostIds?: string[];
  /** 「앱 노출」 판매완료 노출 기간 시작 시각 (D-3). 없으면 판매완료를 앱 노출에서 뺀다(예전 식) */
  soldVisibleSinceIso?: string | null;
};

/** 탈퇴 판매자 글 = DB 계산 열 (최종 감사 B1, 마이그레이션 20271202260000) — 탭 거름·목록 배지·상세가 같이 쓴다 */
export const TRADE_POST_SELLER_WITHDRAWN_COLUMN = "admin_post_seller_withdrawn";

/** 분쟁 글 id 사전 조회 상한 — 운영 분쟁 거래 1건(2026-12-02). 넘치면 오류로 돌려 잘린 목록을 보이지 않는다 */
const DISPUTE_POST_LIMIT = 1000;

/**
 * 「신고 접수」 탭 조건 = DB 계산 열 (PostgREST computed field, 마이그레이션 20270601150000).
 * 대기 신고(`TRADE_ADMIN_OPEN_REPORT_STATUSES` = 'pending','reviewing')가 걸린 거래글 — 게시물 키 product_id, 없으면 target_id.
 * 예전 「대기 신고 2000건만 먼저 읽어 id in(...)」 방식을 대체한다 (전체 신고 기준).
 */
export const TRADE_POST_HAS_OPEN_REPORT_COLUMN = "admin_trade_post_has_open_report";

export async function loadTradePostsContext(
  sb: SupabaseClient,
  opts: {
    lguId?: string | null;
    buyer?: TradePostBuyerFilter | null;
    /** false = 판매완료 노출 기간을 읽지 않는다 (「앱 노출」 탭을 세지 않는 호출부 — 메인 대시보드). 기본 true */
    soldWindow?: boolean;
  } = {}
): Promise<{ ok: true; ctx: TradePostsContext } | { ok: false; error: string }> {
  const { data: cats, error: cErr } = await sb.from("categories").select("id, is_active").eq("type", "trade");
  if (cErr) return { ok: false, error: dbErrorCode("load_failed", "[trade-posts-query]", cErr) };
  const rows = (cats ?? []) as { id: string; is_active: boolean | null }[];

  const legacyLguPairs: { regionId: string; cityIds: string[] }[] = [];
  if (opts.lguId) {
    const { data: map, error: mErr } = await sb
      .from("trade_local_area_lgu_map")
      .select("region_id, city_id")
      .eq("canonical_id", opts.lguId);
    if (mErr) return { ok: false, error: dbErrorCode("load_failed", "[trade-posts-query]", mErr) };
    const byRegion = new Map<string, string[]>();
    for (const m of (map ?? []) as { region_id: string; city_id: string }[]) {
      const arr = byRegion.get(m.region_id) ?? [];
      arr.push(m.city_id);
      byRegion.set(m.region_id, arr);
    }
    for (const [regionId, cityIds] of byRegion) legacyLguPairs.push({ regionId, cityIds });
  }

  const [soldWindow, dispute] = await Promise.all([
    opts.soldWindow === false ? Promise.resolve(null) : resolveTradeSoldVisibleWindow().catch(() => null),
    opts.buyer === "dispute" ? loadTradeDisputePostIds(sb) : Promise.resolve(null),
  ]);
  if (dispute && !dispute.ok) return { ok: false, error: dispute.error };

  return {
    ok: true,
    ctx: {
      activeTradeCategoryIds: rows.filter((r) => r.is_active !== false).map((r) => r.id),
      allTradeCategoryIds: rows.map((r) => r.id),
      legacyLguPairs,
      soldVisibleSinceIso: soldWindow?.sinceIso ?? null,
      ...(dispute?.ok ? { disputePostIds: dispute.ids } : {}),
    },
  };
}

/** 분쟁 거래(`product_chats.trade_flow_status = dispute`)가 있는 글 id — 거름 「분쟁」(M1) */
async function loadTradeDisputePostIds(
  sb: SupabaseClient
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const { data, error } = await (sb as Q)
    .from("product_chats")
    .select("post_id")
    .eq("trade_flow_status", TRADE_POST_DISPUTE_FLOW_STATUS)
    .limit(DISPUTE_POST_LIMIT + 1);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[trade-posts-query]", error) };
  const rows = (data ?? []) as { post_id: string | null }[];
  if (rows.length > DISPUTE_POST_LIMIT) return { ok: false, error: "dispute_list_too_large" };
  return { ok: true, ids: [...new Set(rows.map((r) => r.post_id).filter((x): x is string => Boolean(x)))] };
}

/**
 * 「앱 노출」 논리식 조각 (and 그룹 안에 넣는다) — 사용자 앱 `trade_list_page` 와 같은 조건:
 * `status <> 'hidden'` · (판매완료 아님 또는 `coalesce(sold_at, updated_at) >= 기간 시작`) · 삭제 아님 · 활성 주제.
 * 관리자·판매자 노출(`moderation_state`·`owner_state`)은 호출부가 eq 로 건다.
 */
export function buildTradeAppVisibleAndGroups(activeTradeCategoryIds: string[], soldVisibleSinceIso: string | null): string[] | null {
  const statusAndCategory = buildTradePostsStatusAndTradeCategoryOnlyAndFilter(
    activeTradeCategoryIds,
    "status.is.null,status.neq.hidden"
  );
  if (!statusAndCategory) return null;
  const sold = soldVisibleSinceIso
    ? `or(status.is.null,status.neq.sold,sold_at.gte.${soldVisibleSinceIso},and(sold_at.is.null,updated_at.gte.${soldVisibleSinceIso}))`
    : "or(status.is.null,status.neq.sold)";
  return [
    // "(or(status…),or(trade_category_id…))" → 바깥 괄호를 벗겨 같은 and 그룹에 넣는다
    statusAndCategory.replace(/^\(/, "").replace(/\)$/, ""),
    sold,
    "or(is_deleted.is.null,is_deleted.eq.false)",
  ];
}

const NONE_ID = "00000000-0000-0000-0000-000000000000";
const csv = (ids: string[]) => (ids.length ? ids.join(",") : NONE_ID);
const PG_SAFE = /^[A-Za-z0-9_\-.]+$/;

function applyNotHidden(q: Q): Q {
  return q.eq("moderation_state", "visible").eq("owner_state", "none");
}

/**
 * 탭 + 검색·필터 조건. 논리식(or) 은 PostgREST `and=(…)` 하나로 모은다
 * (앱 목록의 `applyPostgrestAndGroup` 과 같은 방식 — or 파라미터를 여러 개 쓰지 않는다).
 */
export function applyTradePostsWhere(q: Q, tab: TradePostTab, f: TradePostsFilter, ctx: TradePostsContext): Q {
  let b = q;
  const groups: string[] = [];

  switch (tab) {
    case "all":
      break;
    case "visible": {
      const visibleGroups = buildTradeAppVisibleAndGroups(ctx.activeTradeCategoryIds, ctx.soldVisibleSinceIso ?? null);
      if (!visibleGroups) b = b.eq("id", NONE_ID);
      else {
        b = applyNotHidden(b);
        groups.push(...visibleGroups);
      }
      break;
    }
    case "selling":
      b = applyNotHidden(b).in("seller_listing_state", ["inquiry", "negotiating"]);
      break;
    case "reserved":
      b = applyNotHidden(b).eq("seller_listing_state", "reserved");
      break;
    case "sold":
      // 재감사 v2 B-5: 노출과 상관없이 판매완료 전부 (숨김·삭제 글도 「완료」로 센다 — 노출은 칸으로 구분)
      b = b.eq("seller_listing_state", "completed");
      break;
    case "admin_hidden":
    case "admin_deleted":
      b = b.eq("moderation_state", tab);
      break;
    case "owner_hidden":
    case "owner_deleted":
      b = b.eq("owner_state", tab);
      break;
    case "reported":
      b = b.eq(TRADE_POST_HAS_OPEN_REPORT_COLUMN, true);
      break;
    case "unclassified":
      // 최종 감사 E7: 「비활성 주제」 = 주제가 있고 그 주제가 꺼진 글 (주제 없는 글은 no_topic 탭)
      b = b.not("trade_category_id", "is", null);
      groups.push(`trade_category_id.not.in.(${csv(ctx.activeTradeCategoryIds)})`);
      break;
    case "no_topic":
      b = b.is("trade_category_id", null);
      break;
    case "withdrawn":
      // 최종 감사 B1·B6: DB 계산 열 조건 1개 (예전: 거래글 전체를 읽어 만든 판매자 id 목록)
      b = b.eq(TRADE_POST_SELLER_WITHDRAWN_COLUMN, true);
      break;
  }

  const term = sanitizeAdminListSearch(f.q);
  if (term) {
    if (isAdminListUuid(term)) b = b.eq("id", term);
    else {
      const like = `%${escapeAdminIlike(term)}%`;
      groups.push(`or(title.ilike.${quotePostgrestOrValue(like)},content.ilike.${quotePostgrestOrValue(like)})`);
    }
  }
  if (f.sellerId) b = b.eq("user_id", f.sellerId);
  if (f.buyerId) b = b.eq("sold_buyer_id", f.buyerId);
  if (f.shown) b = applyNotHidden(b);
  if (f.buyer === "set") b = b.eq("seller_listing_state", "completed").not("sold_buyer_id", "is", null);
  if (f.buyer === "none") b = b.eq("seller_listing_state", "completed").is("sold_buyer_id", null);
  if (f.buyer === "dispute") {
    const ids = ctx.disputePostIds ?? [];
    b = b.eq("seller_listing_state", "completed");
    b = ids.length ? b.in("id", ids) : b.eq("id", NONE_ID);
  }
  if (f.categoryId) b = b.eq("trade_category_id", f.categoryId);
  if (f.tradeType) b = b.eq("trade_type", f.tradeType);
  if (f.fromIso) b = b.gte("created_at", f.fromIso);
  if (f.toIso) b = b.lt("created_at", f.toIso);
  if (typeof f.priceMin === "number") b = b.gte("price", f.priceMin);
  if (typeof f.priceMax === "number") b = b.lte("price", f.priceMax);
  const lguKr = Boolean(f.lguId && /^KR:\d{5}$/.test(f.lguId));
  if (f.lguId && (PG_SAFE.test(f.lguId) || lguKr)) {
    /** `:` 가 든 한국 코드는 PostgREST 논리식 안에서 따옴표로 감싼다 */
    const parts = [`trade_lgu_id.eq.${lguKr ? `"${f.lguId}"` : f.lguId}`];
    for (const p of ctx.legacyLguPairs) {
      const cities = p.cityIds.filter((c) => PG_SAFE.test(c));
      if (!PG_SAFE.test(p.regionId) || cities.length === 0) continue;
      parts.push(`and(trade_lgu_id.is.null,region.eq.${p.regionId},city.in.(${cities.join(",")}))`);
    }
    groups.push(`or(${parts.join(",")})`);
  }

  if (groups.length) applyPostgrestAndGroup(b, `(${groups.join(",")})`);
  return b;
}

export function applyTradePostsSort(q: Q, sort: TradePostSort): Q {
  switch (sort) {
    case "updated":
      return q.order("updated_at", { ascending: false }).order("id", { ascending: false });
    case "price_desc":
      return q.order("price", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
    case "price_asc":
      return q.order("price", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
    case "views":
      return q.order("view_count", { ascending: false }).order("created_at", { ascending: false });
    default:
      return q.order("created_at", { ascending: false }).order("id", { ascending: false });
  }
}

/** 건수 (head count). 실패는 null — 화면에서 0 과 구분해 「확인 불가」 */
export async function countTradePosts(
  sb: SupabaseClient,
  tab: TradePostTab,
  f: TradePostsFilter,
  ctx: TradePostsContext
): Promise<number | null> {
  try {
    let q: Q = (sb as Q).from("posts").select("id", { count: "exact", head: true });
    q = applyTradePostsWhere(q, tab, f, ctx);
    const { count, error } = await q;
    if (error) return null;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

export const TRADE_ADMIN_POST_LIST_SELECT =
  "id, user_id, title, price, is_free_share, is_price_offer, status, seller_listing_state, moderation_state, owner_state, " +
  "moderation_reason, moderation_at, thumbnail_url, images, region, city, trade_lgu_id, trade_category_id, trade_type, " +
  `${TRADE_POST_SELLER_WITHDRAWN_COLUMN}, ` +
  "view_count, favorite_count, sold_buyer_id, reserved_buyer_id, sold_at, created_at, updated_at, meta";
/* 재감사 v2: `posts.chat_count` 는 실제 거래 채팅 수와 다르다(233건 중 188건) — 목록은 `product_chats` 로 센다(B-2).
 * `meta` 전체 = 가격 없는 부동산·렌터카·일자리 글의 주제별 가격(P-2) · 통화(meta.currency) */

export async function listTradePosts(
  sb: SupabaseClient,
  input: { tab: TradePostTab; filter: TradePostsFilter; sort: TradePostSort; offset: number; limit: number },
  ctx: TradePostsContext
): Promise<{ ok: true; rows: Record<string, unknown>[]; total: number } | { ok: false; error: string }> {
  let q: Q = (sb as Q).from("posts").select(TRADE_ADMIN_POST_LIST_SELECT, { count: "exact" });
  q = applyTradePostsWhere(q, input.tab, input.filter, ctx);
  q = applyTradePostsSort(q, input.sort);
  const { data, error, count } = await q.range(input.offset, input.offset + input.limit - 1);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[trade-posts-query]", error) };
  const rows = (data ?? []) as Record<string, unknown>[];
  return { ok: true, rows, total: typeof count === "number" ? count : rows.length };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** 글별 거래 채팅 집계 (재감사 v2 B-2·B-5) — `product_chats` 행 수 = 채팅 수 */
export type TradePostChatStats = {
  /** product_chats 행 수 */
  chatCount: number;
  /** 분쟁(`trade_flow_status = dispute`) 거래가 있는지 */
  hasDispute: boolean;
  /** 구매자별 판매자 완료 시각 (buyer_id → seller_completed_at, 가장 늦은 값) */
  sellerCompletedAtByBuyer: Map<string, string>;
};

const CHAT_STATS_CHUNK = 100;
const CHAT_STATS_PAGE = 1000;
/** 끝없는 반복 방지(최종 감사 §6) — 글 100개당 거래 채팅 2만 행을 넘으면 오류(null)로 본다 */
export const CHAT_STATS_MAX_PAGES = 20;

/**
 * 쪽(page)의 글 id 들 → 거래 채팅 집계. `.in(post_id)` 로 읽어 서버에서 센다 (DB 함수 없음).
 * 실패하면 null — 화면은 「—」로 보여 `posts.chat_count`(틀린 값)로 돌아가지 않는다.
 */
export async function loadTradePostChatStats(
  sb: SupabaseClient,
  postIds: string[]
): Promise<Map<string, TradePostChatStats> | null> {
  const out = new Map<string, TradePostChatStats>();
  const ids = [...new Set(postIds.filter(Boolean))];
  for (const id of ids) out.set(id, { chatCount: 0, hasDispute: false, sellerCompletedAtByBuyer: new Map() });
  for (let i = 0; i < ids.length; i += CHAT_STATS_CHUNK) {
    const part = ids.slice(i, i + CHAT_STATS_CHUNK);
    // 서버 최대 행 수(기본 1000)에 잘리지 않게 1000행씩 읽는다 (재검토 7) — 상한 CHAT_STATS_MAX_PAGES 쪽.
    const rows: Record<string, unknown>[] = [];
    let complete = false;
    for (let page = 0; page < CHAT_STATS_MAX_PAGES; page += 1) {
      const from = page * CHAT_STATS_PAGE;
      const { data, error } = await (sb as Q)
        .from("product_chats")
        .select("id, post_id, buyer_id, trade_flow_status, seller_completed_at")
        .in("post_id", part)
        .order("id", { ascending: true })
        .range(from, from + CHAT_STATS_PAGE - 1);
      if (error) return null;
      const got = (data ?? []) as Record<string, unknown>[];
      rows.push(...got);
      if (got.length < CHAT_STATS_PAGE) {
        complete = true;
        break;
      }
    }
    if (!complete) {
      console.error("[trade-admin] loadTradePostChatStats: page cap reached", { posts: part.length });
      return null;
    }
    for (const r of rows as {
      post_id: string | null;
      buyer_id: string | null;
      trade_flow_status: string | null;
      seller_completed_at: string | null;
    }[]) {
      const st = r.post_id ? out.get(r.post_id) : undefined;
      if (!st) continue;
      st.chatCount += 1;
      if (r.trade_flow_status === "dispute") st.hasDispute = true;
      if (r.buyer_id && r.seller_completed_at) {
        const prev = st.sellerCompletedAtByBuyer.get(r.buyer_id);
        if (!prev || prev < r.seller_completed_at) st.sellerCompletedAtByBuyer.set(r.buyer_id, r.seller_completed_at);
      }
    }
  }
  return out;
}

/** 목록 「완료 시각」 = `posts.sold_at`, 없으면 구매자 채팅의 판매자 완료 시각 (판매완료 글만) */
export function tradePostCompletedAt(
  row: { seller_listing_state?: unknown; sold_at?: unknown; sold_buyer_id?: unknown },
  stats: TradePostChatStats | null | undefined
): string | null {
  if (row.seller_listing_state !== "completed") return null;
  const soldAt = typeof row.sold_at === "string" && row.sold_at ? row.sold_at : null;
  if (soldAt) return soldAt;
  const buyer = typeof row.sold_buyer_id === "string" ? row.sold_buyer_id : "";
  return (buyer && stats?.sellerCompletedAtByBuyer.get(buyer)) || null;
}

/**
 * 게시물 → LGU(시·군) 판정. trade_lgu_id 가 있으면 그대로, 없으면 레거시 region/city 를 기존 매핑 테이블
 * (trade_local_area_lgu_map — 사용자 앱 지역 필터와 같은 매핑)로 읽기 시점에만 환산한다. 데이터는 바꾸지 않는다.
 */
export async function resolveTradePostLguIds(
  sb: SupabaseClient,
  rows: { id: unknown; trade_lgu_id?: unknown; region?: unknown; city?: unknown }[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const legacy: { id: string; region: string; city: string }[] = [];
  for (const r of rows) {
    const id = String(r.id ?? "");
    const lgu = String(r.trade_lgu_id ?? "").trim();
    if (lgu) out.set(id, lgu);
    else if (r.region && r.city) legacy.push({ id, region: String(r.region), city: String(r.city) });
  }
  const regions = [...new Set(legacy.map((l) => l.region))];
  if (regions.length) {
    const { data } = await sb
      .from("trade_local_area_lgu_map")
      .select("region_id, city_id, canonical_id")
      .in("region_id", regions);
    const key = (a: string, b: string) => `${a}\u0000${b}`;
    const m = new Map(
      ((data ?? []) as { region_id: string; city_id: string; canonical_id: string }[]).map((x) => [
        key(x.region_id, x.city_id),
        x.canonical_id,
      ])
    );
    for (const l of legacy) {
      const c = m.get(key(l.region, l.city));
      if (c) out.set(l.id, c);
    }
  }
  return out;
}

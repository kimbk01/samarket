/**
 * 「거래 내역」 `/admin/trade-flow` 목록 조회 — 재감사 v2 F-1·F-2·F-3·B-4
 * (docs/audit/admin-trade-market-audit-2026-12-02.md §4-4 · 시안 「거래 내역」).
 *
 * 한 줄 = `product_chats` 1행. 탭 정의는 `trade-deal-status.ts` 하나만 쓴다(대시보드 카드 숫자 = 탭 숫자).
 * 서비스 롤 클라이언트만 받는다(익명 키 대체 없음 — 호출부가 requireTradeAdmin 게이트의 클라이언트를 넘긴다).
 *
 * 판매자·구매자 이름 거름 = DB 함수 `admin_trade_deal_member_search` 1회(역할마다, 최종 감사 B4) — 일치가 `MEMBER_MATCH_LIMIT` 을
 * 넘으면 `memberMatchCapped`. 주제·제목 거름 = 거래글 id 후보(상한 `POST_MATCH_LIMIT`, 넘으면 `postMatchCapped` — B5).
 * 신뢰 기록 = `trust_events`(거래 영역, 현재 원장 — D14). 회원 이름 읽기가 실패하면 오류(D15 — 모두 탈퇴로 보이지 않게).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { manilaDateRangeToUtc } from "@/lib/admin/metrics/manila-period";
import { escapeAdminIlike, sanitizeAdminListSearch } from "@/lib/admin/pagination/parse-admin-list-page";
import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import {
  TRADE_DEAL_TABS,
  TRADE_DEAL_TAB_FLOW_STATUSES,
  isTradeDealTab,
  type TradeDealTab,
} from "@/lib/admin/trade-admin/trade-deal-status";
import {
  TRADE_DEAL_AWAITING_BUYER_FLOWS,
  TRADE_DEAL_AWAITING_BUYER_STAGE,
  type TradeDealStage,
} from "@/lib/admin/trade-flow/trade-deal-links";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/** 이름이 맞는 거래 참여 회원 상한 — 거래 채팅 조회 주소(`in` 조건) 길이 한도. 넘으면 화면 안내 (F3·B4) */
export const MEMBER_MATCH_LIMIT = 150;
/** 주제·제목이 맞는 거래글 상한 — 조회 주소 길이 한도. 넘으면 화면 안내 (B5) */
export const POST_MATCH_LIMIT = 150;
/** 신고 확인 `in`·`or` 한 번에 넣는 방 번호 수 (B5) */
export const REPORT_ID_CHUNK = 50;
/** 신고 원천 한 원천당 최대 페이지 (끝없는 반복 금지 — 넘으면 「확인 불가」) */
const REPORT_MAX_PAGES = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TradeDealListParams = {
  limit: number;
  offset: number;
  tab: TradeDealTab;
  postId: string;
  productChatId: string;
  /** PHT 날짜 YYYY-MM-DD — 판매자 완료 시각(`seller_completed_at`) 기준 */
  from: string;
  to: string;
  /** 기간 기준: completed(판매자 완료 시각, 기본) · created(거래 채팅 시작 시각 — 대시보드 「새 거래 채팅」 카드) */
  dateField: "completed" | "created";
  seller: string;
  buyer: string;
  categoryId: string;
  /** 글 제목 검색 */
  q: string;
  /** 「진행 중」 안 거름 — awaiting_buyer = 판매자 완료·구매자 확정 대기 (M3) */
  stage: TradeDealStage;
  logsLimit: number;
  logsOffset: number;
};

const idOf = (v: string | null) => (typeof v === "string" ? v.trim().slice(0, 64) : "");
const textOf = (v: string | null) => (typeof v === "string" ? v.trim().slice(0, 80) : "");

/** 쿼리(GET)·본문(POST)을 같은 URLSearchParams 로 받는다. 거래글 딥링크(postId)는 기본 탭이 「전체」. */
export function parseTradeDealListParams(sp: URLSearchParams): TradeDealListParams {
  const { limit, offset } = parseTradeAdminListPage(sp);
  const logs = parseTradeAdminListPage(
    new URLSearchParams({ limit: sp.get("logsLimit") ?? "", offset: sp.get("logsOffset") ?? "" })
  );
  const postId = idOf(sp.get("postId"));
  const productChatId = idOf(sp.get("productChatId"));
  const rawTab = sp.get("tab");
  const tab: TradeDealTab = isTradeDealTab(rawTab) ? rawTab : postId || productChatId ? "all" : "in_progress";
  return {
    limit,
    offset,
    tab,
    postId,
    productChatId,
    from: textOf(sp.get("from")),
    to: textOf(sp.get("to")),
    dateField: sp.get("dateField") === "created" ? "created" : "completed",
    seller: sanitizeAdminListSearch(sp.get("seller")),
    buyer: sanitizeAdminListSearch(sp.get("buyer")),
    categoryId: idOf(sp.get("categoryId")),
    q: sanitizeAdminListSearch(sp.get("q")),
    stage: sp.get("stage") === TRADE_DEAL_AWAITING_BUYER_STAGE ? TRADE_DEAL_AWAITING_BUYER_STAGE : "",
    logsLimit: logs.limit,
    logsOffset: logs.offset,
  };
}

export type TradeDealMember = { id: string; label: string; withdrawn: boolean };
export type TradeDealReviewSummary = { role: string; type: string; hidden: boolean };

export type TradeDealRow = {
  id: string;
  postId: string;
  postTitle: string | null;
  categoryName: string | null;
  seller: TradeDealMember;
  buyer: TradeDealMember;
  tradeFlowStatus: string;
  sellerCompletedAt: string | null;
  buyerConfirmedAt: string | null;
  messengerRoomId: string | null;
  reviews: TradeDealReviewSummary[];
  /** 신고 링크가 거르는 방 번호 (거래방 또는 메신저 방) */
  reportTargetId: string;
  /** null = 신고 원천을 읽지 못함(화면 「확인 불가」 표시 · 링크 없음) */
  reportCount: number | null;
};

/** 신뢰 기록 한 줄 = `trust_events` 1행 (거래 영역) */
export type TradeDealTrustEvent = {
  id: string;
  user: TradeDealMember;
  /** trust_events.event_type */
  eventType: string;
  /** positive · neutral · negative · ops */
  direction: string;
  /** metadata.adjustment (수동 조정) — 없으면 null */
  adjustment: number | null;
  /** confirmed · reversed */
  status: string;
  reason: string | null;
  createdAt: string;
};

export type TradeDealListResult =
  | {
      ok: true;
      tab: TradeDealTab;
      sessions: TradeDealRow[];
      sessionsTotal: number;
      counts: Record<TradeDealTab, number>;
      /** 「진행 중 › 구매자 확정 대기」 건수 (같은 거름 조건) */
      awaitingBuyerCount: number;
      stage: TradeDealStage;
      limit: number;
      offset: number;
      categories: { id: string; name: string }[];
      /** 「구매자 없는 판매완료」 글 수 (게시물 목록 `?tab=sold&buyer=none` 으로 연결) */
      soldNoBuyerCount: number | null;
      memberMatchCapped: boolean;
      postMatchCapped: boolean;
      trustEvents: TradeDealTrustEvent[];
      trustEventsTotal: number;
    }
  | { ok: false; error: string };

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
type Sb = SupabaseClient;

/**
 * 회원 이름(닉네임·표시명·아이디) 또는 회원 번호 → 회원 id 후보. 빈 문자열이면 null(조건 없음).
 * 최종 감사 B4: 거래 채팅 전체 참여자를 읽던 방식 → DB 함수 `admin_trade_deal_member_search(p_text, p_role, p_limit)` 1회.
 * 함수는 최대 p_limit + 1 개를 돌려준다 — 넘치면 `capped`.
 */
async function memberIdsOf(
  sb: Sb,
  text: string,
  role: "seller" | "buyer"
): Promise<{ ids: string[] | null; capped: boolean; error?: string }> {
  if (!text) return { ids: null, capped: false };
  if (UUID_RE.test(text)) return { ids: [text], capped: false };
  const { data, error } = await (sb as any).rpc("admin_trade_deal_member_search", {
    p_text: text,
    p_role: role,
    p_limit: MEMBER_MATCH_LIMIT,
  });
  if (error) return { ids: [], capped: false, error: dbErrorCode("save_failed", "[trade-deal-list]", error) };
  const ids = (Array.isArray(data) ? data : []).map((v: unknown) => String(v)).filter(Boolean);
  if (ids.length > MEMBER_MATCH_LIMIT) return { ids: ids.slice(0, MEMBER_MATCH_LIMIT), capped: true };
  return { ids, capped: false };
}

/**
 * 주제·제목 → 거래글 id 후보 (거래글 = community_topic_id is null). 둘 다 없으면 null.
 * 최종 감사 B5: 상한 없는 id 목록을 조회 주소에 넣지 않는다 — `POST_MATCH_LIMIT` 개까지, 넘으면 `capped`.
 */
async function postIdsOf(
  sb: Sb,
  categoryId: string,
  q: string
): Promise<{ ids: string[] | null; capped: boolean; error?: string }> {
  if (!categoryId && !q) return { ids: null, capped: false };
  let query = (sb as any).from(POSTS_TABLE_READ).select("id").is("community_topic_id", null);
  if (categoryId) query = query.eq("trade_category_id", categoryId);
  if (q) query = query.ilike("title", `%${escapeAdminIlike(q)}%`);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(POST_MATCH_LIMIT + 1);
  if (error) return { ids: [], capped: false, error: dbErrorCode("load_failed", "[trade-deal-list]", error) };
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length > POST_MATCH_LIMIT) return { ids: ids.slice(0, POST_MATCH_LIMIT), capped: true };
  return { ids, capped: false };
}

/**
 * 회원 id → 표시 이름 + 탈퇴 여부.
 * 탈퇴 = DB 단일 정의 `admin_trade_member_withdrawn` 과 같은 조건: profiles 행 없음 · status = 'deleted' · deleted_at 있음.
 * 최종 감사 D15: 읽기가 실패하면 오류 — 모든 회원을 「탈퇴 회원」으로 보이지 않는다.
 */
export async function loadTradeDealMembers(
  sb: Sb,
  ids: string[]
): Promise<{ ok: true; members: Map<string, TradeDealMember> } | { ok: false; error: string }> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, TradeDealMember>();
  if (!uniq.length) return { ok: true, members: out };
  const { data, error } = await (sb as any)
    .from("profiles")
    .select("id, display_name, nickname, username, status, deleted_at")
    .in("id", uniq);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[trade-deal-list]", error) };
  for (const p of (data ?? []) as Record<string, unknown>[]) {
    const id = String(p.id ?? "");
    if (!id) continue;
    const withdrawn = p.status === "deleted" || Boolean(p.deleted_at);
    const display = typeof p.display_name === "string" ? p.display_name : null;
    const nick = typeof p.nickname === "string" ? p.nickname : null;
    const uname = typeof p.username === "string" ? p.username : null;
    const label = withdrawn
      ? ""
      : String(labelFromDisplayAndUsername(display ?? nick, uname) || display || nick || uname || "").trim();
    out.set(id, { id, label, withdrawn });
  }
  for (const id of uniq) if (!out.has(id)) out.set(id, { id, label: "", withdrawn: true });
  return { ok: true, members: out };
}

const SESSION_COLS =
  "id, post_id, seller_id, buyer_id, trade_flow_status, seller_completed_at, buyer_confirmed_at, community_messenger_room_id, updated_at";

export async function listTradeDeals(sb: Sb, p: TradeDealListParams): Promise<TradeDealListResult> {
  const [sellerM, buyerM, postM, catsRes, soldNoBuyerRes] = await Promise.all([
    memberIdsOf(sb, p.seller, "seller"),
    memberIdsOf(sb, p.buyer, "buyer"),
    postIdsOf(sb, p.categoryId, p.q),
    (sb as any).from("categories").select("id, name").eq("type", "trade").is("parent_id", null).order("sort_order", { ascending: true }),
    // 「구매자 없는 판매완료」 = 글 기준 (trade-deal-status.ts TRADE_POST_BUYER_FILTERS 의 none 과 같은 조건)
    (sb as any)
      .from(POSTS_TABLE_READ)
      .select("id", { count: "exact", head: true })
      .is("community_topic_id", null)
      .eq("seller_listing_state", "completed")
      .is("sold_buyer_id", null),
  ]);
  const filterErr = sellerM.error ?? buyerM.error ?? postM.error;
  if (filterErr) return { ok: false, error: filterErr };
  const categories = ((catsRes?.data ?? []) as { id: string; name: string }[]).map((c) => ({ id: String(c.id), name: String(c.name ?? "") }));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const { fromIso, toIso } = manilaDateRangeToUtc(p.from, p.to);
  const emptyFilter = [sellerM.ids, buyerM.ids, postM.ids].some((ids) => ids !== null && ids.length === 0);
  const awaiting = p.tab === "in_progress" && p.stage === TRADE_DEAL_AWAITING_BUYER_STAGE;

  /** flows = null 이면 상태 조건 없음 */
  const base = (flows: readonly string[] | null, head: boolean) => {
    let q = (sb as any)
      .from("product_chats")
      .select(head ? "id" : SESSION_COLS, head ? { count: "exact", head: true } : { count: "exact" });
    if (flows) q = q.in("trade_flow_status", [...flows]);
    if (p.postId) q = q.eq("post_id", p.postId);
    else if (p.productChatId) q = q.eq("id", p.productChatId);
    if (postM.ids) q = q.in("post_id", postM.ids);
    if (sellerM.ids) q = q.in("seller_id", sellerM.ids);
    if (buyerM.ids) q = q.in("buyer_id", buyerM.ids);
    const dateCol = p.dateField === "created" ? "created_at" : "seller_completed_at";
    if (fromIso) q = q.gte(dateCol, fromIso);
    if (toIso) q = q.lt(dateCol, toIso);
    return q;
  };
  const tabFlows = (tab: TradeDealTab) => (tab === "all" ? null : TRADE_DEAL_TAB_FLOW_STATUSES[tab]);
  const listFlows = awaiting ? TRADE_DEAL_AWAITING_BUYER_FLOWS : tabFlows(p.tab);

  // 신뢰 기록(D14) = 현재 원장 trust_events · 거래 영역 — 회원 이름은 거래 행과 한 번에 읽는다
  const trustReq = (sb as any)
    .from("trust_events")
    .select("id, member_id, event_type, direction, status, metadata, occurred_at", { count: "exact" })
    .eq("domain", "trade")
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .range(p.logsOffset, p.logsOffset + p.logsLimit - 1);

  const counts = Object.fromEntries(TRADE_DEAL_TABS.map((t) => [t, 0])) as Record<TradeDealTab, number>;
  let awaitingBuyerCount = 0;
  let sessList: Record<string, unknown>[] = [];
  let sessionsTotal = 0;
  let trustRes: { data?: unknown; error?: { message?: string } | null; count?: number | null };
  if (!emptyFilter) {
    const [list, trust, awaitingHead, ...heads] = await Promise.all([
      base(listFlows, false)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(p.offset, p.offset + p.limit - 1),
      trustReq,
      base(TRADE_DEAL_AWAITING_BUYER_FLOWS, true),
      ...TRADE_DEAL_TABS.map((t) => base(tabFlows(t), true)),
    ]);
    if (list.error) return { ok: false, error: dbErrorCode("save_failed", "[trade-deal-list]", list.error) };
    for (let i = 0; i < TRADE_DEAL_TABS.length; i++) {
      const h = heads[i] as { error?: { message?: string } | null; count?: number | null };
      if (h?.error) return { ok: false, error: dbErrorCode("save_failed", "[trade-deal-list]", h.error) };
      counts[TRADE_DEAL_TABS[i]] = typeof h?.count === "number" ? h.count : 0;
    }
    const ah = awaitingHead as { error?: { message?: string } | null; count?: number | null };
    if (ah?.error) return { ok: false, error: dbErrorCode("save_failed", "[trade-deal-list]", ah.error) };
    awaitingBuyerCount = typeof ah?.count === "number" ? ah.count : 0;
    sessList = (list.data ?? []) as Record<string, unknown>[];
    sessionsTotal = typeof list.count === "number" ? list.count : sessList.length;
    trustRes = trust;
  } else {
    trustRes = await trustReq;
  }
  if (trustRes?.error) return { ok: false, error: dbErrorCode("save_failed", "[trade-deal-list]", trustRes.error) };
  const rawTrust = (trustRes?.data ?? []) as Record<string, unknown>[];

  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const postIds = [...new Set(sessList.map((r) => String(r.post_id ?? "")).filter(Boolean))];
  const roomIds = sessList.map((r) => String(r.id ?? "")).filter(Boolean);
  const cmIds = sessList.map((r) => str(r.community_messenger_room_id)).filter(Boolean) as string[];

  const [postsRes, reviewsRes, reportsRes, membersRes] = await Promise.all([
    postIds.length
      ? (sb as any).from(POSTS_TABLE_READ).select("id, title, trade_category_id").in("id", postIds)
      : Promise.resolve({ data: [] }),
    roomIds.length
      ? (sb as any).from("transaction_reviews").select("room_id, role_type, public_review_type, is_hidden_by_admin").in("room_id", roomIds)
      : Promise.resolve({ data: [] }),
    roomIds.length ? loadTradeDealChatReportHits(sb, roomIds, cmIds) : Promise.resolve({ data: [] }),
    // 거래 행 판매자·구매자 + 신뢰 기록 회원 = profiles 1회
    loadTradeDealMembers(sb, [
      ...sessList.flatMap((r) => [String(r.seller_id ?? ""), String(r.buyer_id ?? "")]),
      ...rawTrust.map((l) => String(l.member_id ?? "")),
    ]),
  ]);
  if (!membersRes.ok) return { ok: false, error: membersRes.error };
  const members = membersRes.members;

  const postById = new Map<string, { title: string | null; categoryId: string | null }>();
  for (const row of (postsRes?.data ?? []) as Record<string, unknown>[]) {
    postById.set(String(row.id), { title: str(row.title), categoryId: str(row.trade_category_id) });
  }
  const reviewsByRoom = new Map<string, TradeDealReviewSummary[]>();
  for (const row of (reviewsRes?.data ?? []) as Record<string, unknown>[]) {
    const rid = String(row.room_id ?? "");
    if (!rid) continue;
    const list = reviewsByRoom.get(rid) ?? [];
    list.push({ role: String(row.role_type ?? ""), type: String(row.public_review_type ?? ""), hidden: row.is_hidden_by_admin === true });
    reviewsByRoom.set(rid, list);
  }
  // 신고 = 링크가 여는 채팅 신고 큐(domain=trade, target=방 번호)와 같은 원천·같은 일치 조건 (재검토 2-2)
  const reportsByRoom = new Map<string, number>();
  const reportsFailed = Boolean((reportsRes as { failed?: boolean } | undefined)?.failed);
  for (const row of (reportsRes?.data ?? []) as { key: string }[]) {
    reportsByRoom.set(row.key, (reportsByRoom.get(row.key) ?? 0) + 1);
  }

  const member = (id: string): TradeDealMember => members.get(id) ?? { id, label: "", withdrawn: true };
  const sessions: TradeDealRow[] = sessList.map((r) => {
    const id = String(r.id);
    const postId = String(r.post_id ?? "");
    const post = postById.get(postId);
    const cm = str(r.community_messenger_room_id);
    const a = reportsByRoom.get(id) ?? 0;
    const b = cm && cm !== id ? reportsByRoom.get(cm) ?? 0 : 0;
    return {
      id,
      postId,
      postTitle: post?.title ?? null,
      categoryName: post?.categoryId ? categoryName.get(post.categoryId) ?? null : null,
      seller: member(String(r.seller_id ?? "")),
      buyer: member(String(r.buyer_id ?? "")),
      tradeFlowStatus: String(r.trade_flow_status ?? "chatting"),
      sellerCompletedAt: str(r.seller_completed_at),
      buyerConfirmedAt: str(r.buyer_confirmed_at),
      messengerRoomId: cm,
      reviews: reviewsByRoom.get(id) ?? [],
      // 신고 칸 = 링크(거래 신고 › 거래 채팅 탭 target=방 번호)가 여는 목록과 같은 한 방 기준 (재감사 R-2).
      // 거래방 번호(구매자 문제 신고) 우선, 없으면 메신저 방 번호.
      reportTargetId: a > 0 || !cm || b === 0 ? id : cm,
      reportCount: reportsFailed ? null : a > 0 || !cm || b === 0 ? a : b,
    };
  });

  const trustEvents: TradeDealTrustEvent[] = rawTrust.map((l) => {
    const uid = String(l.member_id ?? "");
    const meta = (l.metadata && typeof l.metadata === "object" ? l.metadata : {}) as Record<string, unknown>;
    const adj = Number(meta.adjustment);
    return {
      id: String(l.id),
      user: member(uid),
      eventType: String(l.event_type ?? ""),
      direction: String(l.direction ?? ""),
      adjustment: meta.adjustment != null && Number.isFinite(adj) ? Math.round(adj * 100) / 100 : null,
      status: String(l.status ?? ""),
      reason: str(meta.reason),
      createdAt: String(l.occurred_at ?? ""),
    };
  });

  return {
    ok: true,
    tab: p.tab,
    sessions,
    sessionsTotal,
    counts,
    awaitingBuyerCount,
    stage: awaiting ? TRADE_DEAL_AWAITING_BUYER_STAGE : "",
    limit: p.limit,
    offset: p.offset,
    categories,
    soldNoBuyerCount: typeof soldNoBuyerRes?.count === "number" ? soldNoBuyerRes.count : null,
    memberMatchCapped: sellerM.capped || buyerM.capped,
    postMatchCapped: postM.capped,
    trustEvents,
    trustEventsTotal: typeof trustRes?.count === "number" ? trustRes.count : trustEvents.length,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */


/**
 * 거래 내역 「신고」 칸 — 채팅 신고 큐 RPC `admin_chat_report_queue_page`(p_target) 와 같은 원천·같은 일치 조건:
 * · community_messenger_reports.room_id · chat_reports.room_id (예전 거래 채팅 신고)
 * · reports(target_type chat_room·chat_message) 의 room_id 또는 target_id.
 * 방 번호(거래방·메신저 방) 하나당 줄 하나({ key }) 를 돌려준다.
 * 최종 감사 B5·§6: 방 번호는 `REPORT_ID_CHUNK` 개씩 나눠 조회(주소 길이), 페이지 읽기는 `REPORT_MAX_PAGES` 상한 — 넘거나 실패하면 「확인 불가」.
 */
async function loadTradeDealChatReportHits(
  sb: unknown,
  productChatIds: string[],
  messengerRoomIds: string[]
): Promise<{ data: { key: string }[]; failed?: boolean }> {
  const ids = [...new Set([...productChatIds, ...messengerRoomIds])];
  const want = new Set(ids);
  const out: { key: string }[] = [];
  const PAGE = 1000;
  let failed = false;
  const chunks = (list: string[]) => {
    const res: string[][] = [];
    for (let i = 0; i < list.length; i += REPORT_ID_CHUNK) res.push(list.slice(i, i + REPORT_ID_CHUNK));
    return res;
  };
  const readAll = async (build: (from: number, to: number) => any): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = [];
    for (let page = 0; page < REPORT_MAX_PAGES; page++) {
      const from = page * PAGE;
      const { data, error } = await build(from, from + PAGE - 1);
      if (error) {
        failed = true; // 일부만 읽은 숫자를 0·적은 값으로 보이지 않게 — 화면은 「—」
        return rows;
      }
      const got = (data ?? []) as Record<string, unknown>[];
      rows.push(...got);
      if (got.length < PAGE) return rows;
    }
    failed = true; // 상한까지 다 찼다 — 끝까지 읽지 못한 숫자는 보이지 않는다
    return rows;
  };
  /** 방 번호 묶음마다 읽어 합친다 */
  const readChunked = async (
    list: string[],
    build: (part: string[], from: number, to: number) => any
  ): Promise<Record<string, unknown>[]> => {
    const parts = await Promise.all(chunks(list).map((part) => readAll((f, t) => build(part, f, t))));
    return parts.flat();
  };
  const db = sb as any;
  // 큐(domain=trade)는 메신저 신고를 거래 방(community_messenger_rooms.chat_domain = 'trade')만 보여 준다 — 같은 조건
  const tradeRooms = await readChunked(ids, (part, f, t) =>
    db.from("community_messenger_rooms").select("id").in("id", part).eq("chat_domain", "trade").order("id").range(f, t)
  );
  const tradeRoomIds = tradeRooms.map((r) => String(r.id ?? "")).filter(Boolean);
  const [cm, legacy, rep] = await Promise.all([
    tradeRoomIds.length
      ? readChunked(tradeRoomIds, (part, f, t) =>
          db.from("community_messenger_reports").select("id, room_id").in("room_id", part).order("id").range(f, t)
        )
      : Promise.resolve([] as Record<string, unknown>[]),
    readChunked(ids, (part, f, t) => db.from("chat_reports").select("id, room_id").in("room_id", part).order("id").range(f, t)),
    readChunked(ids, (part, f, t) =>
      db
        .from("reports")
        .select("id, room_id, target_id, target_type")
        .in("target_type", ["chat_room", "chat_message"])
        .or(`room_id.in.(${part.join(",")}),target_id.in.(${part.join(",")})`)
        .order("id")
        .range(f, t)
    ),
  ]);
  for (const r of [...cm, ...legacy]) {
    const k = String(r.room_id ?? "");
    if (want.has(k)) out.push({ key: k });
  }
  // D-3 (큐와 같은 조건): 통합 신고는 그 신고의 방(room_id, 없고 채팅방 신고면 target_id)이 거래 방일 때만 —
  // 거래 채팅(product_chats) · 옛 거래 채팅방(chat_rooms item_trade) · 거래 메신저 방
  const roomOf = (r: Record<string, unknown>) =>
    String(r.room_id ?? "") || (r.target_type === "chat_room" ? String(r.target_id ?? "") : "");
  const tradeRoomSet = new Set<string>([...productChatIds, ...tradeRoomIds]);
  // 같은 신고가 두 묶음(room_id·target_id 가 서로 다른 묶음)에 잡힐 수 있다 — 신고 id 로 한 번만
  const repById = new Map<string, Record<string, unknown>>();
  for (const r of rep) repById.set(String(r.id ?? ""), r);
  const repRows = [...repById.values()];
  const otherRooms = [...new Set(repRows.map(roomOf).filter((x) => x && !tradeRoomSet.has(x)))];
  if (otherRooms.length) {
    const [pcs, crs, rms] = await Promise.all([
      readChunked(otherRooms, (part, f, t) => db.from("product_chats").select("id").in("id", part).order("id").range(f, t)),
      readChunked(otherRooms, (part, f, t) =>
        db.from("chat_rooms").select("id").in("id", part).eq("room_type", "item_trade").order("id").range(f, t)
      ),
      readChunked(otherRooms, (part, f, t) =>
        db.from("community_messenger_rooms").select("id").in("id", part).eq("chat_domain", "trade").order("id").range(f, t)
      ),
    ]);
    for (const r of [...pcs, ...crs, ...rms]) tradeRoomSet.add(String(r.id ?? ""));
  }
  for (const r of repRows) {
    if (!tradeRoomSet.has(roomOf(r))) continue;
    const room = String(r.room_id ?? "");
    const target = String(r.target_id ?? "");
    const k = want.has(room) ? room : want.has(target) ? target : "";
    if (k) out.push({ key: k });
  }
  return failed ? { data: [], failed: true } : { data: out };
}

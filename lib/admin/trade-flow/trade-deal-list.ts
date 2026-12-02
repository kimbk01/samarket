/**
 * 「거래 내역」 `/admin/trade-flow` 목록 조회 — 재감사 v2 F-1·F-2·F-3·B-4
 * (docs/audit/admin-trade-market-audit-2026-12-02.md §4-4 · 시안 「거래 내역」).
 *
 * 한 줄 = `product_chats` 1행. 탭 정의는 `trade-deal-status.ts` 하나만 쓴다(대시보드 카드 숫자 = 탭 숫자).
 * 서비스 롤 클라이언트만 받는다(익명 키 대체 없음 — 호출부가 requireTradeAdmin 게이트의 클라이언트를 넘긴다).
 *
 * 판매자·구매자·주제·제목 거름은 DB 함수 없이 후보 id 를 먼저 읽어 `in(...)` 으로 건다
 * (거래글 233건 · 이름 거름은 그 역할의 거래 참여 회원 안에서 — 일치가 `MEMBER_MATCH_LIMIT` 을 넘으면 `memberMatchCapped` 로 알린다).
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

/** 이름이 맞는 거래 참여 회원 상한 — 거래 채팅 조회 주소(`in` 조건) 길이 한도. 넘으면 화면 안내 (F3) */
export const MEMBER_MATCH_LIMIT = 150;
/** 거래 참여 회원 읽기 페이지 · profiles 이름 확인 묶음 크기 */
const PARTICIPANT_PAGE = 1000;
const PARTICIPANT_CHUNK = MEMBER_MATCH_LIMIT;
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

export type TradeDealRepLog = {
  id: string;
  user: TradeDealMember;
  sourceType: string;
  delta: number;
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
      limit: number;
      offset: number;
      categories: { id: string; name: string }[];
      /** 「구매자 없는 판매완료」 글 수 (게시물 목록 `?tab=sold&buyer=none` 으로 연결) */
      soldNoBuyerCount: number | null;
      memberMatchCapped: boolean;
      reputationLogs: TradeDealRepLog[];
      logsTotal: number;
    }
  | { ok: false; error: string };

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
type Sb = SupabaseClient;

/**
 * 회원 이름(닉네임·표시명·아이디) 또는 회원 번호 → 회원 id 후보. 빈 문자열이면 null(조건 없음).
 * 추가 감사 F3 (2026-12-02): 전체 회원에서 100명만 찾던 방식 → **이 역할(판매자·구매자)로 거래 채팅에 나온 회원만** 후보로 두고
 * 그 안에서 이름을 찾는다(운영 12-02: 거래 참여 회원 46명 · 전체 회원 155명). 결과가 주소 길이 한도(`MEMBER_MATCH_LIMIT`)를 넘을 때만 알린다.
 */
async function memberIdsOf(
  sb: Sb,
  text: string,
  role: "seller" | "buyer"
): Promise<{ ids: string[] | null; capped: boolean; error?: string }> {
  if (!text) return { ids: null, capped: false };
  if (UUID_RE.test(text)) return { ids: [text], capped: false };
  const col = role === "seller" ? "seller_id" : "buyer_id";
  const participants = new Set<string>();
  for (let from = 0; ; from += PARTICIPANT_PAGE) {
    const { data, error } = await (sb as any)
      .from("product_chats")
      .select(col)
      .order("id", { ascending: true })
      .range(from, from + PARTICIPANT_PAGE - 1);
    if (error) return { ids: [], capped: false, error: String(error.message ?? error) };
    const got = (data ?? []) as Record<string, string | null>[];
    for (const r of got) if (r[col]) participants.add(String(r[col]));
    if (got.length < PARTICIPANT_PAGE) break;
  }
  const all = [...participants];
  const like = `%${escapeAdminIlike(text)}%`;
  const ids: string[] = [];
  for (let i = 0; i < all.length; i += PARTICIPANT_CHUNK) {
    const { data, error } = await (sb as any)
      .from("profiles")
      .select("id")
      .in("id", all.slice(i, i + PARTICIPANT_CHUNK))
      .or(`nickname.ilike.${like},display_name.ilike.${like},username.ilike.${like}`);
    if (error) return { ids: [], capped: false, error: String(error.message ?? error) };
    for (const r of (data ?? []) as { id: string }[]) ids.push(r.id);
  }
  if (ids.length > MEMBER_MATCH_LIMIT) return { ids: ids.slice(0, MEMBER_MATCH_LIMIT), capped: true };
  return { ids, capped: false };
}

/** 주제·제목 → 거래글 id 후보 (거래글 = community_topic_id is null). 둘 다 없으면 null. */
async function postIdsOf(sb: Sb, categoryId: string, q: string): Promise<{ ids: string[] | null; error?: string }> {
  if (!categoryId && !q) return { ids: null };
  let query = (sb as any).from(POSTS_TABLE_READ).select("id").is("community_topic_id", null);
  if (categoryId) query = query.eq("trade_category_id", categoryId);
  if (q) query = query.ilike("title", `%${escapeAdminIlike(q)}%`);
  const { data, error } = await query;
  if (error) return { ids: [], error: String(error.message ?? error) };
  return { ids: ((data ?? []) as { id: string }[]).map((r) => r.id) };
}

/** 회원 id → 표시 이름. profiles 행이 없으면 탈퇴 회원(공통 정의 `trade-withdrawn-sellers.ts` 와 같은 판정). */
export async function loadTradeDealMembers(sb: Sb, ids: string[]): Promise<Map<string, TradeDealMember>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, TradeDealMember>();
  if (!uniq.length) return out;
  const { data } = await (sb as any).from("profiles").select("id, display_name, nickname, username").in("id", uniq);
  for (const p of (data ?? []) as Record<string, unknown>[]) {
    const id = String(p.id ?? "");
    if (!id) continue;
    const display = typeof p.display_name === "string" ? p.display_name : null;
    const nick = typeof p.nickname === "string" ? p.nickname : null;
    const uname = typeof p.username === "string" ? p.username : null;
    const label = String(labelFromDisplayAndUsername(display ?? nick, uname) || display || nick || uname || "").trim();
    out.set(id, { id, label, withdrawn: false });
  }
  for (const id of uniq) if (!out.has(id)) out.set(id, { id, label: "", withdrawn: true });
  return out;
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

  const base = (tab: TradeDealTab, head: boolean) => {
    let q = (sb as any)
      .from("product_chats")
      .select(head ? "id" : SESSION_COLS, head ? { count: "exact", head: true } : { count: "exact" });
    if (tab !== "all") q = q.in("trade_flow_status", [...TRADE_DEAL_TAB_FLOW_STATUSES[tab]]);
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

  const zeroCounts = Object.fromEntries(TRADE_DEAL_TABS.map((t) => [t, 0])) as Record<TradeDealTab, number>;
  let sessList: Record<string, unknown>[] = [];
  let sessionsTotal = 0;
  const counts = { ...zeroCounts };
  if (!emptyFilter) {
    const [list, ...heads] = await Promise.all([
      base(p.tab, false)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: false })
        .range(p.offset, p.offset + p.limit - 1),
      ...TRADE_DEAL_TABS.map((t) => base(t, true)),
    ]);
    if (list.error) return { ok: false, error: String(list.error.message ?? list.error) };
    for (let i = 0; i < TRADE_DEAL_TABS.length; i++) {
      const h = heads[i] as { error?: { message?: string } | null; count?: number | null };
      if (h?.error) return { ok: false, error: String(h.error.message ?? h.error) };
      counts[TRADE_DEAL_TABS[i]] = typeof h?.count === "number" ? h.count : 0;
    }
    sessList = (list.data ?? []) as Record<string, unknown>[];
    sessionsTotal = typeof list.count === "number" ? list.count : sessList.length;
  }

  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const postIds = [...new Set(sessList.map((r) => String(r.post_id ?? "")).filter(Boolean))];
  const roomIds = sessList.map((r) => String(r.id ?? "")).filter(Boolean);
  const cmIds = sessList.map((r) => str(r.community_messenger_room_id)).filter(Boolean) as string[];

  const [postsRes, reviewsRes, reportsRes, members, logsRes] = await Promise.all([
    postIds.length
      ? (sb as any).from(POSTS_TABLE_READ).select("id, title, trade_category_id").in("id", postIds)
      : Promise.resolve({ data: [] }),
    roomIds.length
      ? (sb as any).from("transaction_reviews").select("room_id, role_type, public_review_type, is_hidden_by_admin").in("room_id", roomIds)
      : Promise.resolve({ data: [] }),
    roomIds.length ? loadTradeDealChatReportHits(sb, roomIds, cmIds) : Promise.resolve({ data: [] }),
    loadTradeDealMembers(sb, sessList.flatMap((r) => [String(r.seller_id ?? ""), String(r.buyer_id ?? "")])),
    (sb as any)
      .from("reputation_logs")
      .select("id, user_id, source_type, delta, status, reason, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(p.logsOffset, p.logsOffset + p.logsLimit - 1),
  ]);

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

  const rawLogs = (logsRes?.data ?? []) as Record<string, unknown>[];
  const logMembers = await loadTradeDealMembers(sb, rawLogs.map((l) => String(l.user_id ?? "")));
  const reputationLogs: TradeDealRepLog[] = rawLogs.map((l) => {
    const uid = String(l.user_id ?? "");
    return {
      id: String(l.id),
      user: logMembers.get(uid) ?? { id: uid, label: "", withdrawn: true },
      sourceType: String(l.source_type ?? ""),
      delta: Number(l.delta ?? 0),
      status: String(l.status ?? ""),
      reason: str(l.reason),
      createdAt: String(l.created_at ?? ""),
    };
  });

  return {
    ok: true,
    tab: p.tab,
    sessions,
    sessionsTotal,
    counts,
    limit: p.limit,
    offset: p.offset,
    categories,
    soldNoBuyerCount: typeof soldNoBuyerRes?.count === "number" ? soldNoBuyerRes.count : null,
    memberMatchCapped: sellerM.capped || buyerM.capped,
    reputationLogs,
    logsTotal: typeof logsRes?.count === "number" ? logsRes.count : reputationLogs.length,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */


/**
 * 거래 내역 「신고」 칸 — 채팅 신고 큐 RPC `admin_chat_report_queue_page`(p_target) 와 같은 원천·같은 일치 조건:
 * · community_messenger_reports.room_id · chat_reports.room_id (예전 거래 채팅 신고)
 * · reports(target_type chat_room·chat_message) 의 room_id 또는 target_id.
 * 방 번호(거래방·메신저 방) 하나당 줄 하나({ key }) 를 돌려준다. 1000행씩 끝까지 읽는다.
 */
async function loadTradeDealChatReportHits(
  sb: unknown,
  productChatIds: string[],
  messengerRoomIds: string[]
): Promise<{ data: { key: string }[]; failed?: boolean }> {
  const ids = [...productChatIds, ...messengerRoomIds];
  const want = new Set(ids);
  const out: { key: string }[] = [];
  const PAGE = 1000;
  let failed = false;
  const readAll = async (build: (from: number, to: number) => any): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build(from, from + PAGE - 1);
      if (error) {
        failed = true; // 일부만 읽은 숫자를 0·적은 값으로 보이지 않게 — 화면은 「—」
        return rows;
      }
      const got = (data ?? []) as Record<string, unknown>[];
      rows.push(...got);
      if (got.length < PAGE) break;
    }
    return rows;
  };
  const db = sb as any;
  const list = ids.join(",");
  // 큐(domain=trade)는 메신저 신고를 거래 방(community_messenger_rooms.chat_domain = 'trade')만 보여 준다 — 같은 조건
  const tradeRooms = await readAll((f, t) =>
    db.from("community_messenger_rooms").select("id").in("id", ids).eq("chat_domain", "trade").order("id").range(f, t)
  );
  const tradeRoomIds = tradeRooms.map((r) => String(r.id ?? "")).filter(Boolean);
  const [cm, legacy, rep] = await Promise.all([
    tradeRoomIds.length
      ? readAll((f, t) => db.from("community_messenger_reports").select("id, room_id").in("room_id", tradeRoomIds).order("id").range(f, t))
      : Promise.resolve([] as Record<string, unknown>[]),
    readAll((f, t) => db.from("chat_reports").select("id, room_id").in("room_id", ids).order("id").range(f, t)),
    readAll((f, t) =>
      db
        .from("reports")
        .select("id, room_id, target_id, target_type")
        .in("target_type", ["chat_room", "chat_message"])
        .or(`room_id.in.(${list}),target_id.in.(${list})`)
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
  const otherRooms = [...new Set(rep.map(roomOf).filter((x) => x && !tradeRoomSet.has(x)))];
  if (otherRooms.length) {
    const [pcs, crs, rms] = await Promise.all([
      readAll((f, t) => db.from("product_chats").select("id").in("id", otherRooms).order("id").range(f, t)),
      readAll((f, t) => db.from("chat_rooms").select("id").in("id", otherRooms).eq("room_type", "item_trade").order("id").range(f, t)),
      readAll((f, t) =>
        db.from("community_messenger_rooms").select("id").in("id", otherRooms).eq("chat_domain", "trade").order("id").range(f, t)
      ),
    ]);
    for (const r of [...pcs, ...crs, ...rms]) tradeRoomSet.add(String(r.id ?? ""));
  }
  for (const r of rep) {
    if (!tradeRoomSet.has(roomOf(r))) continue;
    const room = String(r.room_id ?? "");
    const target = String(r.target_id ?? "");
    const k = want.has(room) ? room : want.has(target) ? target : "";
    if (k) out.push({ key: k });
  }
  return failed ? { data: [], failed: true } : { data: out };
}

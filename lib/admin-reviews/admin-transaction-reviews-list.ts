/**
 * 관리자 거래 후기 목록 (서버) — `/api/admin/transaction-reviews` 목록 조회 (R7 목록 표준 · 재감사 v2 V-1·V-2).
 * - DB 에서 필터·정렬·페이지(`range`) + `count: "exact"` · 상태 탭 건수(`counts`)도 같은 조건으로 센다(숫자 = 목록).
 * - 상태: 노출(`is_hidden_by_admin = false`) · 관리자 숨김(`= true`) · 이의(`rating_status = 'disputed'`).
 *   「신고된 후기」 탭은 없다 — 앱에 후기 신고 경로가 없다(`reports.target_type` 에 후기 값 없음, 2026-12-02 코드 확인).
 * - 평가: 좋아요·보통·별로 = `public_review_type` good·normal·bad (옛 1~5점 거름 제거).
 * - 역할: seller_to_buyer 외의 값은 buyer_to_seller 로 본다.
 * - 검색어: 후기 내용 · 거래글 제목 · 작성자/대상 닉네임(표시명·아이디) · 거래 채팅 번호(부분 일치) —
 *   조회 전용 뷰 `admin_transaction_reviews_search_v` 의 열 조건. 뷰에는 숨김 칸이 없어(뷰 변경 = 운영 DB 승인 대상)
 *   검색 중 상태 거름은 숨김 후기 id(관리자가 숨긴 소수)로 `in`/`not in` 을 건다. 검색어가 없으면 `transaction_reviews` 를 읽는다.
 */
import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { POST_TRADE_RELATION_SELECT } from "@/lib/posts/post-query-select";
import { batchNicknamesByUserIds, batchUserIdentityByUserIds } from "@/lib/admin-reviews/batch-nicknames-server";
import {
  mapTransactionReviewRowToAdminReview,
  type TransactionReviewDbRow,
} from "@/lib/admin-reviews/map-transaction-review-to-admin";
import { escapeAdminIlike, sanitizeAdminListSearch } from "@/lib/admin/pagination/parse-admin-list-page";
import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import type { AdminReview } from "@/lib/types/admin-review";

const BASE_FIELDS =
  "id, product_id, room_id, reviewer_id, reviewee_id, role_type, public_review_type, private_manner_score, private_tags, is_anonymous_negative, created_at, positive_tag_keys, negative_tag_keys, review_comment, rating_status, trade_happened, disputed_at, dispute_reason, dispute_note, dispute_decision";

/** `transaction_reviews` 를 읽을 때 (관리자 숨김 칸 포함 — 운영 DB 에 있음, 2026-12-02 조회) */
export const ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS = `${BASE_FIELDS}, is_hidden_by_admin`;
/** 검색 뷰를 읽을 때 (뷰에 숨김 칸 없음 → 페이지 행만 `transaction_reviews` 에서 보강) */
export const ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW_FIELDS = BASE_FIELDS;

/** 검색어가 있을 때 읽는 조회 전용 뷰 (service_role 전용) */
export const ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW = "admin_transaction_reviews_search_v";

/** 관리자 숨김 후기 id 를 한 번에 읽는 상한 (넘으면 실패로 알린다 — 잘린 목록을 정상처럼 보이지 않게) */
export const ADMIN_HIDDEN_REVIEW_ID_LIMIT = 1000;

export const ADMIN_REVIEW_STATUS_TABS = ["", "visible", "hidden", "disputed"] as const;
export type AdminReviewStatusTab = (typeof ADMIN_REVIEW_STATUS_TABS)[number];
export const ADMIN_REVIEW_PUBLIC_TYPES = ["good", "normal", "bad"] as const;

export type AdminTransactionReviewsListParams = {
  limit: number;
  offset: number;
  q: string;
  status: AdminReviewStatusTab;
  /** 평가 — public_review_type */
  type: "" | (typeof ADMIN_REVIEW_PUBLIC_TYPES)[number];
  role: "" | "buyer_to_seller" | "seller_to_buyer";
};

export function parseAdminTransactionReviewsListParams(sp: URLSearchParams): AdminTransactionReviewsListParams {
  const { limit, offset } = parseTradeAdminListPage(sp);
  const st = String(sp.get("status") ?? "").trim();
  const status = (ADMIN_REVIEW_STATUS_TABS as readonly string[]).includes(st) ? (st as AdminReviewStatusTab) : "";
  const ty = String(sp.get("type") ?? "").trim();
  const type = (ADMIN_REVIEW_PUBLIC_TYPES as readonly string[]).includes(ty)
    ? (ty as AdminTransactionReviewsListParams["type"])
    : "";
  const ro = String(sp.get("role") ?? "").trim();
  const role = ro === "buyer_to_seller" || ro === "seller_to_buyer" ? ro : "";
  return { limit, offset, q: sanitizeAdminListSearch(sp.get("q")), status, type, role };
}

export type AdminReviewStatusCounts = Record<"all" | "visible" | "hidden" | "disputed", number>;

/* eslint-disable @typescript-eslint/no-explicit-any -- 관리자 API 서비스 롤 클라이언트(제네릭 스키마 없음) */
async function loadHiddenReviewIds(sbAny: any): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const { data, error } = await sbAny
    .from("transaction_reviews")
    .select("id")
    .eq("is_hidden_by_admin", true)
    .limit(ADMIN_HIDDEN_REVIEW_ID_LIMIT + 1);
  if (error) return { ok: false, error: String(error.message ?? "hidden_ids_failed") };
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length > ADMIN_HIDDEN_REVIEW_ID_LIMIT) return { ok: false, error: "hidden_review_ids_over_limit" };
  return { ok: true, ids };
}

export async function listAdminTransactionReviewRows(
  sbAny: any,
  p: AdminTransactionReviewsListParams
): Promise<
  { ok: true; rows: TransactionReviewDbRow[]; total: number; counts: AdminReviewStatusCounts } | { ok: false; error: string }
> {
  let hiddenIds: string[] | null = null;
  if (p.q) {
    const h = await loadHiddenReviewIds(sbAny);
    if (!h.ok) return h;
    hiddenIds = h.ids;
  }

  /** 상태 하나에 대한 조회 — null 이면 조회할 필요 없이 0건 */
  const build = (status: AdminReviewStatusTab, head: boolean) => {
    if (p.q && status === "hidden" && hiddenIds && hiddenIds.length === 0) return null;
    let query = sbAny
      .from(p.q ? ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW : "transaction_reviews")
      .select(
        head ? "id" : p.q ? ADMIN_TRANSACTION_REVIEW_SEARCH_VIEW_FIELDS : ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS,
        head ? { count: "exact", head: true } : { count: "exact" }
      );
    if (status === "disputed") query = query.eq("rating_status", "disputed");
    if (status === "visible" || status === "hidden") {
      if (!p.q) query = query.eq("is_hidden_by_admin", status === "hidden");
      else if (status === "hidden") query = query.in("id", hiddenIds ?? []);
      else if (hiddenIds && hiddenIds.length) query = query.not("id", "in", `(${hiddenIds.join(",")})`);
    }
    if (p.type) query = query.eq("public_review_type", p.type);
    if (p.role === "seller_to_buyer") query = query.eq("role_type", "seller_to_buyer");
    else if (p.role === "buyer_to_seller") query = query.or("role_type.is.null,role_type.neq.seller_to_buyer");

    if (p.q) {
      const like = `%${escapeAdminIlike(p.q)}%`;
      const ors = [
        `review_comment.ilike.${like}`,
        `post_title.ilike.${like}`,
        ...["reviewer", "reviewee"].flatMap((who) =>
          ["nickname", "display_name", "username"].map((col) => `${who}_${col}.ilike.${like}`)
        ),
      ];
      // 채팅(거래) 번호: 일부만 입력해도 찾는다 — 검색 뷰의 room_id_text(문자열) 부분 일치.
      if (/^[0-9a-f-]{4,}$/i.test(p.q)) ors.push(`room_id_text.ilike.${like}`);
      query = query.or(ors.join(","));
    }
    return query;
  };

  const countOf = async (status: AdminReviewStatusTab): Promise<{ n: number } | { error: string }> => {
    const q = build(status, true);
    if (!q) return { n: 0 };
    const { count, error } = await q;
    if (error) return { error: String(error.message ?? "count_failed") };
    return { n: typeof count === "number" ? count : 0 };
  };

  const listQ = build(p.status, false);
  const [listRes, cAll, cVisible, cHidden, cDisputed] = await Promise.all([
    listQ
      ? listQ.order("created_at", { ascending: false }).order("id", { ascending: false }).range(p.offset, p.offset + p.limit - 1)
      : Promise.resolve({ data: [], error: null, count: 0 }),
    countOf(""),
    countOf("visible"),
    countOf("hidden"),
    countOf("disputed"),
  ]);
  if (listRes.error) return { ok: false, error: String(listRes.error.message ?? "list_failed") };
  for (const c of [cAll, cVisible, cHidden, cDisputed]) if ("error" in c) return { ok: false, error: c.error };
  let rows = (listRes.data ?? []) as TransactionReviewDbRow[];

  // 검색 뷰 행 → 숨김 칸 보강 (한 페이지 분)
  if (p.q && rows.length) {
    const hidden = new Set(hiddenIds ?? []);
    rows = rows.map((r) => ({ ...r, is_hidden_by_admin: hidden.has(r.id) }));
  }
  const n = (c: { n: number } | { error: string }) => ("n" in c ? c.n : 0);
  return {
    ok: true,
    rows,
    total: typeof listRes.count === "number" ? listRes.count : rows.length,
    counts: { all: n(cAll), visible: n(cVisible), hidden: n(cHidden), disputed: n(cDisputed) },
  };
}

/** 목록 행 → 화면용 후기 (거래글 제목·닉네임·아이디 보강) — 한 페이지 분만 */
export async function enrichAdminTransactionReviews(sbAny: any, list: TransactionReviewDbRow[]): Promise<AdminReview[]> {
  const productIds = [...new Set(list.map((x) => x.product_id).filter(Boolean))];
  const userIds = [...new Set(list.flatMap((x) => [x.reviewer_id, x.reviewee_id]).filter(Boolean))];

  const postById = new Map<string, Record<string, unknown>>();
  if (productIds.length) {
    const { data: posts } = await sbAny.from(POSTS_TABLE_READ).select(POST_TRADE_RELATION_SELECT).in("id", productIds);
    (posts ?? []).forEach((row: Record<string, unknown>) => {
      const id = String(row.id ?? "");
      if (id) postById.set(id, row);
    });
    const missing = productIds.filter((id) => !postById.has(id));
    for (const mid of missing) {
      const { data: one } = await sbAny.from(POSTS_TABLE_READ).select(POST_TRADE_RELATION_SELECT).eq("id", mid).maybeSingle();
      if (one) postById.set(String(mid), one as Record<string, unknown>);
    }
  }

  const nicknameById = await batchNicknamesByUserIds(sbAny, userIds);
  const identityById = await batchUserIdentityByUserIds(sbAny, userIds);
  const reviews = list.map((r) => mapTransactionReviewRowToAdminReview(r, postById.get(r.product_id), nicknameById));
  reviews.forEach((review) => {
    review.reviewerUsername = identityById[review.reviewerId]?.username ?? null;
    review.reviewerDisplayName = identityById[review.reviewerId]?.displayName ?? null;
    review.targetUsername = identityById[review.targetUserId]?.username ?? null;
    review.targetDisplayName = identityById[review.targetUserId]?.displayName ?? null;
    const role = review.role;
    const sellerId = role === "seller_to_buyer" ? review.reviewerId : review.targetUserId;
    const buyerId = role === "buyer_to_seller" ? review.reviewerId : review.targetUserId;
    review.sellerUsername = identityById[sellerId]?.username ?? null;
    review.buyerUsername = identityById[buyerId]?.username ?? null;
  });
  return reviews;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

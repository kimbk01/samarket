import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";

import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { batchNicknamesByUserIds, batchUserIdentityByUserIds } from "@/lib/admin-reviews/batch-nicknames-server";
import {
  mapTransactionReviewRowToAdminReview,
  type TransactionReviewDbRow,
} from "@/lib/admin-reviews/map-transaction-review-to-admin";
import {
  ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS,
  enrichAdminTransactionReviews,
  listAdminTransactionReviewRows,
  parseAdminTransactionReviewsListParams,
} from "@/lib/admin-reviews/admin-transaction-reviews-list";
import { POST_TRADE_RELATION_SELECT } from "@/lib/posts/post-query-select";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { loadAdminTransactionReviewLogs } from "@/lib/admin-reviews/admin-transaction-review-logs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SELECT_FIELDS = ADMIN_TRANSACTION_REVIEW_SELECT_FIELDS;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 서비스 롤 클라이언트 (스키마 제네릭 없음)
type AdminReviewsDb = import("@supabase/supabase-js").SupabaseClient<any>;

/**
 * 목록 (R7 목록 표준) — query/body: limit(20/50/100, 그 외 50) · offset · q · status(visible·hidden·disputed) · type(good·normal·bad) · role
 * → `{ ok, reviews, total(count: "exact"), counts(상태 탭 건수), limit, offset }`. DB 에서 필터·페이지 (고정 500건 상한 없음).
 * 서비스 롤만 사용 (재감사 v2 V-6: 익명 키 대체 조회 제거) — requireTradeAdmin 게이트의 서비스 클라이언트.
 */
async function listResponse(sbAny: AdminReviewsDb, sp: URLSearchParams) {
  const params = parseAdminTransactionReviewsListParams(sp);
  const listed = await listAdminTransactionReviewRows(sbAny, params);
  if (!listed.ok) return NextResponse.json({ ok: false, error: listed.error }, { status: 500 });
  const reviews = await enrichAdminTransactionReviews(sbAny, listed.rows);
  return NextResponse.json({
    ok: true,
    reviews,
    total: listed.total,
    counts: listed.counts,
    limit: params.limit,
    offset: params.offset,
  });
}

/** GET 목록 — 관리자 「거래 후기」 화면 */
export async function GET(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  return listResponse(admin.sb as AdminReviewsDb, req.nextUrl.searchParams);
}

export async function POST(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  let body: { reviewId?: string; limit?: unknown; offset?: unknown; q?: unknown; status?: unknown; type?: unknown; role?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: await adminServerText("admin_api_json_body_needed") }, { status: 400 });
  }
  const reviewId = typeof body.reviewId === "string" ? body.reviewId.trim() : "";

  const sbAny = admin.sb as AdminReviewsDb;

  if (reviewId) {
    const { data: row, error } = await sbAny
      .from("transaction_reviews")
      .select(SELECT_FIELDS)
      .eq("id", reviewId)
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!row) {
      return NextResponse.json({ review: null });
    }
    const r = row as TransactionReviewDbRow;
    const { data: post } = await sbAny.from(POSTS_TABLE_READ).select(POST_TRADE_RELATION_SELECT).eq("id", r.product_id).maybeSingle();
    const postRow = (post as Record<string, unknown> | null) ?? undefined;
    const nick = await batchNicknamesByUserIds(sbAny, [r.reviewer_id, r.reviewee_id]);
    const identityById = await batchUserIdentityByUserIds(sbAny, [r.reviewer_id, r.reviewee_id]);
    const review = mapTransactionReviewRowToAdminReview(r, postRow, nick);
    review.reviewerUsername = identityById[r.reviewer_id]?.username ?? null;
    review.reviewerDisplayName = identityById[r.reviewer_id]?.displayName ?? null;
    review.targetUsername = identityById[r.reviewee_id]?.username ?? null;
    review.targetDisplayName = identityById[r.reviewee_id]?.displayName ?? null;
    const role = review.role;
    const sellerId = role === "seller_to_buyer" ? r.reviewer_id : r.reviewee_id;
    const buyerId = role === "buyer_to_seller" ? r.reviewer_id : r.reviewee_id;
    review.sellerUsername = identityById[sellerId]?.username ?? null;
    review.buyerUsername = identityById[buyerId]?.username ?? null;
    // 재감사 v2 V-3: 조치 이력 = 운영 기록(audit_logs, target_type transaction_review)
    const logs = await loadAdminTransactionReviewLogs(sbAny, r.id);
    if (!logs.ok) return NextResponse.json({ error: logs.error }, { status: 500 });
    return NextResponse.json({ review, logs: logs.logs });
  }

  // 목록 (본문 키 = GET 쿼리 키)
  const sp = new URLSearchParams();
  for (const k of ["limit", "offset", "q", "status", "type", "role"] as const) {
    const v = body[k];
    if (typeof v === "string" || typeof v === "number") sp.set(k, String(v));
  }
  return listResponse(sbAny, sp);
}

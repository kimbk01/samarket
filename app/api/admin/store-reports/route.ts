import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { loadActorLabels } from "@/lib/admin-business/load-store-hub-summary";
import { deliveryListRange, parseDeliveryListPageIfRequested } from "@/lib/admin/delivery-list/delivery-list-page";
import {
  ADMIN_STORE_REPORT_REASONS,
  ADMIN_STORE_REPORT_STATUSES,
  adminStoreIdsMatchingName,
  adminStoreModerationSearchOr,
  parseAdminStoreModerationListFilters,
} from "@/lib/admin-business/admin-store-moderation-list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: 매장·상품 신고 목록
 * - `limit`/`offset` 이 있으면 서버 페이지(R7): 20/50/100 · `total`(count exact) — 고정 상한 없음.
 * - 없으면 예전 응답(최근 400건) 그대로 — 매장 허브 요약·포인트 대기·배달 신고 화면 호환.
 * - `focus_position=<신고 id>` → `{ position }` (같은 정렬·매장 필터에서 앞선 건수, 없으면 null) — 딥링크 강조용.
 */
export async function GET(req: NextRequest) {
  // 감사 v2 매장-10: 보기·처리 같은 권한 — 매장·상품 신고 목록도 처리 PATCH 와 같은 `business` 키
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const storeIdFilter = req.nextUrl.searchParams.get("store_id")?.trim() || "";
  /**
   * `status=open` = 관리자 처리 대기(처리 대기 카드 숫자와 같은 조건). 감사 v2 매장-8: actioned·dismissed 도 거른다.
   * 없거나 다른 값 = 전체 (예전 호출자 호환). `reason`·`from`/`to`(필리핀 날짜)·`q`(매장 이름·신고 내용).
   */
  const f = parseAdminStoreModerationListFilters(req.nextUrl.searchParams, {
    statuses: ADMIN_STORE_REPORT_STATUSES,
    extraKey: "reason",
    extras: ADMIN_STORE_REPORT_REASONS,
  });
  const statusFilter = f.status;

  // 딥링크 강조 신고의 목록 위치 — 같은 정렬(최신순 · id 내림)·같은 매장 필터에서 앞에 있는 건수.
  // 화면이 이 위치로 쪽을 옮겨 첫 쪽 밖 신고도 강조한다 (예전 400건 목록과 같은 동작).
  const focusId = req.nextUrl.searchParams.get("focus_position")?.trim() || "";
  if (focusId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(focusId)) {
      return NextResponse.json({ ok: true, position: null });
    }
    // 목록과 같은 거름(사유·기간·검색)을 그대로 적용 — 거름 밖 신고면 위치 없음 (DIPICK 감사 v2 재감사)
    const searchOr = f.q ? adminStoreModerationSearchOr(f.q, ["message"], await adminStoreIdsMatchingName(sb, f.q)) : null;
    let tq = sb.from("store_reports").select("id, created_at, store_id, status").eq("id", focusId);
    if (f.extra) tq = tq.eq("reason_type", f.extra);
    if (f.fromIso) tq = tq.gte("created_at", f.fromIso);
    if (f.toIso) tq = tq.lt("created_at", f.toIso);
    if (searchOr) tq = tq.or(searchOr);
    const { data: target, error: tErr } = await tq.maybeSingle();
    if (tErr) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    if (
      !target ||
      (storeIdFilter && target.store_id !== storeIdFilter) ||
      (statusFilter && target.status !== statusFilter)
    ) {
      return NextResponse.json({ ok: true, position: null });
    }
    const at = String(target.created_at);
    let pq = sb
      .from("store_reports")
      .select("id", { count: "exact", head: true })
      .or(`created_at.gt.${at},and(created_at.eq.${at},id.gt.${focusId})`);
    if (storeIdFilter) pq = pq.eq("store_id", storeIdFilter);
    if (statusFilter) pq = pq.eq("status", statusFilter);
    if (f.extra) pq = pq.eq("reason_type", f.extra);
    if (f.fromIso) pq = pq.gte("created_at", f.fromIso);
    if (f.toIso) pq = pq.lt("created_at", f.toIso);
    const { count, error: pErr } = await (searchOr ? pq.or(searchOr) : pq);
    if (pErr) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    return NextResponse.json({ ok: true, position: count ?? 0 });
  }

  const page = parseDeliveryListPageIfRequested(req.nextUrl.searchParams);

  let q = sb
    .from("store_reports")
    .select(
      "id, reporter_user_id, target_type, target_id, store_id, reason_type, message, status, action_type, action_memo, reviewed_at, created_at",
      page ? { count: "exact" } : undefined
    )
    .order("created_at", { ascending: false });

  if (storeIdFilter) {
    q = q.eq("store_id", storeIdFilter);
  }
  if (statusFilter) {
    q = q.eq("status", statusFilter);
  }
  if (f.extra) q = q.eq("reason_type", f.extra);
  if (f.fromIso) q = q.gte("created_at", f.fromIso);
  if (f.toIso) q = q.lt("created_at", f.toIso);
  if (f.q) q = q.or(adminStoreModerationSearchOr(f.q, ["message"], await adminStoreIdsMatchingName(sb, f.q)));
  q = page ? q.order("id", { ascending: false }).range(...deliveryListRange(page)) : q.limit(400);

  const { data: rows, error, count } = await q;

  if (error) {
    if (error.message?.includes("store_reports") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    console.error("[admin/store-reports]", error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  const list = rows ?? [];
  const storeIds = [...new Set(list.map((r) => r.store_id as string))];
  const idsOfTarget = (type: string) =>
    [...new Set(list.filter((r) => r.target_type === type).map((r) => r.target_id as string))];
  const productIds = idsOfTarget("product");
  const reviewIds = idsOfTarget("review");

  // C-14: 서로 독립인 이름 조회는 동시에 (매장 이름·상품 이름·리뷰 내용·신고자 이름)
  const empty = Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null });
  const [storesRes, prodsRes, reviewsRes, reporterLabels] = await Promise.all([
    storeIds.length ? sb.from("stores").select("id, store_name").in("id", storeIds) : empty,
    productIds.length ? sb.from("store_products").select("id, title").in("id", productIds) : empty,
    reviewIds.length ? sb.from("store_reviews").select("id, content, status").in("id", reviewIds) : empty,
    // 신고자 이름 (UUID 는 기술 정보에서만)
    loadActorLabels(
      sb,
      list.map((r) => String(r.reporter_user_id ?? ""))
    ),
  ]);
  const names: Record<string, string> = {};
  for (const s of storesRes.data ?? []) names[s.id as string] = (s.store_name as string) ?? "";
  const productTitles: Record<string, string> = {};
  for (const p of prodsRes.data ?? []) productTitles[p.id as string] = (p.title as string) ?? "";
  /** T-10: 리뷰 신고 — 리뷰 내용 앞부분·지금 상태 (숨김 여부) */
  const reviews: Record<string, { content: string; status: string }> = {};
  for (const rv of reviewsRes.data ?? []) {
    reviews[rv.id as string] = {
      content: String(rv.content ?? "").slice(0, 200),
      status: String(rv.status ?? ""),
    };
  }

  return NextResponse.json({
    ok: true,
    store_id: storeIdFilter || null,
    ...(page ? { total: count ?? list.length, limit: page.limit, offset: page.offset } : {}),
    reports: list.map((r) => ({
      ...r,
      reporter_label: reporterLabels.get(String(r.reporter_user_id ?? "")) ?? null,
      store_name: names[r.store_id as string] ?? "",
      product_title:
        r.target_type === "product" ? productTitles[r.target_id as string] ?? "" : null,
      review_excerpt: r.target_type === "review" ? reviews[r.target_id as string]?.content ?? null : null,
      review_status: r.target_type === "review" ? reviews[r.target_id as string]?.status ?? null : null,
    })),
  });
}

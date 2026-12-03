import { NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { loadActorLabels } from "@/lib/admin-business/load-store-hub-summary";
import { deliveryListRange, parseDeliveryListPageIfRequested } from "@/lib/admin/delivery-list/delivery-list-page";
import {
  ADMIN_STORE_INQUIRY_STATUSES,
  ADMIN_STORE_INQUIRY_TYPES,
  adminStoresMatchingName,
  adminStoreModerationSearchOr,
  parseAdminStoreModerationListFilters,
} from "@/lib/admin-business/admin-store-moderation-list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * G3 — 답변한 사람: 답변자 id 가 관리자 계정(`admin_memberships`, 상태 무관 — 지금은 해제된 관리자도 그때는 관리자)이면 admin,
 * 그 밖은 owner (사장님이 바뀐 매장의 옛 사장님 답변도 owner). 답변이 없거나 답변자 칸이 빈 예전 행은 null.
 * `store_inquiries` 에 관리자 답변 표시용 칸이 따로 없어 답변자 id 로 판정한다.
 */
function answeredByRole(r: { answer?: unknown; answered_by_user_id?: unknown }, adminIds: ReadonlySet<string>): "owner" | "admin" | null {
  const by = String(r.answered_by_user_id ?? "").trim();
  if (!r.answer || !by) return null;
  return adminIds.has(by) ? "admin" : "owner";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 관리자: 전체 매장 문의 모니터링 — `?store_id=` 로 매장 필터 (LNK-2)
 * - `limit`/`offset` 이 있으면 서버 페이지(R7): 20/50/100 · `total`(count exact) — 고정 상한 없음.
 * - 없으면 예전 응답(최근 300건) 그대로.
 */
export async function GET(req: Request) {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const sp = new URL(req.url).searchParams;
  const storeIdFilter = (sp.get("store_id") ?? "").trim();
  /**
   * `status=open` = 사장님 답변 대기 (처리 대기 카드 숫자와 같은 조건). 감사 v2 매장-8: answered·closed 도 거른다.
   * 없거나 다른 값 = 전체 (예전 호출자 호환). `type`·`from`/`to`(필리핀 날짜)·`q`(매장 이름·제목·내용).
   */
  const f = parseAdminStoreModerationListFilters(sp, {
    statuses: ADMIN_STORE_INQUIRY_STATUSES,
    extraKey: "type",
    extras: ADMIN_STORE_INQUIRY_TYPES,
  });
  const statusFilter = f.status;
  const page = parseDeliveryListPageIfRequested(sp);
  if (storeIdFilter && !UUID_RE.test(storeIdFilter)) {
    return NextResponse.json({ ok: false, error: "invalid_store_id" }, { status: 400 });
  }

  let query = sb
    .from("store_inquiries")
    .select(
      "id, store_id, from_user_id, inquiry_type, subject, content, status, answer, answered_at, answered_by_user_id, created_at",
      page ? { count: "exact" } : undefined
    );
  if (storeIdFilter) query = query.eq("store_id", storeIdFilter);
  if (statusFilter) query = query.eq("status", statusFilter);
  if (f.extra) query = query.eq("inquiry_type", f.extra);
  if (f.fromIso) query = query.gte("created_at", f.fromIso);
  if (f.toIso) query = query.lt("created_at", f.toIso);
  /**
   * 검색: 이름이 맞는 매장을 이름·사장님 칸까지 한 번에 받아 아래 매장 보강에 다시 쓴다 (요청 예산 6 · 재감사 2026-12-03).
   * 목록 줄의 매장이 모두 여기 있으면 매장 보강 조회를 하지 않는다.
   */
  type StoreRow = { id: string; store_name?: string | null; owner_user_id?: string | null };
  let nameMatched: StoreRow[] | null = null;
  if (f.q) {
    nameMatched = await adminStoresMatchingName<StoreRow>(sb, f.q, "id, store_name, owner_user_id");
    query = query.or(
      adminStoreModerationSearchOr(f.q, ["subject", "content"], nameMatched ? nameMatched.map((r) => String(r.id)) : null)
    );
  }
  const ordered = query.order("created_at", { ascending: false });
  const { data: rows, error, count } = page
    ? await ordered.order("id", { ascending: false }).range(...deliveryListRange(page))
    : await ordered.limit(300);

  if (error) {
    if (error.message?.includes("store_inquiries") && error.message?.includes("does not exist")) {
      return NextResponse.json(
        { ok: false, error: "store_inquiries_table_missing" },
        { status: 503 }
      );
    }
    console.error("[admin/store-inquiries]", error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  const list = rows ?? [];
  const storeIds = [...new Set(list.map((r) => r.store_id as string))];
  const storeById: Record<string, string> = {};
  /** 어드민 감사 5단계 G3 — 답변한 사람 구분용 (같은 매장 조회에 칸만 추가 · 추가 요청 없음) */
  const ownerByStore: Record<string, string> = {};
  const knownStore = new Set<string>();
  const putStore = (s: StoreRow) => {
    const id = String(s.id);
    knownStore.add(id);
    storeById[id] = s.store_name ?? "";
    ownerByStore[id] = String(s.owner_user_id ?? "");
  };
  for (const s of nameMatched ?? []) putStore(s);
  const missingStoreIds = storeIds.filter((id) => !knownStore.has(id));
  if (missingStoreIds.length) {
    const { data: stores } = await sb.from("stores").select("id, store_name, owner_user_id").in("id", missingStoreIds);
    for (const s of (stores ?? []) as StoreRow[]) putStore(s);
  }

  const askerLabels = await loadActorLabels(
    sb,
    list.map((r) => String(r.from_user_id ?? ""))
  );

  // 지금 사장님이 아닌 답변자만 모아 관리자 표 1번 조회 (없으면 조회 없음). 조회 실패면 그 줄들은 「답한 사람」 칸을 비운다.
  const isCurrentOwnerAnswer = (r: (typeof list)[number]) =>
    Boolean(r.answer) && String(r.answered_by_user_id ?? "") !== "" &&
    ownerByStore[r.store_id as string] === String(r.answered_by_user_id);
  const candidateIds = [
    ...new Set(
      list
        .filter((r) => r.answer && r.answered_by_user_id && !isCurrentOwnerAnswer(r))
        .map((r) => String(r.answered_by_user_id))
    ),
  ];
  const adminIds = new Set<string>();
  let adminLookupFailed = false;
  if (candidateIds.length > 0) {
    const { data: admins, error: adminErr } = await sb
      .from("admin_memberships")
      .select("user_id")
      .in("user_id", candidateIds.slice(0, 500));
    if (adminErr) adminLookupFailed = true;
    for (const a of admins ?? []) adminIds.add(String((a as { user_id?: unknown }).user_id ?? ""));
  }

  return NextResponse.json({
    ok: true,
    ...(page ? { total: count ?? list.length, limit: page.limit, offset: page.offset } : {}),
    inquiries: list.map((r) => ({
      ...r,
      store_name: storeById[r.store_id as string] ?? "",
      from_user_label: askerLabels.get(String(r.from_user_id ?? "")) ?? null,
      answered_by_role: isCurrentOwnerAnswer(r) ? "owner" : adminLookupFailed ? null : answeredByRole(r, adminIds),
    })),
  });
}

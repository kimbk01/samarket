import { NextResponse } from "next/server";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import {
  loadOwnerMasterAddressBookMap,
} from "@/lib/admin/load-owner-address-book-for-stores";
import {
  parseStoredAddressBookPresentation,
  type AddressBookCardPresentation,
} from "@/lib/addresses/address-book-card-presentation";
import { ADMIN_ACTIONABLE_STORE_APPROVAL } from "@/lib/admin/admin-ops-actionable-status";
import { applyStoreApprovalStatusFilter } from "@/lib/admin/metrics/admin-metric-filters";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADMIN_STORES_COUNT_STATUSES,
  buildAdminStoresSearchOrFilter,
  buildAdminStoresStatusCounts,
  parseAdminStoresPaging,
  sanitizeAdminStoresSearchTerm,
  parseAdminStoresExtraFilters,
  applyAdminStoresExtraFilters,
  summarizeAdminStoreMenuStats,
  summarizeAdminStoreAdLinks,
  ADMIN_STORES_SELECT_ALL_MAX,
  parseAdminStoresReviewScope,
  applyAdminStoresReviewScope,
  parseAdminStoresSort,
  adminStoresSortOrder,
  pickLatestStoreReviewDecisions,
  ADMIN_STORE_REVIEW_DECISION_AUDIT_ACTIONS,
  type AdminStoresExtraFilters,
  type AdminStoresPaging,
  type AdminStoresSort,
} from "@/lib/admin-business/admin-stores-list-query";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let adminStoresSelectAttemptStart = 0;

/**
 * P-3 (DIPICK 최종 감사 · Owner 권장안 승인): 사장님 개인 전화(`stores.phone`·인증 시각)와
 * 사장님 기본 주소록 대체(`loadOwnerMasterAddressBookMap`)는 `business` 권한 관리자에게만 내려준다.
 * 없으면 그 칸을 빼고 `owner_contact_restricted: true` — 화면은 「권한 필요」 로 보인다.
 */
const OWNER_CONTACT_FIELDS = ["phone", "phone_verified_at"] as const;

function stripOwnerContact<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row, owner_contact_restricted: true };
  for (const k of OWNER_CONTACT_FIELDS) delete out[k];
  return out as T;
}

/** 관리자: 매장 목록 + 판매권한 요약 */
export async function GET(req: Request) {
  const actorGate = await requireAdminApiActor();
  if (!actorGate.ok) return actorGate.response;
  const canSeeOwnerContact =
    actorGate.actor.isSuperAdmin || permissionKeyAllowed(actorGate.actor.permissions, "business");
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status")?.trim();
  const qRaw = searchParams.get("q")?.trim() ?? "";
  const qText = qRaw.replace(/^@+/, "").trim();

  // FD2: Production has no stores.applicant_nickname — never select it.
  // Nickname comes from profiles join below (same as /api/me/stores).
  const selectAttempts = [
    // 매장 신청 v2 (2026-11-10) — 매장 전화 인증 시각·지점명·실제 영업장 주소
    [
      "id, store_name, branch_name, slug, owner_user_id, approval_status, is_visible, business_type, store_kind",
      "store_category_id, store_topic_id, owner_can_edit_store_identity",
      "description, application_request_note, application_address_book, kakao_id, phone, phone_verified_at, email, website_url, region, city, district",
      "address_line1, address_line2, formatted_address, place_id, lat, lng, delivery_radius_km, profile_image_url",
      "created_at, updated_at, approved_at, rejected_reason, revision_note, suspended_reason",
      "store_categories ( name, name_en, slug ), store_topics ( name, name_en, slug )",
    ].join(", "),
    [
      "id, store_name, slug, owner_user_id, approval_status, is_visible, business_type, store_kind",
      "store_category_id, store_topic_id, owner_can_edit_store_identity",
      "description, application_request_note, application_address_book, kakao_id, phone, email, website_url, region, city, district",
      "address_line1, address_line2, lat, lng, delivery_radius_km, profile_image_url",
      "created_at, updated_at, approved_at, rejected_reason, revision_note, suspended_reason",
      "store_categories ( name, name_en, slug ), store_topics ( name, name_en, slug )",
    ].join(", "),
    [
      "id, store_name, slug, owner_user_id, approval_status, is_visible, business_type, store_kind",
      "store_category_id, store_topic_id, owner_can_edit_store_identity",
      "description, kakao_id, phone, email, website_url, region, city, district",
      "address_line1, address_line2, lat, lng, delivery_radius_km, profile_image_url",
      "created_at, updated_at, approved_at, rejected_reason, revision_note, suspended_reason",
      "store_categories ( name, name_en, slug ), store_topics ( name, name_en, slug )",
    ].join(", "),
    [
      "id, store_name, slug, owner_user_id, approval_status, is_visible, business_type",
      "store_category_id, store_topic_id, owner_can_edit_store_identity",
      "description, kakao_id, phone, email, website_url, region, city, district",
      "address_line1, address_line2, lat, lng, profile_image_url",
      "created_at, updated_at, approved_at, rejected_reason, revision_note, suspended_reason",
      "store_categories ( name ), store_topics ( name )",
    ].join(", "),
  ] as const;

  const selectOrder = [
    ...selectAttempts.slice(adminStoresSelectAttemptStart),
    ...selectAttempts.slice(0, adminStoresSelectAttemptStart),
  ];

  // DEF-15 — `?page=` 가 있으면 서버 페이지네이션 + 전체 건수 집계 (입점 심사 화면).
  const paging = parseAdminStoresPaging(searchParams);
  if (paging) {
    return respondPaged(sb, {
      paging,
      status: status ?? "",
      qText,
      selectOrder,
      selectAttempts,
      extra: parseAdminStoresExtraFilters(searchParams),
      // 3-C L-10 — 「전체 결과 선택」: 같은 필터로 서버가 id 목록을 확정해 반환 (페이지 무관)
      selectAll: searchParams.get("select_all") === "1",
      // 5-E — 입점 심사 범위(`scope=review`): 샘플 제외 + 처리자/처리일
      reviewScope: parseAdminStoresReviewScope(searchParams),
      sort: parseAdminStoresSort(searchParams),
      canSeeOwnerContact,
    });
  }

  let stores: unknown[] | null = null;
  let error: { message: string } | null = null;
  for (const sel of selectOrder) {
    const result = await sb
      .from("stores")
      .select(sel)
      .order("created_at", { ascending: false })
      .limit(300);
    if (!result.error) {
      stores = Array.isArray(result.data) ? (result.data as unknown[]) : [];
      error = null;
      const idx = selectAttempts.indexOf(sel);
      if (idx >= 0) adminStoresSelectAttemptStart = idx;
      break;
    }
    error = result.error;
  }
  if (error) {
    console.error("[admin/stores GET]", error);
    return internalErrorResponse("load_failed", "[/api/admin/stores GET]", error, 500);
  }

  const list: AdminStoreListRow[] = Array.isArray(stores)
    ? (stores as unknown as AdminStoreListRow[])
    : [];

  const ids = list.map((s) => s.id);
  const ownerIds = [...new Set(list.map((s) => String(s.owner_user_id ?? "").trim()).filter(Boolean))];

  const [profsRes, permsRes] = await Promise.all([
    ownerIds.length > 0
      ? sb.from("profiles").select("id, display_name, nickname, username").in("id", ownerIds)
      : Promise.resolve({
          data: null as
            | { id: string; display_name: string | null; nickname: string | null; username: string | null }[]
            | null,
          error: null,
        }),
    ids.length > 0
      ? sb
          .from("store_sales_permissions")
          .select("store_id, allowed_to_sell, sales_status, approved_at, rejection_reason, suspension_reason")
          .in("store_id", ids)
      : Promise.resolve({ data: null as Record<string, unknown>[] | null }),
  ]);
  // E-6: 판매 권한 조회 실패를 「권한 없음」 처럼 숨기지 않는다.
  if ("error" in permsRes && permsRes.error) {
    console.error("[admin/stores GET] sales permissions", permsRes.error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  const nickByOwner = new Map<string, string>();
  const usernameByOwner = new Map<string, string>();
  if (!profsRes.error && profsRes.data) {
    for (const p of profsRes.data) {
      const id = typeof p.id === "string" ? p.id : "";
      const display = typeof (p as any).display_name === "string" ? String((p as any).display_name).trim() : "";
      const legacy = typeof (p as any).nickname === "string" ? String((p as any).nickname).trim() : "";
      const username = typeof (p as any).username === "string" ? String((p as any).username).trim() : "";
      const label = labelFromDisplayAndUsername(display || legacy, username).trim();
      if (id && label) nickByOwner.set(id, label);
      if (id && username) usernameByOwner.set(id, username.replace(/^@+/, ""));
    }
  }

  const listWithApplicant = list.map((s) => {
    const oid = String(s.owner_user_id ?? "").trim();
    const fromProfile = oid ? nickByOwner.get(oid) : undefined;
    const ownerUsername = oid ? usernameByOwner.get(oid) : undefined;
    const fromCol = String((s as { applicant_nickname?: unknown }).applicant_nickname ?? "").trim();
    const ownerHandle = ownerUsername ? `@${ownerUsername}` : null;
    return {
      ...s,
      store_name: String((s as any).store_name ?? "").trim(),
      applicant_nickname: fromCol || fromProfile || null,
      owner_username: ownerUsername ?? null,
      owner_handle: ownerHandle,
    };
  });

  const filteredListWithApplicant = qText
    ? listWithApplicant.filter((s) => {
        const qLower = qText.toLowerCase();
        const id = String((s as { id?: unknown }).id ?? "").trim().toLowerCase();
        const ownerId = String((s as { owner_user_id?: unknown }).owner_user_id ?? "")
          .trim()
          .toLowerCase();
        const handle = String((s as any).owner_handle ?? "").trim().toLowerCase().replace(/^@+/, "");
        const storeName = String((s as any).store_name ?? "").trim().toLowerCase();
        const slug = String((s as any).slug ?? "").trim().toLowerCase();
        const phone = String((s as any).phone ?? "").trim().toLowerCase();
        const kakao = String((s as any).kakao_id ?? "").trim().toLowerCase();
        const applicant = String((s as any).applicant_nickname ?? "").trim().toLowerCase();
        const requestNote = String((s as any).application_request_note ?? "").trim().toLowerCase();
        const categoryId = String((s as { store_category_id?: unknown }).store_category_id ?? "")
          .trim()
          .toLowerCase();
        const topicId = String((s as { store_topic_id?: unknown }).store_topic_id ?? "")
          .trim()
          .toLowerCase();
        return (
          id.includes(qLower) ||
          ownerId.includes(qLower) ||
          categoryId.includes(qLower) ||
          topicId.includes(qLower) ||
          storeName.includes(qLower) ||
          slug.includes(qLower) ||
          phone.includes(qLower) ||
          kakao.includes(qLower) ||
          applicant.includes(qLower) ||
          requestNote.includes(qLower) ||
          handle.includes(qLower)
        );
      })
    : listWithApplicant;

  const statusFilteredList =
    status && status !== "all"
      ? status === "actionable"
        ? filteredListWithApplicant.filter((s) =>
            (ADMIN_ACTIONABLE_STORE_APPROVAL as readonly string[]).includes(
              String((s as { approval_status?: unknown }).approval_status ?? "")
            )
          )
        : filteredListWithApplicant.filter(
            (s) => String((s as { approval_status?: unknown }).approval_status ?? "") === status
          )
      : filteredListWithApplicant;

  const statusCounts: Record<string, number> = {
    all: filteredListWithApplicant.length,
    actionable: 0,
    pending: 0,
    under_review: 0,
    revision_requested: 0,
    approved: 0,
    rejected: 0,
    suspended: 0,
  };
  for (const r of filteredListWithApplicant) {
    const st = String((r as { approval_status?: unknown }).approval_status ?? "").trim();
    if (st && Object.prototype.hasOwnProperty.call(statusCounts, st)) {
      statusCounts[st] = (statusCounts[st] ?? 0) + 1;
    }
  }
  statusCounts.actionable =
    (statusCounts.pending ?? 0) + (statusCounts.under_review ?? 0);

  return NextResponse.json({
    ok: true,
    stores: await enrichAdminStoreRows(sb, statusFilteredList, permsRes.data ?? [], canSeeOwnerContact),
    counts: statusCounts,
  });
}

type AdminStoreListRow = { id: string } & Record<string, unknown>;

/** 판매 권한 + 신청 주소록 카드(없으면 사장님 기본 주소록) 붙이기 — 목록·페이지 모드 공용. */
async function enrichAdminStoreRows(
  sb: SupabaseClient,
  rows: AdminStoreListRow[],
  perms: Record<string, unknown>[],
  canSeeOwnerContact: boolean
): Promise<AdminStoreListRow[]> {
  const permByStore: Record<string, Record<string, unknown>> = {};
  for (const p of perms) {
    const sid = p.store_id as string;
    permByStore[sid] = p as Record<string, unknown>;
  }

  const ownersNeedingBookFallback = [
    ...new Set(
      rows
        .filter(
          (s) =>
            !parseStoredAddressBookPresentation(
              (s as { application_address_book?: unknown }).application_address_book
            )
        )
        .map((s) => String((s as { owner_user_id?: unknown }).owner_user_id ?? "").trim())
        .filter(Boolean)
    ),
  ];
  let ownerBookFallback = new Map<string, AddressBookCardPresentation>();
  // P-3: 사장님 개인 기본 주소록 대체는 business 권한일 때만 (신청 때 저장한 주소 카드는 그대로)
  if (canSeeOwnerContact && ownersNeedingBookFallback.length > 0) {
    try {
      ownerBookFallback = await loadOwnerMasterAddressBookMap(sb, ownersNeedingBookFallback);
    } catch (err) {
      console.error("[admin/stores GET] owner address book fallback", err);
    }
  }

  return rows.map((s) => {
    const storedBook = parseStoredAddressBookPresentation(
      (s as { application_address_book?: unknown }).application_address_book
    );
    const ownerId = String((s as { owner_user_id?: unknown }).owner_user_id ?? "").trim();
    const application_address_book =
      storedBook ?? (ownerId ? ownerBookFallback.get(ownerId) ?? null : null);
    const row = {
      ...s,
      application_address_book,
      sales_permission: permByStore[s.id] ?? null,
    };
    return canSeeOwnerContact ? row : stripOwnerContact(row);
  });
}

type ProfileLite = {
  id: string;
  display_name: string | null;
  nickname: string | null;
  username: string | null;
};

function applicantFields(s: AdminStoreListRow, prof: ProfileLite | undefined) {
  const display = String(prof?.display_name ?? "").trim();
  const legacy = String(prof?.nickname ?? "").trim();
  const username = String(prof?.username ?? "").trim().replace(/^@+/, "");
  const label = prof ? labelFromDisplayAndUsername(display || legacy, username).trim() : "";
  return {
    ...s,
    store_name: String(s.store_name ?? "").trim(),
    applicant_nickname: label || null,
    owner_username: username || null,
    owner_handle: username ? `@${username}` : null,
  };
}

/** DEF-15 — 서버 페이지네이션: 검색·상태 필터를 DB 에서 적용하고, 상태 탭 건수는 head count 로 집계. */
async function respondPaged(
  sb: SupabaseClient,
  input: {
    paging: AdminStoresPaging;
    status: string;
    qText: string;
    selectOrder: readonly string[];
    selectAttempts: readonly string[];
    extra: AdminStoresExtraFilters;
    selectAll: boolean;
    reviewScope: boolean;
    sort: AdminStoresSort;
    canSeeOwnerContact: boolean;
  }
): Promise<NextResponse> {
  const { paging, status, qText, extra, reviewScope } = input;
  const term = sanitizeAdminStoresSearchTerm(qText);

  // 사장님 닉네임·핸들 검색 → owner id 로 변환
  let ownerIds: string[] = [];
  if (term) {
    const like = `%${term}%`;
    const { data: profs } = await sb
      .from("profiles")
      .select("id")
      .or(`username.ilike.${like},nickname.ilike.${like},display_name.ilike.${like}`)
      .limit(200);
    ownerIds = (profs ?? []).map((p) => String((p as { id?: unknown }).id ?? "")).filter(Boolean);
  }

  type Q = ReturnType<ReturnType<SupabaseClient["from"]>["select"]>;
  const runWithSearch = async (
    build: (
      orFilter: string | null
    ) => PromiseLike<{ data?: unknown; error: { message: string } | null; count?: number | null }>
  ) => {
    let res = await build(buildAdminStoresSearchOrFilter(term, ownerIds, { includeRequestNote: true }));
    if (res.error && term && /application_request_note/i.test(res.error.message)) {
      res = await build(buildAdminStoresSearchOrFilter(term, ownerIds, { includeRequestNote: false }));
    }
    return res;
  };
  // 상태 필터 = 처리 대기 레지스트리 「입점 심사 대기」와 같은 함수 (applyStoreApprovalStatusFilter)
  const applyStatus = (q: Q): Q => applyStoreApprovalStatusFilter(q, status) as Q;
  // 3-C L-2·L-3 — 유형(store_kind)·1차/2차 업종 필터 (목록·건수·전체 결과 id 공용)
  // 5-E — 입점 심사 범위면 샘플 제외 (목록·건수·전체 결과 id 공용)
  const applyExtra = (q: Q): Q =>
    applyAdminStoresReviewScope(applyAdminStoresExtraFilters(q as never, extra) as never, reviewScope) as Q;
  const applySort = (q: Q): Q => {
    let out = q;
    for (const o of adminStoresSortOrder(input.sort)) out = out.order(o.column, { ascending: o.ascending }) as Q;
    return out;
  };

  if (input.selectAll) {
    const res = await runWithSearch((orFilter) => {
      let q = sb.from("stores").select("id", { count: "exact" }) as Q;
      if (orFilter) q = q.or(orFilter) as Q;
      q = applyExtra(applyStatus(q));
      return applySort(q).range(0, ADMIN_STORES_SELECT_ALL_MAX - 1);
    });
    if (res.error) {
      console.error("[admin/stores GET select_all]", res.error);
      return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    }
    const ids = (Array.isArray(res.data) ? res.data : [])
      .map((r) => String((r as { id?: unknown }).id ?? ""))
      .filter(Boolean);
    const matched = typeof res.count === "number" ? res.count : ids.length;
    return NextResponse.json({
      ok: true,
      ids,
      total: matched,
      truncated: matched > ids.length,
      max: ADMIN_STORES_SELECT_ALL_MAX,
    });
  }

  let pageRows: AdminStoreListRow[] = [];
  let total = 0;
  let lastError: { message: string } | null = null;
  for (const sel of input.selectOrder) {
    const res = await runWithSearch((orFilter) => {
      let q = sb.from("stores").select(sel, { count: "exact" }) as Q;
      if (orFilter) q = q.or(orFilter) as Q;
      q = applyExtra(applyStatus(q));
      return applySort(q).range(paging.from, paging.to);
    });
    if (!res.error) {
      pageRows = (Array.isArray(res.data) ? res.data : []) as AdminStoreListRow[];
      total = typeof res.count === "number" ? res.count : pageRows.length;
      lastError = null;
      const idx = input.selectAttempts.indexOf(sel);
      if (idx >= 0) adminStoresSelectAttemptStart = idx;
      break;
    }
    lastError = res.error;
  }
  if (lastError) {
    console.error("[admin/stores GET paged]", lastError);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }

  // C-3: 상태 칩 숫자 = DB 함수 1번 (`admin_store_approval_status_counts`), 함수가 없으면 예전 head count 7번.
  // E-6: 숫자 조회가 실패하면 counts = null → 화면 「확인 못 함」 (0 으로 숨기지 않음).
  const counts = await loadAdminStoreStatusCounts(sb, {
    term,
    ownerIds,
    extra,
    reviewScope,
    legacy: () =>
      Promise.all(
        [null, ...ADMIN_STORES_COUNT_STATUSES].map((st) =>
          runWithSearch((orFilter) => {
            let q = sb.from("stores").select("id", { count: "exact", head: true }) as Q;
            if (orFilter) q = q.or(orFilter) as Q;
            if (st) q = q.eq("approval_status", st) as Q;
            return applyExtra(q);
          })
        )
      ),
  });

  const ids = pageRows.map((s) => s.id);
  const pageOwnerIds = [
    ...new Set(pageRows.map((s) => String(s.owner_user_id ?? "").trim()).filter(Boolean)),
  ];
  type StatRow = Record<string, unknown>;
  const emptyRows = Promise.resolve({ data: [] as StatRow[], error: null });
  const [profsRes, permsRes, productsRes, bannerAdsRes, paidAdsRes, reviewAuditRes] = await Promise.all([
    pageOwnerIds.length > 0
      ? sb.from("profiles").select("id, display_name, nickname, username").in("id", pageOwnerIds)
      : Promise.resolve({ data: [] as ProfileLite[], error: null }),
    ids.length > 0
      ? sb
          .from("store_sales_permissions")
          .select("store_id, allowed_to_sell, sales_status, approved_at, rejection_reason, suspension_reason")
          .in("store_id", ids)
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    // 3-C L-7 · L-9 — 페이지 행 id 로 1회씩 집계 (메뉴·옵션 수 · 연결 광고 건수)
    // C-3: 메뉴·옵션 수는 DB 함수가 세어 options_json 전체를 받지 않는다 (함수 없으면 예전 상품 행 조회).
    loadAdminStoreMenuStats(sb, ids),
    ids.length > 0
      ? sb.from("store_banner_ad_campaigns").select("store_id, lifecycle_status").in("store_id", ids)
      : emptyRows,
    ids.length > 0
      ? sb.from("store_paid_ad_campaigns").select("store_id, lifecycle_status").in("store_id", ids)
      : emptyRows,
    // 5-E — 처리자/처리일: 입점 심사 결정 감사 기록 (stores 에 처리자 컬럼 없음)
    reviewScope && ids.length > 0
      ? sb
          .from("audit_logs")
          .select("target_id, actor_id, action, created_at")
          .eq("target_type", "store")
          .in("target_id", ids)
          .in("action", [...ADMIN_STORE_REVIEW_DECISION_AUDIT_ACTIONS])
          .order("created_at", { ascending: false })
      : emptyRows,
  ]);
  if (reviewAuditRes.error) console.error("[admin/stores GET paged] review audit", reviewAuditRes.error);
  const reviewDecisions = pickLatestStoreReviewDecisions(
    (reviewAuditRes.error ? [] : reviewAuditRes.data ?? []) as StatRow[]
  );
  const deciderIds = [
    ...new Set([...reviewDecisions.values()].map((d) => d.actorId).filter((v): v is string => Boolean(v))),
  ];
  const deciderLabelById = new Map<string, string>();
  if (deciderIds.length > 0) {
    const { data: deciders, error: decidersErr } = await sb
      .from("profiles")
      .select("id, display_name, nickname, username")
      .in("id", deciderIds);
    if (decidersErr) console.error("[admin/stores GET paged] deciders", decidersErr);
    for (const p of (deciders ?? []) as ProfileLite[]) {
      const display = String(p.display_name ?? "").trim() || String(p.nickname ?? "").trim();
      const label = labelFromDisplayAndUsername(display, String(p.username ?? "").trim()).trim();
      if (label) deciderLabelById.set(String(p.id), label);
    }
  }
  if (permsRes.error) console.error("[admin/stores GET paged] sales permissions", permsRes.error);
  const menuStats = productsRes.stats;
  const adLinks = summarizeAdminStoreAdLinks([
    ...((bannerAdsRes.error ? [] : bannerAdsRes.data ?? []) as StatRow[]),
    ...((paidAdsRes.error ? [] : paidAdsRes.data ?? []) as StatRow[]),
  ]);
  const profById = new Map<string, ProfileLite>();
  for (const p of (profsRes.data ?? []) as ProfileLite[]) profById.set(String(p.id), p);
  const withApplicant = pageRows.map((s) => ({
    ...applicantFields(s, profById.get(String(s.owner_user_id ?? "").trim())),
    menu_count: menuStats ? menuStats.get(s.id)?.menu_count ?? 0 : null,
    option_count: menuStats ? menuStats.get(s.id)?.option_count ?? 0 : null,
    linked_ad_count: adLinks.get(s.id)?.linked_ad_count ?? 0,
    linked_ad_live_count: adLinks.get(s.id)?.linked_ad_live_count ?? 0,
    ...(reviewScope
      ? (() => {
          const d = reviewDecisions.get(s.id);
          return {
            review_decided_at: d?.at ?? null,
            review_decided_action: d?.action ?? null,
            review_decided_by: d?.actorId ? deciderLabelById.get(d.actorId) ?? null : null,
          };
        })()
      : {}),
  }));

  // E-6: 판매 권한 조회 실패를 「판매 권한 없음」 으로 숨기지 않는다 — 목록 전체를 실패로.
  if (permsRes.error) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });

  return NextResponse.json({
    ok: true,
    stores: await enrichAdminStoreRows(
      sb,
      withApplicant,
      (permsRes.data ?? []) as Record<string, unknown>[],
      input.canSeeOwnerContact
    ),
    counts,
    total,
    page: paging.page,
    pageSize: paging.pageSize,
  });
}

type CountRes = { count?: number | null; error: { message: string } | null };

/** C-3 · E-6 — 상태 칩 숫자 1번 조회 (DB 함수) · 함수 없으면 예전 조회 · 실패면 null. */
async function loadAdminStoreStatusCounts(
  sb: SupabaseClient,
  input: {
    term: string;
    ownerIds: readonly string[];
    extra: AdminStoresExtraFilters;
    reviewScope: boolean;
    legacy: () => Promise<CountRes[]>;
  }
): Promise<Record<string, number> | null> {
  const owners = input.ownerIds.filter((id) => UUID_RE.test(id)).slice(0, 200);
  const rpc = await sb.rpc("admin_store_approval_status_counts", {
    p_term: input.term || null,
    p_owner_ids: owners.length > 0 ? owners : null,
    p_kind: input.extra.kind,
    p_category_id: input.extra.categoryId,
    p_topic_id: input.extra.topicId,
    p_exclude_sample: input.reviewScope,
  });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const d = rpc.data as Record<string, unknown>;
    const byStatus: Partial<Record<(typeof ADMIN_STORES_COUNT_STATUSES)[number], number>> = {};
    for (const st of ADMIN_STORES_COUNT_STATUSES) byStatus[st] = Number(d[st]) || 0;
    return buildAdminStoresStatusCounts(byStatus, Number(d.all) || 0);
  }
  if (rpc.error && !isMissingRpcError(rpc.error)) {
    console.error("[admin/stores GET paged] status counts", rpc.error.message);
    return null;
  }
  const results = await input.legacy();
  if (results.some((r) => r.error)) {
    console.error("[admin/stores GET paged] status counts (legacy)", results.find((r) => r.error)?.error?.message);
    return null;
  }
  const [allRes, ...statusRes] = results;
  const byStatus: Partial<Record<(typeof ADMIN_STORES_COUNT_STATUSES)[number], number>> = {};
  ADMIN_STORES_COUNT_STATUSES.forEach((st, i) => {
    byStatus[st] = Number(statusRes[i]?.count) || 0;
  });
  return buildAdminStoresStatusCounts(byStatus, Number(allRes?.count) || 0);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** C-3 — 메뉴·옵션 수 (DB 함수 `admin_store_menu_stats`) · 함수 없으면 예전 상품 행 집계 · 실패면 stats = null. */
async function loadAdminStoreMenuStats(
  sb: SupabaseClient,
  ids: readonly string[]
): Promise<{ stats: Map<string, { menu_count: number; option_count: number }> | null }> {
  if (ids.length === 0) return { stats: new Map() };
  const rpc = await sb.rpc("admin_store_menu_stats", { p_store_ids: [...ids] });
  if (!rpc.error) {
    const out = new Map<string, { menu_count: number; option_count: number }>();
    for (const r of (Array.isArray(rpc.data) ? rpc.data : []) as Array<Record<string, unknown>>) {
      out.set(String(r.store_id ?? ""), {
        menu_count: Number(r.menu_count) || 0,
        option_count: Number(r.option_count) || 0,
      });
    }
    return { stats: out };
  }
  if (!isMissingRpcError(rpc.error)) {
    console.error("[admin/stores GET paged] menu stats", rpc.error.message);
    return { stats: null };
  }
  const legacy = await sb.from("store_products").select("store_id, product_status, options_json").in("store_id", [...ids]);
  if (legacy.error) {
    console.error("[admin/stores GET paged] menu stats (legacy)", legacy.error);
    return { stats: null };
  }
  return { stats: summarizeAdminStoreMenuStats((legacy.data ?? []) as Record<string, unknown>[]) };
}

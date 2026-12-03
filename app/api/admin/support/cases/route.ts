import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  countSupportCasesByTab,
  enrichSupportCasesForAdminDisplay,
  listSupportCasesForAdmin,
} from "@/lib/support/support-case-service";
import { isAdminSupportListFilter, isAdminSupportTab } from "@/lib/support/support-case-types";
import { getSupportCategoryGroup } from "@/lib/support/support-category-groups";
import { SUPPORT_REFERENCE_TYPES } from "@/lib/support/support-reference-authority";
import { parseSupportCaseKind, parseSupportCaseScope } from "@/lib/support/support-community-filter";
import { parseAdminListPage } from "@/lib/admin/pagination/parse-admin-list-page";
import { supportErrorHttpStatus } from "@/lib/support/support-display-labels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // RS-04: 고객지원 케이스 조회 = `support` 키 (중앙·거래·커뮤니티 문의 화면 공통)
  // 정보 공유 5단계 D7: 정보 공유 범위(`?group=community`)일 때만 `community` 키도 인정 — 그 범위가 아래 목록·건수 필터로 그대로 쓰인다
  const listScope = parseSupportCaseScope(req.nextUrl.searchParams.get("group"));
  const gate = await requireAdminPermissionInScope("support", listScope === "community" ? "community" : null);
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const sp = req.nextUrl.searchParams;
  const filterRaw = sp.get("filter")?.trim().toUpperCase() ?? "ALL";
  // DEF-03: whitelist = ADMIN_SUPPORT_LIST_FILTERS SSOT (legacy deep links).
  const filter = isAdminSupportListFilter(filterRaw) ? filterRaw : "ALL";
  // Console redesign: status tab + secondary filters (whitelisted).
  const tabRaw = sp.get("tab")?.trim().toUpperCase() ?? "";
  const tab = isAdminSupportTab(tabRaw) ? tabRaw : undefined;
  const audienceRaw = sp.get("audience")?.trim().toUpperCase() ?? "";
  const audience = audienceRaw === "MEMBER" || audienceRaw === "OWNER" ? audienceRaw : null;
  const group = getSupportCategoryGroup(sp.get("group"))?.id ?? null;
  // 커뮤니티 문의(`?group=community`)·이의신청(`?type=appeal`) — 없으면 기존 동작 그대로.
  const scope = parseSupportCaseScope(sp.get("group"));
  const kind = parseSupportCaseKind(sp.get("type"));
  const assigneeRaw = sp.get("assignee")?.trim().toUpperCase() ?? "";
  const assignee = assigneeRaw === "ME" || assigneeRaw === "UNASSIGNED" ? assigneeRaw : null;
  const stale = sp.get("stale") === "1";
  const search = sp.get("search")?.trim() ?? "";
  // Domain deep links (주문 상세 · 매장 허브) — whitelisted reference type, UUID ids only.
  const referenceTypeRaw = sp.get("reference_type")?.trim().toUpperCase() ?? "";
  const referenceType = (SUPPORT_REFERENCE_TYPES as readonly string[]).includes(referenceTypeRaw)
    ? referenceTypeRaw
    : null;
  const uuidOrNull = (v: string | null) =>
    v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()) ? v.trim() : null;
  const referenceId = uuidOrNull(sp.get("reference_id"));
  const ownerStoreId = uuidOrNull(sp.get("store_id"));
  // 재감사 v2 U-2: 마켓 회원 상세 「문의」 탭 — 이 회원이 낸 문의만
  const requesterUserId = uuidOrNull(sp.get("requester_user_id"));
  // Server-side pagination — `total` is the exact count for the active filter set.
  const page = parseAdminListPage(sp);

  // 최종 점검 L6: 권한 확인이 이미 본 관리자 id 를 쓴다(인증 조회 1번)
  const adminUserId: string | null = assignee === "ME" ? gate.actor.userId : null;
  // `tabCounts=1` 이면 같은 조건(범위·필터·검색 — 탭만 뺌)의 탭별 건수(`tabCounts`)를 목록과 병렬로 센다 — 그때는 전체 기준
  // `counts` 를 세지 않는다. 어드민 감사 5단계 NS2: 공통 고객센터도 같은 방식(예전에는 범위가 있을 때만 · 필터를 걸어도 전체 숫자).
  // 지금 탭은 목록 total 로 채워 숫자 쿼리 4개(예전 5개). `tabCounts` 없는 옛 호출은 전체 기준 `counts` 그대로.
  const wantScopedTabCounts = sp.get("tabCounts") === "1";

  const [res, counts] = await Promise.all([
    listSupportCasesForAdmin(sb, {
      filter,
      tab,
      audience,
      group,
      assignee,
      adminUserId,
      stale,
      search,
      referenceType,
      referenceId,
      ownerStoreId,
      requesterUserId,
      scope,
      kind,
      limit: page.limit,
      offset: page.offset,
      tabCounts: wantScopedTabCounts,
    }),
    wantScopedTabCounts ? Promise.resolve(null) : countSupportCasesByTab(sb),
  ]);
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: supportErrorHttpStatus(res.error) });
  }
  const cases = await enrichSupportCasesForAdminDisplay(sb, res.cases);
  return NextResponse.json({
    ok: true,
    cases,
    counts,
    total: res.total,
    limit: res.limit,
    offset: res.offset,
    ...(wantScopedTabCounts ? { tabCounts: res.tabCounts ?? null } : {}),
  });
}

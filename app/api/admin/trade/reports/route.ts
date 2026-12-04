import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import {
  communityAdminUuidOrNull,
  parseCommunityAdminPeriodFromSearch,
} from "@/lib/admin/community-admin/community-admin-period";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import {
  applyTradeReportTabFilter,
  isTradeReportTab,
  TRADE_REPORT_TABS,
  type TradeReportTab,
} from "@/lib/admin/metrics/admin-metric-filters";
import {
  applyTradeReportScopeFilter,
  TRADE_REPORT_SCOPE_TARGET_TYPES,
  type TradeReportTableScope,
} from "@/lib/admin/trade-admin/trade-report-scope";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 거래 신고 + 대상 거래글 작성자 열 (마이그레이션 20270601150100, service_role 전용 조회 뷰) */
const TRADE_REPORTS_SELLER_VIEW = "admin_trade_reports_v";

/** 마켓 범위 대상만 (재감사 v2 R-1) — 채팅 신고는 거래 채팅 탭(채팅 신고 큐), 피드 광고·댓글은 전체 신고함 */
const TARGET_TYPES = new Set(["product", "post", "user"]);
const TABLE_SCOPES = Object.keys(TRADE_REPORT_SCOPE_TARGET_TYPES) as TradeReportTableScope[];

/**
 * GET /api/admin/trade/reports — 거래 신고 목록 (설계 v2 §C-4). 서버 조회·서버 건수 (브라우저 RLS 읽기 없음).
 * query: scope(post|user — 없으면 거래글+회원) · tab(open|sanctioned|rejected|all) · targetType · targetId · reporterId · sellerId ·
 *        period/from/to(접수일) · limit · offset
 * 마켓 범위 = `applyTradeReportScopeFilter` (재감사 v2 R-1 · 대시보드 신고 숫자와 같은 함수). 피드 광고·댓글·채팅 신고는 나오지 않는다.
 * 응답 `scopeCounts` = 위 탭(거래글·회원) 건수 — 지금 상태 탭 + 같은 거름 기준.
 * `counts=0` = 탭 건수·위 탭 건수를 세지 않는다(둘 다 null) — 회원 상세 옆 칸처럼 목록만 쓰는 화면 (최종 감사 §5 · 호출 7 → 1).
 */
export async function GET(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;
  const sp = req.nextUrl.searchParams;

  const scopeRaw = (sp.get("scope") ?? "").trim();
  if (scopeRaw && !(TABLE_SCOPES as string[]).includes(scopeRaw)) {
    return NextResponse.json({ ok: false, error: "invalid_scope" }, { status: 400 });
  }
  const scope = (scopeRaw || null) as TradeReportTableScope | null;
  const tab = (sp.get("tab") ?? "open").trim();
  // 탭 상태 = 통합 대시보드 「거래 신고 대기」·거래 대시보드와 같은 필터 함수 (applyTradeReportTabFilter)
  if (!isTradeReportTab(tab)) return NextResponse.json({ ok: false, error: "invalid_tab" }, { status: 400 });
  const targetType = (sp.get("targetType") ?? "").trim();
  if (targetType && !TARGET_TYPES.has(targetType)) {
    return NextResponse.json({ ok: false, error: "invalid_target_type" }, { status: 400 });
  }
  const targetId = communityAdminUuidOrNull(sp.get("targetId"));
  const reporterId = communityAdminUuidOrNull(sp.get("reporterId"));
  /**
   * 판매자 기준 — 회원 본인 신고 + 그 회원 거래글 신고 (판매자·구매자 상세 「신고 받은 내역」).
   * 거래글 작성자는 조회 전용 뷰 `admin_trade_reports_v`(reports + product_id/target_id 거래글 작성자 열)에서 DB 조건으로 건다
   * — 예전 「판매자 거래글 2000건만 먼저 읽어 in(...)」 제거. sellerId 가 없으면 기존대로 `reports` 를 읽는다.
   */
  const sellerId = communityAdminUuidOrNull(sp.get("sellerId"));
  const reportsSource = sellerId ? TRADE_REPORTS_SELLER_VIEW : "reports";
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const { limit, offset } = parseTradeAdminListPage(sp);
  const withCounts = (sp.get("counts") ?? "").trim() !== "0";

  /* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
  const base = (tabKey: TradeReportTab, head: boolean, scopeKey: TradeReportTableScope | null = scope): any => {
    let q: any = sb
      .from(reportsSource)
      .select(
        head
          ? "id"
          : "id, reporter_id, target_type, target_id, room_id, product_id, reason_code, reason_text, status, admin_note, created_at, resolved_at, resolved_by",
        { count: "exact", head }
      );
    q = applyTradeReportTabFilter(q, tabKey);
    q = applyTradeReportScopeFilter(q, scopeKey ?? undefined);
    if (targetType) q = targetType === "product" ? q.in("target_type", ["product", "post"]) : q.eq("target_type", targetType);
    if (targetId) q = q.or(`target_id.eq.${targetId},product_id.eq.${targetId}`);
    if (reporterId) q = q.eq("reporter_id", reporterId);
    if (sellerId) {
      q = q.or(
        [
          `and(target_type.eq.user,target_id.eq.${sellerId})`,
          `product_post_user_id.eq.${sellerId}`,
          `target_post_user_id.eq.${sellerId}`,
        ].join(",")
      );
    }
    if (period.fromIso) q = q.gte("created_at", period.fromIso);
    if (period.toIso) q = q.lt("created_at", period.toIso);
    return q;
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const [list, ...counts] = await Promise.all([
    base(tab, false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1),
    ...(withCounts
      ? [
          ...TRADE_REPORT_TABS.map((t) => base(t, true)),
          // 위 탭 건수 = 지금 상태 탭 기준 (대시보드 「처리할 거래 신고」 거래글·회원 나눔과 같은 숫자 — 재검토 2-10)
          ...TABLE_SCOPES.map((sc) => base(tab, true, sc)),
        ]
      : []),
  ]);
  const scopeCountRes = counts.slice(TRADE_REPORT_TABS.length);
  if (list.error) return internalErrorResponse("load_failed", "[/api/admin/trade/reports GET]", list.error);
  const rows = (list.data ?? []) as Record<string, unknown>[];

  const postIds = [
    ...new Set(
      rows
        .filter((r) => r.target_type === "product" || r.target_type === "post")
        .map((r) => String(r.product_id ?? r.target_id ?? ""))
        .filter(Boolean)
    ),
  ];
  const { data: posts } = postIds.length
    ? await sb
        .from("posts")
        .select("id, title, user_id, thumbnail_url, images, moderation_state, owner_state, seller_listing_state")
        .in("id", postIds)
    : { data: [] };
  const postMap = new Map(((posts ?? []) as Record<string, unknown>[]).map((p) => [String(p.id), p]));
  const identities = await loadAdminMemberIdentityMap(sb, [
    ...rows.map((r) => String(r.reporter_id ?? "")),
    ...rows.map((r) => String(r.resolved_by ?? "")),
    ...rows.filter((r) => r.target_type === "user").map((r) => String(r.target_id ?? "")),
    ...((posts ?? []) as Record<string, unknown>[]).map((p) => String(p.user_id ?? "")),
  ]);
  const label = (uid: unknown) => (uid ? formatAdminMemberLabel(identities.get(String(uid))) : null);

  return NextResponse.json({
    ok: true,
    total: list.count ?? rows.length,
    limit,
    offset,
    tabCounts: withCounts
      ? Object.fromEntries(TRADE_REPORT_TABS.map((t, i) => [t, counts[i]?.error ? null : (counts[i]?.count ?? null)]))
      : null,
    scopeCounts: withCounts
      ? Object.fromEntries(
          TABLE_SCOPES.map((sc, i) => [sc, scopeCountRes[i]?.error ? null : (scopeCountRes[i]?.count ?? null)])
        )
      : null,
    rows: rows.map((r) => {
      const post = postMap.get(String(r.product_id ?? r.target_id ?? "")) ?? null;
      return {
        ...r,
        reporter_label: label(r.reporter_id),
        resolved_by_label: label(r.resolved_by),
        target_user_id: post ? post.user_id : r.target_type === "user" ? r.target_id : null,
        target_user_label: post ? label(post.user_id) : r.target_type === "user" ? label(r.target_id) : null,
        post: post
          ? {
              id: post.id,
              title: post.title,
              thumbnail_url: post.thumbnail_url,
              images: post.images,
              moderation_state: post.moderation_state,
              owner_state: post.owner_state,
              seller_listing_state: post.seller_listing_state,
            }
          : null,
      };
    }),
  });
}

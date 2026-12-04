import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import {
  countTradePosts,
  listTradePosts,
  loadTradePostChatStats,
  loadTradePostsContext,
  parseTradePostsFilter,
  resolveTradePostLguIds,
  tradePostCompletedAt,
  TRADE_ADMIN_OPEN_REPORT_STATUSES,
} from "@/lib/admin/trade-admin/trade-posts-query";
import {
  parseTradePostSort,
  parseTradePostTab,
  TRADE_POST_SCREEN_TABS,
} from "@/lib/admin/trade-admin/trade-post-tabs";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/trade/posts — 거래 게시물 목록 + 탭 건수 (설계 v2 §C-2)
 * query: tab · q · sellerId · categoryId · tradeType(product|job) · lguId · period/from/to(등록일, PHT)
 *        · priceMin · priceMax · buyer(set|none|dispute) · buyerId · sort · limit · offset
 *        · counts=0(탭 건수 생략 — 화면이 쪽·정렬·탭만 바꿀 때. 최종 감사 §5)
 * 탭 건수 = 화면 탭(`TRADE_POST_SCREEN_TABS`)만 — 화면에 없는 「예약중」은 세지 않는다.
 * 행: chat_count = `product_chats` 행 수(재감사 v2 B-2, `posts.chat_count` 아님) · seller_withdrawn(B-1 = DB 계산 열, 최종 B1)
 *     · sold_buyer_label · completed_at(P-1) · has_dispute(M1)
 */
export async function GET(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;
  const sp = req.nextUrl.searchParams;

  // 필터 해석 = 통합 대시보드 「판매중·거래완료·관리자 숨김」과 같은 함수 (parseTradePostsFilter → countTradePosts)
  const parsed = parseTradePostsFilter(sp);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const filter = parsed.filter;
  const tab = parseTradePostTab(sp.get("tab"));
  const sort = parseTradePostSort(sp.get("sort"));
  const { limit, offset } = parseTradeAdminListPage(sp);

  const ctxRes = await loadTradePostsContext(sb, { lguId: filter.lguId, buyer: filter.buyer });
  if (!ctxRes.ok) return adminErrorResponse(ctxRes.error, 500);
  const ctx = ctxRes.ctx;

  const [list, counts] = await Promise.all([
    listTradePosts(sb, { tab, filter, sort, offset, limit }, ctx),
    sp.get("counts") === "0"
      ? Promise.resolve(null)
      : Promise.all(TRADE_POST_SCREEN_TABS.map(async (t) => [t, await countTradePosts(sb, t, filter, ctx)] as const)),
  ]);
  if (!list.ok) return NextResponse.json({ ok: false, error: list.error }, { status: 500 });

  const rows = list.rows;
  const postIds = rows.map((r) => String(r.id));
  const catIds = [...new Set(rows.map((r) => String(r.trade_category_id ?? "")).filter(Boolean))];
  const lguByPost = await resolveTradePostLguIds(sb, rows as { id: unknown }[]);
  const lguIds = [...new Set(lguByPost.values())];

  const [identities, catsRes, lguRes, repRes, chatStats] = await Promise.all([
    loadAdminMemberIdentityMap(sb, [
      ...rows.map((r) => String(r.user_id ?? "")),
      ...rows.map((r) => String(r.sold_buyer_id ?? "")),
    ]),
    catIds.length ? sb.from("categories").select("id, name, is_active").in("id", catIds) : Promise.resolve({ data: [] }),
    lguIds.length
      ? sb.from("trade_national_lgu").select("canonical_id, display_name, province_name").in("canonical_id", lguIds)
      : Promise.resolve({ data: [] }),
    postIds.length
      ? sb
          .from("reports")
          .select("product_id, target_id")
          .in("status", [...TRADE_ADMIN_OPEN_REPORT_STATUSES])
          .or(`product_id.in.(${postIds.join(",")}),target_id.in.(${postIds.join(",")})`)
      : Promise.resolve({ data: [] }),
    loadTradePostChatStats(sb, postIds),
  ]);
  const catMap = new Map(
    ((catsRes.data ?? []) as { id: string; name: string; is_active: boolean | null }[]).map((c) => [c.id, c])
  );
  const lguMap = new Map(
    ((lguRes.data ?? []) as { canonical_id: string; display_name: string; province_name: string | null }[]).map(
      (l) => [l.canonical_id, l]
    )
  );
  const openReports = new Map<string, number>();
  for (const r of (repRes.data ?? []) as { product_id: string | null; target_id: string | null }[]) {
    const id = r.product_id ?? r.target_id;
    if (id) openReports.set(id, (openReports.get(id) ?? 0) + 1);
  }

  return NextResponse.json({
    ok: true,
    total: list.total,
    limit,
    offset,
    tabCounts: counts ? Object.fromEntries(counts) : null,
    rows: rows.map((r) => {
      const uid = String(r.user_id ?? "");
      const ident = identities.get(uid) ?? null;
      const cat = catMap.get(String(r.trade_category_id ?? ""));
      const lgu = lguMap.get(lguByPost.get(String(r.id)) ?? "");
      const stats = chatStats ? chatStats.get(String(r.id)) : null;
      const buyerId = r.sold_buyer_id ? String(r.sold_buyer_id) : null;
      const buyerIdent = buyerId ? identities.get(buyerId) ?? null : null;
      return {
        ...r,
        /** 실제 거래 채팅 수 — 읽기 실패면 null (화면 「—」) */
        chat_count: stats ? stats.chatCount : null,
        has_dispute: stats ? stats.hasDispute : false,
        seller_withdrawn: r.admin_post_seller_withdrawn === true,
        sold_buyer_label: buyerId ? formatAdminMemberLabel(buyerIdent) : null,
        completed_at: tradePostCompletedAt(r, stats),
        seller_label: formatAdminMemberLabel(ident),
        seller_nickname: ident?.nickname ?? null,
        seller_dibay_id: ident?.username ?? null,
        category_name: cat?.name ?? null,
        category_active: cat ? cat.is_active !== false : null,
        lgu_id: lguByPost.get(String(r.id)) ?? null,
        region_label: lgu ? lgu.display_name : null,
        open_report_count: openReports.get(String(r.id)) ?? 0,
      };
    }),
  });
}

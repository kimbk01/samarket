import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { neighborhoodPostTopicUiSlug } from "@/lib/neighborhood/philife-neighborhood-topics";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import {
  applyCommunityPostListFilter,
  parseCommunityPostListFilter,
  planCommunityPostTabCounts,
  type CommunityPostListTab,
} from "@/lib/admin/community-admin/community-post-list-filter";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST_SELECT =
  "id, user_id, location_id, category, topic_id, topic_slug, title, status, is_reported, report_count, like_count, comment_count, view_count, created_at, published_at, updated_at, region_label, is_sample_data, " +
  "origin_kind, display_author_name, public_attribution_name, is_notice, pinned_at, pinned_until, pin_scope, view_count_added, like_count_added";
const LIST_SELECT_LEGACY =
  "id, user_id, location_id, category, topic_id, topic_slug, title, status, is_reported, report_count, like_count, comment_count, view_count, created_at, updated_at, region_label, is_sample_data";

/**
 * GET /api/admin/community/engine/posts
 * query:
 *   tab=active|hidden|deleted|notices|imported|reported|all (예전 status=… · reported=1/reportedOnly=1 도 같은 탭)
 *   q(제목·본문) · origin=member|imported|admin · topicSlug (legacy alias for topic slug: category) · userId (alias: authorId) · postId · locationId
 *   period=today|7d|30d|custom (+from,to = YYYY-MM-DD 마닐라 날짜) — 서버가 Asia/Manila [from,to) 로 바꾼다.
 *   (이전 방식 createdFrom/createdTo ISO 도 계속 받는다)
 *   limit(≤100, 기본 50) · offset
 *   tabCounts=1 — 탭 7개(게시 중·숨김·삭제·공지·고정·가져온 글·신고된 글·전체) 건수를 같은 조건(탭 조건만 다름)으로 함께 준다.
 *     지금 탭은 목록 count, 전체 = 게시 중+숨김+삭제 → 추가 조회는 늘 5번 (정보 공유 3단계 · 설계 §5-4 공통 「모든 목록 탭 건수」)
 * → { ok, posts, total, limit, offset, tabCounts? }
 * 조건 정의는 `applyCommunityPostListFilter` 하나 — 서버 일괄 처리의 「검색 결과 전체」도 같은 함수 (C6).
 * Topic filter authority = `topic_slug` only. Enriches author as nickname | username (batch profiles).
 */
export async function GET(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;

  const sp = req.nextUrl.searchParams;
  const parsed = parseCommunityPostListFilter(sp);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const filter = parsed.filter;
  const tab = filter.tab;
  const nowIso = new Date().toISOString();

  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "50", 10) || 50, 1), 100);
  const offset = Math.min(Math.max(parseInt(sp.get("offset") ?? "0", 10) || 0, 0), 10_000);

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 500 });
  }

  const tabPlan = sp.get("tabCounts") === "1" ? planCommunityPostTabCounts(tab) : null;
  async function loadCountedTabs(): Promise<Partial<Record<CommunityPostListTab, number | null>>> {
    if (!tabPlan) return {};
    const head = { count: "exact" as const, head: true as const };
    const entries = await Promise.all(
      tabPlan.countTargets.map(async (t): Promise<[CommunityPostListTab, number | null]> => {
        try {
          const q = applyCommunityPostListFilter(sb.from("community_posts").select("id", head), filter, t, { nowIso });
          const r = await q;
          return [t, r.error ? null : (r.count ?? 0)];
        } catch {
          return [t, null];
        }
      })
    );
    return Object.fromEntries(entries) as Partial<Record<CommunityPostListTab, number | null>>;
  }

  const build = (select: string, legacy: boolean) => {
    const base = sb
      .from("community_posts")
      .select(select, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    // 목록·탭 건수·일괄 「검색 결과 전체」가 같은 조건 함수
    return applyCommunityPostListFilter(base, filter, tab, { nowIso, legacy });
  };

  // 탭 건수는 목록과 함께(병렬) 센다 — 지연을 늘리지 않는다
  const countedPromise = loadCountedTabs();

  let { data, error, count } = await build(LIST_SELECT, false);
  if (error && /published_at|origin_kind|display_author_name|public_attribution|is_notice|pin/i.test(String(error.message ?? ""))) {
    const legacy = await build(LIST_SELECT_LEGACY, true);
    data = legacy.data;
    error = legacy.error;
    count = legacy.count;
  }
  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/community/engine/posts GET]", error);
  }

  const raw = (data ?? []) as unknown as Array<Record<string, unknown>>;
  const identityMap = await loadAdminMemberIdentityMap(
    sb,
    raw.map((row) => String(row.user_id ?? ""))
  );

  const posts = raw.map((r) => {
    const uid = String(r.user_id ?? "");
    const identity = uid ? identityMap.get(uid) : undefined;
    const uiSlug = neighborhoodPostTopicUiSlug({
      category: r.category,
      topic_slug: r.topic_slug,
    });
    return {
      ...r,
      topicSlug: uiSlug,
      author_nickname: identity?.nickname ?? null,
      author_username: identity?.username ?? null,
      author_label: formatAdminMemberLabel(identity ?? null),
    };
  });
  const counted = await countedPromise;
  const tabCounts = tabPlan ? tabPlan.assemble(typeof count === "number" ? count : null, counted) : undefined;
  return NextResponse.json({
    ok: true,
    posts,
    total: typeof count === "number" ? count : null,
    limit,
    offset,
    ...(tabCounts ? { tabCounts } : {}),
  });
}

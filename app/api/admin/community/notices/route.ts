import { NextRequest, NextResponse } from "next/server";
import { normalizeAdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { ADMIN_LIST_MAX_OFFSET } from "@/lib/admin/pagination/parse-admin-list-page";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { COMMUNITY_NOTICE_LIST_SELECT, COMMUNITY_NOTICE_PIN_REASON_CODE } from "@/lib/admin/community-admin/community-notice-admin";
import { createCommunityAdminPost } from "@/lib/admin/community-admin/community-admin-post-create";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Tab = "live" | "scheduled" | "ended";

/**
 * GET /api/admin/community/notices?tab=live|scheduled|ended[&limit=20|50|100&offset=n]
 * R7: `limit` 을 주면 서버 페이지(`total` = exact count, range) — 없으면 기존처럼 최근 100건.
 * 「게시 중」의 종료 조건도 DB 에서 거른다 (메모리 필터 시 total 과 행이 어긋나므로).
 * → { ok, tab, total, limit, offset, notices: Row[], pinned: Row[] (지금 고정된 글 — 공지 포함), pinLimits: { feed: {limit,count}, topic: {limit, counts: {topicId: n}} } }
 * Row: community_posts 필드 + author_label, pinned_by_label
 */
export async function GET(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  const tabRaw = (req.nextUrl.searchParams.get("tab") || "live").trim();
  const tab: Tab = tabRaw === "scheduled" || tabRaw === "ended" ? tabRaw : "live";
  const now = new Date().toISOString();

  const sp = req.nextUrl.searchParams;
  const paged = sp.has("limit");
  const limit = paged ? normalizeAdminListPageSize(sp.get("limit")) : 100;
  const offRaw = Math.floor(Number(sp.get("offset") ?? 0));
  const offset = paged && Number.isFinite(offRaw) && offRaw > 0 ? Math.min(offRaw, ADMIN_LIST_MAX_OFFSET) : 0;

  let q = sb
    .from("community_posts")
    .select(COMMUNITY_NOTICE_LIST_SELECT, paged ? { count: "exact" } : undefined)
    .eq("is_notice", true);
  if (tab === "live") {
    // 시작·종료 조건 모두 DB 에서 (or 필터 1개 안에 and(or, or)).
    q = q
      .eq("status", "active")
      .or(
        `and(or(notice_starts_at.is.null,notice_starts_at.lte."${now}"),or(notice_ends_at.is.null,notice_ends_at.gt."${now}"))`
      );
  } else if (tab === "scheduled") {
    q = q.eq("status", "active").gt("notice_starts_at", now);
  } else {
    q = q.or(`notice_ends_at.lte."${now}",status.neq.active`);
  }
  const ordered = q.order("created_at", { ascending: false });
  const noticesP = paged ? ordered.range(offset, offset + limit - 1) : ordered.limit(100);
  const pinnedP = sb
    .from("community_posts")
    .select(COMMUNITY_NOTICE_LIST_SELECT)
    .not("pinned_at", "is", null)
    .eq("status", "active")
    .or(`pinned_until.is.null,pinned_until.gt."${now}"`)
    .order("pin_scope", { ascending: true })
    .order("pin_rank", { ascending: true })
    .order("pinned_at", { ascending: false })
    .limit(100);

  const [noticesRes, pinnedRes] = await Promise.all([noticesP, pinnedP]);
  if (noticesRes.error) return internalErrorResponse("load_failed", "[/api/admin/community/notices GET]", noticesRes.error);
  if (pinnedRes.error) return internalErrorResponse("load_failed", "[/api/admin/community/notices GET]", pinnedRes.error);

  const notices = (noticesRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  const total = paged ? (noticesRes as { count?: number | null }).count ?? notices.length : notices.length;
  const pinned = (pinnedRes.data ?? []) as unknown as Array<Record<string, unknown>>;
  const ids = [...notices, ...pinned].flatMap((r) => [String(r.user_id ?? ""), String(r.pinned_by ?? "")]);
  const identityMap = await loadAdminMemberIdentityMap(sb, ids);
  const decorate = (r: Record<string, unknown>) => {
    const uid = String(r.user_id ?? "");
    const pb = String(r.pinned_by ?? "");
    return {
      ...r,
      author_label: formatAdminMemberLabel(identityMap.get(uid) ?? null),
      pinned_by_label: pb ? formatAdminMemberLabel(identityMap.get(pb) ?? null) : null,
    };
  };

  const topicCounts: Record<string, number> = {};
  let feedCount = 0;
  for (const p of pinned) {
    if (p.pin_scope === "feed") feedCount += 1;
    else if (p.pin_scope === "topic" && p.topic_id) {
      const k = String(p.topic_id);
      topicCounts[k] = (topicCounts[k] ?? 0) + 1;
    }
  }

  return NextResponse.json({
    ok: true,
    tab,
    total,
    limit,
    offset,
    notices: notices.map(decorate),
    pinned: pinned.map(decorate),
    pinLimits: { feed: { limit: 3, count: feedCount }, topic: { limit: 2, counts: topicCounts } },
  });
}

/**
 * POST /api/admin/community/notices
 * body: { title, content, topicId, topicSlug, startsAt?: ISO|null, endsAt?: ISO|null,
 *         pin?: { scope: 'feed'|'topic', until?: ISO|null, rank?: number }, images?: string[], reason?: string }
 * 공지는 피드 상단(전체 피드 + 해당 카테고리)에 노출 기간 동안 표시된다. 카테고리(topic)는 DB 상 필수.
 * 작성 규칙은 게시글 「글 쓰기」와 같은 `createCommunityAdminPost` (정보 공유 설계 §4-3 C1·C8 — 공지 사진 포함).
 * → 201 { ok, post, pin?: {ok, limit, count} | {ok:false, error, limit?} }
 */
export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const res = await createCommunityAdminPost(admin.sb, req, {
    actorId: admin.userId,
    body: { ...body, isNotice: true },
    forceNotice: true,
    pinReasonFallback: COMMUNITY_NOTICE_PIN_REASON_CODE,
  });
  return NextResponse.json(res.body, { status: res.status });
}

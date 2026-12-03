/**
 * GET /api/admin/community/reports — 정보 공유 신고 처리함 목록(대상별 묶음) JSON (정보 공유 단독 운영 2단계 · CSV 내보내기 C13).
 * 화면 `/admin/community/reports`(서버 렌더)와 **같은 함수·같은 조건**으로 읽는다 — CSV 버튼이 지금 필터 그대로 쪽 단위로 끝까지 읽는다.
 * query: status(탭: pending|reviewing|resolved|dismissed|all · 옛 open) · pending=1 · type=post|comment|user · q · targetId · topicSlug
 *        · reporterId · authorId · period/from/to(PHT 날짜, 둘 다 포함) · stale=24h(가장 오래된 처리 대기 신고가 24시간 넘은 대상만)
 *        · limit(≤100, 기본 50) · offset
 * → { ok, total, counts, limit, offset, groups }
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  applyCommunityReportStaleWindow,
  listCommunityReportGroupsForAdmin,
  parseCommunityReportStaleFilter,
  resolveCommunityReportInboxTab,
  type CommunityReportTargetFilter,
} from "@/lib/community-feed/admin-community-reports";
import { parseCommunityAdminPage, parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const admin = await requireCommunityAdmin("moderation");
  if (!admin.ok) return admin.response;
  const sp = req.nextUrl.searchParams;
  const one = (k: string) => (sp.get(k) ?? "").trim();
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const { limit, offset } = parseCommunityAdminPage(sp);
  const typeRaw = one("type");
  const targetType: CommunityReportTargetFilter =
    typeRaw === "post" || typeRaw === "comment" || typeRaw === "user" ? typeRaw : "";
  const tab = resolveCommunityReportInboxTab({ status: one("status"), pending: one("pending") });
  const result = await listCommunityReportGroupsForAdmin({
    tab,
    targetType,
    q: one("q") || undefined,
    targetId: one("targetId") || undefined,
    topicSlug: one("topicSlug") || undefined,
    reporterId: one("reporterId") || undefined,
    authorId: one("authorId") || undefined,
    createdFromIso: period.fromIso,
    // 화면과 같은 규칙 (감사 3단계 DB4)
    createdToIso: applyCommunityReportStaleWindow(period.toIso, parseCommunityReportStaleFilter(one("stale"))),
    limit,
    offset,
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  return NextResponse.json({
    ok: true,
    total: result.total,
    counts: result.counts,
    limit: result.limit,
    offset: result.offset,
    groups: result.groups,
  });
}

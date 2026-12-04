/**
 * GET /api/admin/moim/reports — 모임 신고 큐 (설계 moim §8 「모임 신고 처리」). 권한 키 `moim`. 처리는 `[reportId]/review`·`[reportId]/decision`.
 * query: status=open(처리 대기 = 접수+검토 중)|received|reviewing|actioned|dismissed · type(대상 유형) · moimId · view=group(같은 모임 묶음) · limit · offset
 *  view=messenger — 모임 채팅방(owner_domain='moim')의 메신저 신고 (설계 P11 · M6, 읽기 전용 — 처리는 기존 메신저 신고 화면)
 *  period=today|7d|30d|custom|all (+from,to = YYYY-MM-DD PHT, 둘 다 포함) — 접수 시각 기준 (정보 공유 단독 운영 2단계 E11)
 *  tabCounts=1 — 상태 탭별 건수를 같은 조건(상태 제외)으로 함께 준다 (탭 건수 표준 E10, 목록과 병렬)
 *  q — 검색 (정보 공유 4단계 C12): 모임 이름 · 신고자(닉네임·DIBAY ID·아이디) · 신고 ID(정확히). 목록·묶음·메신저 보기·탭 건수 모두 같은 조건
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { MOIM_ADMIN_MESSENGER_STATUS_BY_TAB, MOIM_ADMIN_REPORT_TABS, MOIM_ADMIN_REPORT_TARGET_TYPES, moimAdminReportRawStatuses, type MoimAdminReportTab, type MoimAdminReportTargetType } from "@/lib/admin/moim/moim-admin-contract";
import {
  countAdminMoimReportTabs,
  groupAdminMoimReports,
  listAdminMoimMessengerReports,
  listAdminMoimReports,
  parseMoimAdminPage,
  resolveAdminMoimReportSearch,
} from "@/lib/admin/moim/moim-admin-queries.server";
import { moimAdminReadError, moimAdminUuid } from "@/lib/admin/moim/moim-admin-route.server";
import { parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const range = { createdFromIso: period.fromIso, createdToIso: period.toIso };
  const statusRaw = sp.get("status");
  const typeRaw = sp.get("type");
  const status = (MOIM_ADMIN_REPORT_TABS as readonly string[]).includes(statusRaw ?? "") ? (statusRaw as MoimAdminReportTab) : null;
  /** 탭 → 원시 상태 (open = 처리 대기 = 처리 대기 칸과 같은 상수) */
  const statuses = status ? moimAdminReportRawStatuses(status) : null;
  const targetType = (MOIM_ADMIN_REPORT_TARGET_TYPES as readonly string[]).includes(typeRaw ?? "") ? (typeRaw as MoimAdminReportTargetType) : null;
  const moimId = moimAdminUuid(sp.get("moimId"));
  const page = parseMoimAdminPage(sp);
  const view = sp.get("view") === "messenger" ? "messenger" : sp.get("view") === "group" ? "group" : "list";
  // 검색 후보(모임 이름·신고자)는 한 번만 찾아 목록·탭 건수가 같이 쓴다
  const search = await resolveAdminMoimReportSearch(gate.sb, sp.get("q"), { view });
  // 탭 건수는 목록과 함께(병렬) 센다 — 메신저 보기는 대상 유형 필터가 없다(목록과 같은 조건)
  const tabCountsPromise =
    sp.get("tabCounts") === "1"
      ? countAdminMoimReportTabs(gate.sb, { view, targetType: view === "messenger" ? null : targetType, moimId, search, ...range })
      : Promise.resolve(undefined);
  const withCounts = async <T extends object>(res: T) => {
    const tabCounts = await tabCountsPromise;
    return NextResponse.json(tabCounts ? { ...res, tabCounts } : res);
  };
  if (view === "messenger") {
    const res = await listAdminMoimMessengerReports(gate.sb, {
      messengerStatuses: status ? MOIM_ADMIN_MESSENGER_STATUS_BY_TAB[status] : null,
      moimId,
      search,
      ...range,
      ...page,
    });
    if (!res.ok) return moimAdminReadError(res.error);
    return withCounts(res);
  }
  if (view === "group") {
    /** R5 신규3: 묶음 보기에도 모임 필터 */
    const res = await groupAdminMoimReports(gate.sb, { statuses, targetType, moimId, search, ...range, ...page });
    if (!res.ok) return moimAdminReadError(res.error);
    return withCounts(res);
  }
  const res = await listAdminMoimReports(gate.sb, { statuses, targetType, moimId, search, ...range, ...page });
  if (!res.ok) return moimAdminReadError(res.error);
  return withCounts(res);
}

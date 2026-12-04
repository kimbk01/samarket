/**
 * 정보 공유 단독 운영 2단계 — 기간 필터(E11)·탭 건수(E10)·신고함 CSV 목록 API(C13) 서버 계약 (가짜 DB).
 * 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-5 E10·E11 · §5-4 공통 줄.
 * 기간: 화면이 보내는 PHT 날짜(from/to, 둘 다 포함) → 서버가 공용 파서(`parseCommunityAdminPeriod`)로 UTC [from, to) 를 만든다.
 * 「PHT 자정 경계 재현」 = 기록된 gte/lt 값으로 경계 앞뒤 시각을 직접 걸러 본다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  createFakeCommunitySupabase,
  filterValue,
  type FakeCall,
  type FakeResult,
  type FakeRpcCall,
} from "./fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: [], error: null });
let rpcHandler: (call: FakeRpcCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase(
  (c) => handler(c),
  (c) => rpcHandler(c)
);

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb }),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: fake.sb }),
}));
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => fake.sb,
}));
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "회원",
  adminMemberHref: (id: string) => `/admin/members/${id}`,
}));

import { GET as moimReportsGET } from "@/app/api/admin/moim/reports/route";
import { GET as moimHostRequestsGET } from "@/app/api/admin/moim/host-requests/route";
import { GET as moimSanctionsGET } from "@/app/api/admin/moim/sanctions/route";
import { GET as moimListGET } from "@/app/api/admin/moim/moims/route";
import { GET as restrictionsGET } from "@/app/api/admin/community/restrictions/route";
import { GET as membersGET } from "@/app/api/admin/community/members/route";
import { GET as reportsListGET } from "@/app/api/admin/community/reports/route";

/** 2026-12-01 (PHT) 하루 = UTC 2026-11-30 16:00 ~ 2026-12-01 16:00 */
const DAY = { period: "custom", from: "2026-12-01", to: "2026-12-01" };
const FROM_ISO = "2026-11-30T16:00:00.000Z";
const TO_ISO = "2026-12-01T16:00:00.000Z";

const req = (path: string, params: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}?${new URLSearchParams(params).toString()}`);

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/** 기록된 created_at 범위로 시각 하나가 걸러지는지 (PostgREST gte/lt 와 같은 비교) */
function passesCreatedRange(call: FakeCall, iso: string): boolean {
  const gte = filterValue(call, "gte", "created_at") as string | undefined;
  const lt = filterValue(call, "lt", "created_at") as string | undefined;
  const t = Date.parse(iso);
  return (gte == null || t >= Date.parse(gte)) && (lt == null || t < Date.parse(lt));
}

function expectPhtDayBoundary(call: FakeCall) {
  expect(filterValue(call, "gte", "created_at")).toBe(FROM_ISO);
  expect(filterValue(call, "lt", "created_at")).toBe(TO_ISO);
  // PHT 11-30 23:59:59 (= UTC 15:59:59) 는 빠지고, PHT 12-01 00:00 (= UTC 16:00) 은 들어간다
  expect(passesCreatedRange(call, "2026-11-30T15:59:59.999Z")).toBe(false);
  expect(passesCreatedRange(call, "2026-11-30T16:00:00.000Z")).toBe(true);
  // PHT 12-01 23:59:59 은 들어가고, PHT 12-02 00:00 은 빠진다
  expect(passesCreatedRange(call, "2026-12-01T15:59:59.999Z")).toBe(true);
  expect(passesCreatedRange(call, "2026-12-01T16:00:00.000Z")).toBe(false);
}

beforeEach(() => {
  fake.calls.length = 0;
  fake.rpcCalls.length = 0;
  handler = () => ({ data: [], error: null, count: 0 });
  rpcHandler = () => ({ data: null, error: null });
});

describe("E11 모임 신고·모임장 요청·모임 제재 — 기간(PHT 날짜) = 접수/요청/제재 시각 UTC 경계", () => {
  it("모임 신고 목록: from/to 하루 → created_at [PHT 자정, 다음 PHT 자정)", async () => {
    const res = await moimReportsGET(req("/api/admin/moim/reports", { status: "received", ...DAY }));
    expect(res.status).toBe(200);
    const list = fake.calls.find((c) => c.table === "moim_reports" && c.range);
    expect(list).toBeTruthy();
    expectPhtDayBoundary(list!);
  });

  it("모임 신고 묶음 보기도 같은 기간", async () => {
    await moimReportsGET(req("/api/admin/moim/reports", { view: "group", ...DAY }));
    const scan = fake.calls.find((c) => c.table === "moim_reports" && c.limit);
    expectPhtDayBoundary(scan!);
  });

  it("모임장 요청 목록: 같은 경계", async () => {
    await moimHostRequestsGET(req("/api/admin/moim/host-requests", { status: "all", ...DAY }));
    expectPhtDayBoundary(fake.calls.find((c) => c.table === "moim_host_transfers")!);
  });

  it("모임 제재 목록: 같은 경계", async () => {
    await moimSanctionsGET(req("/api/admin/moim/sanctions", { filter: "all", ...DAY }));
    expectPhtDayBoundary(fake.calls.find((c) => c.table === "moim_admin_sanction_rows_v")!);
  });

  it("기간 없음(period=all) = created_at 조건 없음 · 잘못된 날짜 = 400", async () => {
    await moimReportsGET(req("/api/admin/moim/reports", { period: "all" }));
    const list = fake.calls.find((c) => c.table === "moim_reports" && c.range)!;
    expect(filterValue(list, "gte", "created_at")).toBeUndefined();
    expect(filterValue(list, "lt", "created_at")).toBeUndefined();
    fake.calls.length = 0;
    const bad = await moimSanctionsGET(req("/api/admin/moim/sanctions", { period: "custom", from: "2026-02-30" }));
    expect(bad.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("E10 모임 신고 상태 탭 건수 — 같은 조건(상태 제외) head count", () => {
  it("tabCounts=1 → 탭 5개(처리 대기 + 상태 4개) 각각 head count · 대상 유형·기간 같은 조건 · 결과 = 탭별 count", async () => {
    // 탭 = 상태 묶음 (`moimAdminReportRawStatuses`) — 처리 대기 = received + reviewing (재감사 v2 §3 · 배지와 같은 정의)
    const byStatuses: Record<string, number> = { "received,reviewing": 9, received: 7, reviewing: 2, actioned: 5, dismissed: 1 };
    handler = (c) => {
      if (c.table === "moim_reports" && c.selectCols === "id" && !c.range) {
        return { data: null, error: null, count: byStatuses[(filterValue(c, "in", "status") as string[]).join(",")] };
      }
      return { data: [], error: null, count: 0 };
    };
    const j = await json(await moimReportsGET(req("/api/admin/moim/reports", { status: "received", type: "post", tabCounts: "1", ...DAY })));
    expect(j.tabCounts).toEqual({ open: 9, received: 7, reviewing: 2, actioned: 5, dismissed: 1 });
    const heads = fake.calls.filter((c) => c.table === "moim_reports" && c.selectCols === "id" && !c.range);
    expect(heads).toHaveLength(5);
    for (const h of heads) {
      expect(filterValue(h, "eq", "target_type")).toBe("post");
      expectPhtDayBoundary(h);
    }
  });

  it("한 탭이 실패하면 그 탭만 null (화면이 숨김) · tabCounts 없으면 응답에 없음", async () => {
    handler = (c) =>
      c.table === "moim_reports" && c.selectCols === "id" && String(filterValue(c, "in", "status")) === "actioned"
        ? { data: null, error: { message: "boom" } }
        : { data: [], error: null, count: 3 };
    const j = await json(await moimReportsGET(req("/api/admin/moim/reports", { tabCounts: "1" })));
    expect((j.tabCounts as Record<string, number | null>).actioned).toBeNull();
    expect((j.tabCounts as Record<string, number | null>).received).toBe(3);
    const j2 = await json(await moimReportsGET(req("/api/admin/moim/reports", {})));
    expect(j2.tabCounts).toBeUndefined();
  });
});

describe("E10 모임 목록 탭 건수", () => {
  it("tabCounts=1 → 탭 7개 head count · 탭 외 조건(개설일 PHT)은 목록과 같음", async () => {
    handler = (c) => (c.table === "moims" && !c.range && c.selectCols === "id" ? { data: null, error: null, count: 4 } : { data: [], error: null, count: 0 });
    const j = await json(await moimListGET(req("/api/admin/moim/moims", { tabCounts: "1", ...DAY })));
    const tc = j.tabCounts as Record<string, number | null>;
    expect(Object.keys(tc).sort()).toEqual(["all", "blocked", "closed", "deleted", "normal", "unlisted", "warned"]);
    expect(Object.values(tc).every((n) => n === 4)).toBe(true);
    const heads = fake.calls.filter((c) => c.table === "moims" && c.selectCols === "id" && !c.range);
    expect(heads).toHaveLength(7);
    for (const h of heads) expectPhtDayBoundary(h);
    const deleted = heads.find((h) => filterValue(h, "eq", "status") === "deleted");
    expect(deleted).toBeTruthy();
  });
});

describe("E10 정보 공유 작성자 목록 탭 건수", () => {
  it("tabCounts=1 → 같은 DB 함수를 탭 조건(전체·활동 제한·계정 정지)으로 1행씩 · 검색어·기간 같음", async () => {
    rpcHandler = (c) => {
      const a = c.args;
      if (a.p_limit === 1) {
        const total = a.p_restricted ? 3 : a.p_account === "suspended" ? 2 : 40;
        return { data: { ok: true, total, rows: [] }, error: null };
      }
      return { data: { ok: true, total: 40, rows: [] }, error: null };
    };
    const j = await json(await membersGET(req("/api/admin/community/members", { q: "kim", tabCounts: "1", ...DAY })));
    expect(j.tabCounts).toEqual({ all: 40, restricted: 3, suspended: 2 });
    const countCalls = fake.rpcCalls.filter((c) => c.fn === "admin_community_members" && c.args.p_limit === 1);
    expect(countCalls).toHaveLength(3);
    for (const c of countCalls) {
      expect(c.args).toMatchObject({ p_q: "kim", p_from: FROM_ISO, p_to: TO_ISO });
    }
  });
});

describe("E11 활동 제한 — 기간(PHT 날짜) = 제재 시각 UTC 경계", () => {
  it("기간이 있으면 같은 조건(정보 공유 범위·상태·종류)에 created_at [from, to) · 정렬·페이지·total", async () => {
    handler = (c) =>
      c.table === "sanctions"
        ? { data: [{ id: "s1", user_id: "u1", sanction_type: "warning", created_at: "2026-11-30T16:00:00.000Z" }], error: null, count: 1 }
        : { data: [], error: null };
    const j = await json(
      await restrictionsGET(req("/api/admin/community/restrictions", { status: "active", kind: "warning", limit: "20", offset: "40", ...DAY }))
    );
    expect(j.ok).toBe(true);
    expect(j.total).toBe(1);
    const call = fake.calls.find((c) => c.table === "sanctions")!;
    expect(filterValue(call, "eq", "scope")).toBe("community");
    expect(filterValue(call, "eq", "sanction_type")).toBe("warning");
    expect(filterValue(call, "is", "revoked_at")).toBeNull();
    expect(call.range).toEqual([40, 59]);
    expectPhtDayBoundary(call);
    expect(fake.rpcCalls.some((c) => c.fn === "admin_sanctions_page")).toBe(false);
  });

  it("기간 없음 = 예전 DB 함수 그대로 (기간 인자 없음)", async () => {
    rpcHandler = () => ({ data: { total: 0, ids: [] }, error: null });
    await restrictionsGET(req("/api/admin/community/restrictions", { status: "all", period: "all" }));
    expect(fake.rpcCalls.filter((c) => c.fn === "admin_sanctions_page")).toHaveLength(1);
    expect(fake.calls.some((c) => c.table === "sanctions" && c.range)).toBe(false);
  });

  it("기간 + 닉네임: 닉네임 일치 회원 상한에 닿으면 qCapped·qCap 으로 알린다 · 일치 회원이 없으면 0건(목록 조회 없음)", async () => {
    handler = (c) =>
      c.table === "profiles"
        ? { data: Array.from({ length: 200 }, (_, i) => ({ id: `p${i}` })), error: null }
        : { data: [], error: null, count: 0 };
    const j = await json(await restrictionsGET(req("/api/admin/community/restrictions", { status: "all", q: "kim", ...DAY })));
    expect(j.qCapped).toBe(true);
    expect(j.qCap).toBe(200);
    fake.calls.length = 0;
    handler = () => ({ data: [], error: null, count: 0 });
    const j2 = await json(await restrictionsGET(req("/api/admin/community/restrictions", { status: "all", q: "nobody", ...DAY })));
    expect(j2.total).toBe(0);
    expect(j2.qCapped).toBeUndefined();
    expect(fake.calls.some((c) => c.table === "sanctions")).toBe(false);
  });
});

describe("C13 신고 처리함 목록 JSON — 화면과 같은 함수·같은 기간", () => {
  it("탭·유형·검색어·기간 → 묶음 DB 함수 인자 (p_from/p_to = PHT 하루 경계)", async () => {
    rpcHandler = () => ({ data: { total: 0, tab_counts: {}, rows: [] }, error: null });
    const j = await json(
      await reportsListGET(req("/api/admin/community/reports", { status: "resolved", type: "comment", q: "spam", limit: "100", offset: "200", ...DAY }))
    );
    expect(j.ok).toBe(true);
    const call = fake.rpcCalls.find((c) => c.fn === "admin_community_report_groups_page")!;
    expect(call.args).toMatchObject({
      p_tab: "resolved",
      p_target_type: "comment",
      p_q_pattern: "%spam%",
      p_from: FROM_ISO,
      p_to: TO_ISO,
      p_limit: 100,
      p_offset: 200,
    });
  });

  it("잘못된 기간 = 400 (DB 호출 없음)", async () => {
    const res = await reportsListGET(req("/api/admin/community/reports", { period: "custom", from: "2026-12-05", to: "2026-12-01" }));
    expect(res.status).toBe(400);
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

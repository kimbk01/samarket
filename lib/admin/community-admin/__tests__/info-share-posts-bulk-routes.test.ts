/**
 * 정보 공유 3단계 — 게시글 서버 일괄 처리 (설계 §4-3 C5·C6 · §5-4 「게시글 목록」).
 * 실패 재현: 권한 403 · 상한 초과 400 · 행별 조건부 실패 집계 · 열린 신고 종결 1회 호출 · 「검색 결과 전체」 조건 = 목록 조건.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import {
  createFakeCommunitySupabase,
  filterValue,
  jsonRequest,
  type FakeCall,
  type FakeResult,
} from "./fake-community-supabase";
import { planCommunityPostTabCounts } from "@/lib/admin/community-admin/community-post-list-filter";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase((c) => handler(c));
let gateOk = true;
const forbidden = () => ({
  ok: false,
  response: NextResponse.json({ ok: false, error: "forbidden_permission" }, { status: 403 }),
});

const audit = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }));
const notifyContent = vi.fn(async (..._a: unknown[]) => undefined);
const reclaim = vi.fn(async (..._a: unknown[]) => undefined);
const resolveReports = vi.fn(async (..._a: unknown[]) => ({ closedIds: ["rep-1", "rep-2"], warning: false }));

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () =>
    gateOk ? { ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb } : forbidden(),
  requireCommunitySuperAdmin: async () =>
    gateOk ? { ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb } : forbidden(),
}));
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunityContentModerated: (...a: unknown[]) => notifyContent(...a),
}));
vi.mock("@/lib/points/community-point-bridge", () => ({
  applyCommunityPointReclaimOnPostAdminRemove: (...a: unknown[]) => reclaim(...a),
}));
vi.mock("@/lib/admin/community-admin/resolve-target-reports.server", () => ({
  resolveOpenReportsForTargets: (...a: unknown[]) => resolveReports(...a),
  closeOpenReportsAfterPostRemoval: async (sb: unknown, req: unknown, i: { postId: string; action: string; actorId: string; reason: string | null }) => {
    const c = (await resolveReports(sb, req, { targetType: "post", targetIds: [i.postId], action: i.action, actorId: i.actorId, reason: i.reason ?? "" })) as { closedIds: string[]; warning: boolean };
    return { closedReportIds: c.closedIds, reportCloseWarning: c.warning };
  },
}));
vi.mock("@/lib/community-feed/community-feed-top-candidates-cache.server", () => ({
  invalidateCommunityFeedTopCandidatesCache: () => undefined,
}));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({
  invalidateCommunityPostDetailSharedCache: () => undefined,
}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fake.sb }));
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "",
}));
vi.mock("@/lib/community-feed/philife-neighborhood-section", () => ({
  getPhilifeNeighborhoodSectionSlugServer: async () => "dongnae",
}));
vi.mock("@/lib/community-feed/queries", () => ({
  resolveTopicMeta: async (_section: string, slug: string) =>
    slug === "travel" ? { id: "11111111-1111-4111-8111-111111111111", is_feed_sort: false, allow_question: false } : null,
}));
vi.mock("@/lib/neighborhood/derive-community-post-category-bucket", () => ({
  deriveCommunityPostCategoryBucket: () => "info",
}));

import { POST as bulkStatus } from "@/app/api/admin/community/engine/posts/bulk-status/route";
import { POST as bulkTopic } from "@/app/api/admin/community/engine/posts/bulk-topic/route";
import { POST as bulkDelete } from "@/app/api/admin/community/engine/posts/bulk-delete/route";
import { GET as listGet } from "@/app/api/admin/community/engine/posts/route";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const URL_BASE = "https://x.test/api/admin/community/engine/posts";

function post(route: (r: never) => Promise<Response>, path: string, body: unknown) {
  return route(jsonRequest(`${URL_BASE}/${path}`, "POST", body) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  gateOk = true;
  handler = () => ({ data: null, error: null });
});

describe("권한 — 403 이면 DB 를 건드리지 않는다", () => {
  it.each([
    ["bulk-status", bulkStatus, { action: "hide", reason: "스팸 글", ids: [id(1)] }],
    ["bulk-topic", bulkTopic, { topicId: "t", topicSlug: "travel", ids: [id(1)] }],
    ["bulk-delete", bulkDelete, { reason: "스팸 글", ids: [id(1)] }],
  ] as const)("%s → 403", async (path, route, body) => {
    gateOk = false;
    const res = await post(route as never, path, body);
    expect(res.status).toBe(403);
    expect(fake.calls.length).toBe(0);
  });
});

describe("상한 — 넘으면 400 too_many, 일부만 처리하지 않는다", () => {
  it("선택 id 101건 → 400", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => id(i + 1));
    const res = await post(bulkStatus as never, "bulk-status", { action: "hide", reason: "스팸 글", ids });
    expect(res.status).toBe(400);
    const j = (await res.json()) as { error: string; max: number };
    expect(j.error).toBe("too_many");
    expect(j.max).toBe(100);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("검색 결과 전체 150건 → 400 (서버가 다시 센 건수)", async () => {
    handler = (c) =>
      c.table === "community_posts" && c.op === "select"
        ? { data: Array.from({ length: 101 }, (_, i) => ({ id: id(i + 1) })), error: null, count: 150 }
        : { data: null, error: null };
    const res = await post(bulkStatus as never, "bulk-status", { action: "delete", reason: "스팸 글", filterQuery: "tab=active&userId=u1", expectedTotal: 150 });
    expect(res.status).toBe(400);
    const j = (await res.json()) as { error: string; total: number };
    expect(j.error).toBe("too_many");
    expect(j.total).toBe(150);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("영구 삭제 검색 결과 전체 상한 50", async () => {
    handler = (c) =>
      c.table === "community_posts" && c.op === "select"
        ? { data: Array.from({ length: 51 }, (_, i) => ({ id: id(i + 1) })), error: null, count: 51 }
        : { data: null, error: null };
    const res = await post(bulkDelete as never, "bulk-delete", { reason: "스팸 글", filterQuery: "tab=deleted", expectedTotal: 51 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("too_many");
    expect(fake.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("숨기기·삭제는 사유 필수", async () => {
    const res = await post(bulkStatus as never, "bulk-status", { action: "hide", ids: [id(1)] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("reason_required");
  });
});

describe("bulk-status — 행별 조건부 변경 · 실패 집계 · C5", () => {
  const rows = [
    { id: id(1), user_id: "u1", origin_kind: "member", status: "active", updated_at: "t" },
    { id: id(2), user_id: "u1", origin_kind: "member", status: "active", updated_at: "t" },
    { id: id(3), user_id: "u1", origin_kind: "member", status: "hidden", updated_at: "t" },
    { id: id(4), user_id: "u1", origin_kind: "imported", status: "active", updated_at: "t" },
  ];

  it("이미 숨김·상위노출·동시 변경을 실패로 세고, 성공 글만 부수효과·신고 종결 1회", async () => {
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select") return { data: rows, error: null };
      if (c.table === "point_promotion_orders") return { data: [{ target_id: id(4) }], error: null };
      // id(2) 는 그 사이 다른 관리자가 바꿔 조건(status=active)에 안 맞음
      if (c.table === "community_posts" && c.op === "update") return { data: [{ id: id(1) }], error: null };
      return { data: null, error: null };
    };
    const res = await post(bulkStatus as never, "bulk-status", {
      action: "hide",
      reason: "스팸 글",
      ids: [id(1), id(2), id(3), id(4), id(5)],
    });
    expect(res.status).toBe(200);
    const j = (await res.json()) as {
      done: number;
      failed: number;
      failedIds: string[];
      failures: { id: string; reason: string }[];
      closedReportIds: string[];
    };
    expect(j.done).toBe(1);
    expect(j.failed).toBe(4);
    expect(new Map(j.failures.map((f) => [f.id, f.reason]))).toEqual(
      new Map([
        [id(2), "conflict"],
        [id(3), "no_updates"],
        [id(4), "promotion_fault_required"],
        [id(5), "not_found"],
      ])
    );
    const upd = fake.calls.filter((c) => c.op === "update");
    expect(upd).toHaveLength(1);
    expect(filterValue(upd[0]!, "eq", "status")).toBe("active");
    expect(filterValue(upd[0]!, "in", "id")).toEqual([id(1), id(2)]);
    expect((upd[0]!.values as { status: string }).status).toBe("hidden");
    // 부수효과는 성공 글 1건만 (단건 PATCH 와 같은 함수)
    expect(reclaim).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(notifyContent).toHaveBeenCalledTimes(1);
    expect(notifyContent.mock.calls[0]![1]).toMatchObject({ postId: id(1), kind: "hidden" });
    // C5: 성공 id 묶음으로 한 번
    expect(resolveReports).toHaveBeenCalledTimes(1);
    expect(resolveReports.mock.calls[0]![2]).toMatchObject({ targetType: "post", targetIds: [id(1)], action: "hide" });
    expect(j.closedReportIds).toEqual(["rep-1", "rep-2"]);
  });

  it("다시 공개는 신고 종결·포인트 회수를 하지 않는다", async () => {
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select") return { data: [rows[2]], error: null };
      if (c.table === "community_posts" && c.op === "update") return { data: [{ id: id(3) }], error: null };
      return { data: null, error: null };
    };
    const res = await post(bulkStatus as never, "bulk-status", { action: "restore", ids: [id(3)] });
    const j = (await res.json()) as { done: number };
    expect(j.done).toBe(1);
    expect(resolveReports).not.toHaveBeenCalled();
    expect(reclaim).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.table === "point_promotion_orders")).toBe(false);
  });
});

describe("「검색 결과 전체」 조건 = 목록 GET 조건 (같은 함수)", () => {
  it("탭·검색·작성자·주제·출처·기간 필터가 목록과 같다", async () => {
    const query = "tab=notices&q=sale&userId=u1&topicSlug=travel&origin=member&period=custom&from=2026-11-01&to=2026-11-30";
    handler = (c) =>
      c.table === "community_posts" && c.op === "select"
        ? { data: [], error: null, count: 0 }
        : { data: null, error: null };
    const { NextRequest } = await import("next/server");
    await listGet(new NextRequest(`${URL_BASE}?${query}&limit=50&offset=0`) as never);
    const listCall = fake.calls.find((c) => c.table === "community_posts" && c.op === "select")!;
    fake.calls.length = 0;
    const res = await post(bulkStatus as never, "bulk-status", { action: "hide", reason: "스팸 글", filterQuery: query, expectedTotal: 0 });
    expect(((await res.json()) as { error: string }).error).toBe("no_targets");
    const bulkCall = fake.calls.find((c) => c.table === "community_posts" && c.op === "select")!;
    // 공지·고정 조건의 지금 시각만 다를 수 있다 — 시각을 지우고 비교
    const norm = (f: FakeCall["filters"]) => f.map(([k, c, v]) => [k, c, typeof v === "string" ? v.replace(/"[^"]+"/g, '"T"') : v]);
    expect(norm(bulkCall.filters)).toEqual(norm(listCall.filters));
    expect(listCall.filters.some(([k, c, v]) => k === "eq" && c === "user_id" && v === "u1")).toBe(true);
    expect(listCall.filters.some(([k]) => k === "or")).toBe(true);
  });
});

describe("「검색 결과 전체」 — 화면이 본 건수와 다르면 409 stale_selection (재감사 3)", () => {
  const route = [
    ["bulk-status", bulkStatus, { action: "hide", reason: "스팸 글" }],
    ["bulk-topic", bulkTopic, { topicId: "11111111-1111-4111-8111-111111111111", topicSlug: "travel" }],
    ["bulk-delete", bulkDelete, { reason: "스팸 글" }],
  ] as const;
  it.each(route)("%s: 화면 3건 · 지금 4건 → 409, 아무것도 안 바꿈", async (path, r, base) => {
    handler = (c) =>
      c.table === "community_posts" && c.op === "select"
        ? { data: [1, 2, 3, 4].map((n) => ({ id: id(n) })), error: null, count: 4 }
        : { data: null, error: null };
    const res = await post(r as never, path, { ...base, filterQuery: "tab=deleted&userId=u1", expectedTotal: 3 });
    expect(res.status).toBe(409);
    const j = (await res.json()) as { error: string; total: number };
    expect(j.error).toBe("stale_selection");
    expect(j.total).toBe(4);
    expect(fake.calls.some((c) => c.op === "update" || c.op === "delete")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });
  it.each(route)("%s: expectedTotal 없음 → 400", async (path, r, base) => {
    const res = await post(r as never, path, { ...base, filterQuery: "tab=deleted" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("expected_total_required");
  });
  it.each(route)("%s: 상대 기간(7d) → 400 relative_period", async (path, r, base) => {
    const res = await post(r as never, path, { ...base, filterQuery: "tab=deleted&period=7d", expectedTotal: 3 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("relative_period");
    expect(fake.calls.length).toBe(0);
  });
  it("화면은 상대 기간을 그 순간의 절대 날짜로 바꿔 보낸다", async () => {
    const { absolutizeCommunityPostFilterQuery } = await import("@/lib/admin/community-admin/community-post-list-filter");
    const q = absolutizeCommunityPostFilterQuery("tab=active&period=7d", new Date("2026-12-02T03:00:00Z"));
    const sp = new URLSearchParams(q);
    expect([sp.get("period"), sp.get("from"), sp.get("to"), sp.get("tab")]).toEqual(["custom", "2026-11-26", "2026-12-02", "active"]);
  });
});

describe("bulk-topic — 질문 글을 질문 불허 주제로 옮기면 그 글만 실패 (재감사 1)", () => {
  const T = "11111111-1111-4111-8111-111111111111";
  it("is_question 글 → question_not_allowed, 나머지는 변경 · 변경 조건에 질문 아님", async () => {
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select")
        return {
          data: [
            { id: id(1), user_id: "u1", origin_kind: "member", topic_id: "old", is_question: false },
            { id: id(2), user_id: "u1", origin_kind: "member", topic_id: "old", is_question: true },
          ],
          error: null,
        };
      if (c.table === "community_posts" && c.op === "update") return { data: [{ id: id(1) }], error: null };
      return { data: null, error: null };
    };
    const res = await post(bulkTopic as never, "bulk-topic", { topicId: T, topicSlug: "travel", ids: [id(1), id(2)] });
    const j = (await res.json()) as { done: number; failures: { id: string; reason: string }[] };
    expect(j.done).toBe(1);
    expect(j.failures).toEqual([{ id: id(2), reason: "question_not_allowed" }]);
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(filterValue(upd, "in", "id")).toEqual([id(1)]);
    expect(filterValue(upd, "not", "is_question")).toEqual(["is", true]);
  });
});

describe("bulk-topic — 주제 확인 · 주제 고정 글 제외", () => {
  const T = "11111111-1111-4111-8111-111111111111";
  it("없는 주제 → 400 invalid_topic", async () => {
    const res = await post(bulkTopic as never, "bulk-topic", { topicId: T, topicSlug: "nope", ids: [id(1)] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_topic");
  });

  it("주제에 고정 중인 글·같은 주제는 실패, 나머지만 이전 주제 조건으로 변경", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select")
        return {
          data: [
            { id: id(1), user_id: "u1", origin_kind: "member", topic_id: "old", pin_scope: null, pinned_at: null },
            { id: id(2), user_id: "u1", origin_kind: "member", topic_id: "old", pin_scope: "topic", pinned_at: "x", pinned_until: future },
            { id: id(3), user_id: "u1", origin_kind: "member", topic_id: T },
          ],
          error: null,
        };
      if (c.table === "community_posts" && c.op === "update") return { data: [{ id: id(1) }], error: null };
      return { data: null, error: null };
    };
    const res = await post(bulkTopic as never, "bulk-topic", { topicId: T, topicSlug: "travel", ids: [id(1), id(2), id(3)] });
    const j = (await res.json()) as { done: number; failures: { id: string; reason: string }[] };
    expect(j.done).toBe(1);
    expect(j.failures).toEqual(
      expect.arrayContaining([
        { id: id(2), reason: "topic_pinned" },
        { id: id(3), reason: "no_updates" },
      ])
    );
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(filterValue(upd, "eq", "topic_id")).toBe("old");
    expect(upd.values).toMatchObject({ topic_id: T, topic_slug: "travel", last_edited_role: "admin" });
    expect(notifyContent.mock.calls[0]![1]).toMatchObject({ kind: "edited" });
  });
});

describe("탭 건수 — 7개 탭을 추가 조회 5번으로", () => {
  it.each(["active", "hidden", "deleted", "notices", "imported", "reported", "all"] as const)("지금 탭 %s", (tab) => {
    const plan = planCommunityPostTabCounts(tab);
    expect(plan.countTargets).toHaveLength(5);
    expect(plan.countTargets).not.toContain(tab);
    const counted = Object.fromEntries(plan.countTargets.map((x) => [x, { active: 76, hidden: 117, deleted: 29, notices: 0, imported: 117, reported: 0, all: 222 }[x]]));
    const cur = { active: 76, hidden: 117, deleted: 29, notices: 0, imported: 117, reported: 0, all: 222 }[tab];
    expect(plan.assemble(cur, counted)).toEqual({ active: 76, hidden: 117, deleted: 29, notices: 0, imported: 117, reported: 0, all: 222 });
  });
});

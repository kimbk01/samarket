/**
 * 정보 공유 어드민 3단계 — 댓글 상세 시트 API (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C4·C5·C6).
 * - 댓글 수정: 409(updated_at 조건) · 수정+이력 = DB 함수 한 번 · 이력 표·함수가 없으면 수정하지 않음(503)
 * - 영구 삭제: 최고 관리자만 · 삭제 30일·열린 신고·답글 조건 · 감사 기록 실패면 지우지 않음
 * - 일괄: 서버 1회 · 댓글마다 조건부 변경 · 성공/실패 집계 · 숨김·삭제된 것만 열린 신고 함께 종결(C5)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCommunitySupabase,
  filterValue,
  jsonRequest,
  type FakeCall,
  type FakeResult,
  type FakeRpcCall,
} from "./fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
let rpcHandler: (call: FakeRpcCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase(
  (c) => handler(c),
  (c) => rpcHandler(c)
);

let superAdmin = true;
const audit = vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }));
const notifyContent = vi.fn(async (..._a: unknown[]) => undefined);
const reclaim = vi.fn(async (..._a: unknown[]) => undefined);
const reclaimEdit = vi.fn(async (..._a: unknown[]) => undefined);
const resolveReports = vi.fn(async (..._a: unknown[]) => ({ closedIds: ["r-1", "r-2"], warning: false }));

vi.mock("@/lib/admin/community-admin/community-admin-guards", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireCommunityAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb }),
    requireCommunitySuperAdmin: async () =>
      superAdmin
        ? { ok: true, userId: "super-1", actor: { userId: "super-1" }, sb: fake.sb }
        : { ok: false, response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }) },
  };
});
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunityContentModerated: (...a: unknown[]) => notifyContent(...a),
}));
vi.mock("@/lib/points/community-point-bridge", () => ({
  applyCommunityPointReclaimOnModeration: (...a: unknown[]) => reclaim(...a),
  applyCommunityPointReclaimOnCommentEdit: (...a: unknown[]) => reclaimEdit(...a),
}));
vi.mock("@/lib/admin/community-admin/resolve-target-reports.server", () => ({
  resolveOpenReportsForTargets: (...a: unknown[]) => resolveReports(...a),
  closeOpenReportsAfterPostRemoval: async (sb: unknown, req: unknown, i: { postId: string; action: string; actorId: string; reason: string | null }) => {
    const c = (await resolveReports(sb, req, { targetType: "post", targetIds: [i.postId], action: i.action, actorId: i.actorId, reason: i.reason ?? "" })) as { closedIds: string[]; warning: boolean };
    return { closedReportIds: c.closedIds, reportCloseWarning: c.warning };
  },
}));
vi.mock("@/lib/community-feed/community-ops-settings", () => ({
  getCommunityFeedOps: async () => ({ max_comment_length: 20 }),
}));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({
  invalidateCommunityPostDetailSharedCache: () => undefined,
}));

import { PATCH as contentPatch } from "@/app/api/admin/community/engine/comments/[commentId]/content/route";
import { POST as hardDeletePost } from "@/app/api/admin/community/engine/comments/[commentId]/hard-delete/route";
import { POST as bulkPost } from "@/app/api/admin/community/engine/comments/bulk/route";
import { PATCH as statusPatch } from "@/app/api/admin/community/engine/comments/[commentId]/route";

const LOADED = "2026-12-01T01:00:00.123456+00:00";
const params = (id = "c-1") => ({ params: Promise.resolve({ commentId: id }) });

const CID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

beforeEach(() => {
  fake.calls.length = 0;
  fake.rpcCalls.length = 0;
  handler = () => ({ data: null, error: null });
  rpcHandler = () => ({ data: null, error: null });
  superAdmin = true;
  audit.mockClear();
  audit.mockImplementation(async () => ({ ok: true }));
  notifyContent.mockClear();
  reclaim.mockClear();
  reclaimEdit.mockClear();
  resolveReports.mockClear();
});

describe("댓글 수정 PATCH …/content", () => {
  const call = (body: Record<string, unknown>) =>
    contentPatch(
      jsonRequest("https://x.test/api/admin/community/engine/comments/c-1/content", "PATCH", body) as never,
      params()
    );

  it("수정+이력은 DB 함수 한 번 — 화면이 읽은 updated_at 원문을 그대로 넘기고, 성공 뒤 감사·작성자 알림(edited)·포인트 자격 확인", async () => {
    rpcHandler = () => ({
      data: {
        ok: true,
        comment_id: "c-1",
        post_id: "post-1",
        user_id: "author-1",
        prev_content: "옛 본문",
        content: "새 본문",
        updated_at: "2026-12-02T01:00:00.5+00:00",
        revision_id: 7,
      },
      error: null,
    });
    const res = await call({ content: " 새 본문 ", expectedUpdatedAt: LOADED, reason: "욕설" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; revisionId: string };
    expect(body.revisionId).toBe("7");
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0]).toEqual({
      fn: "admin_community_comment_edit",
      args: { p_comment_id: "c-1", p_expected_updated_at: LOADED, p_content: "새 본문", p_editor_id: "admin-1", p_reason: "욕설" },
    });
    // 댓글 행을 앱 코드가 직접 바꾸지 않는다 — 수정과 이력은 DB 함수 안에서만
    expect(fake.calls.some((c) => c.table === "community_comments" && c.op === "update")).toBe(false);
    expect(fake.calls.some((c) => c.table === "community_comment_revisions")).toBe(false);
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ action: "community_comment.content_edit", before: expect.objectContaining({ content: "옛 본문" }) })
    );
    expect(notifyContent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: "author-1", postId: "post-1", commentId: "c-1", kind: "edited", reason: "욕설" })
    );
    expect(reclaimEdit).toHaveBeenCalledWith({ commentId: "c-1", content: "새 본문" });
  });

  it("409 — 그 사이 다른 관리자가 바꿈(updated_at 불일치): 감사·알림 없음", async () => {
    rpcHandler = () => ({ data: { ok: false, error: "conflict", updated_at: "2026-12-02T00:00:00+00:00" }, error: null });
    const res = await call({ content: "새 본문", expectedUpdatedAt: LOADED, reason: "욕설" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("conflict");
    expect(audit).not.toHaveBeenCalled();
    expect(notifyContent).not.toHaveBeenCalled();
  });

  it("이력 표·함수가 아직 없으면(마이그레이션 적용 전) 503 — 수정도 하지 않는다", async () => {
    rpcHandler = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const res = await call({ content: "새 본문", expectedUpdatedAt: LOADED, reason: "욕설" });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("comment_revisions_not_ready");
    expect(fake.calls.some((c) => c.table === "community_comments" && c.op === "update")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
    expect(notifyContent).not.toHaveBeenCalled();
    expect(reclaimEdit).not.toHaveBeenCalled();
  });

  it("사유·본문·길이·updated_at 은 DB 전에 막는다", async () => {
    expect((await call({ content: "새 본문", expectedUpdatedAt: LOADED })).status).toBe(400);
    expect((await call({ content: "  ", expectedUpdatedAt: LOADED, reason: "욕설" })).status).toBe(400);
    expect((await call({ content: "새 본문", reason: "욕설" })).status).toBe(400);
    const long = await call({ content: "가".repeat(21), expectedUpdatedAt: LOADED, reason: "욕설" });
    expect(((await long.json()) as { error: string; max: number })).toMatchObject({ error: "comment_too_long", max: 20 });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("구조 확인: 마이그레이션 함수가 본문 UPDATE 와 이력 INSERT 를 한 함수(한 트랜잭션)에서 하고, updated_at 조건이 다르면 바꾸지 않는다", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20271202200000_community_comment_revisions_deleted_at.sql"),
      "utf8"
    );
    const fn = sql.slice(sql.indexOf("create or replace function public.admin_community_comment_edit"));
    const conflictAt = fn.indexOf("'conflict'");
    const updateAt = fn.indexOf("update public.community_comments");
    const insertAt = fn.indexOf("insert into public.community_comment_revisions");
    expect(conflictAt).toBeGreaterThan(0);
    expect(updateAt).toBeGreaterThan(conflictAt);
    expect(insertAt).toBeGreaterThan(updateAt);
    expect(fn).toContain("for update");
    expect(sql).toContain("enable row level security");
    expect(sql).toMatch(/revoke all on table public\.community_comment_revisions from anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.admin_community_comment_edit\([^)]*\) to service_role/);
  });
});

describe("영구 삭제 POST …/hard-delete", () => {
  const OLD = new Date(Date.now() - 31 * 86_400_000).toISOString();
  const RECENT = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const deletedRow = { id: "c-1", post_id: "post-1", user_id: "author-1", status: "deleted", moderated_at: OLD, updated_at: OLD };
  const call = (body: Record<string, unknown> = { reason: "증거 보존 기간 지남" }) =>
    hardDeletePost(
      jsonRequest("https://x.test/api/admin/community/engine/comments/c-1/hard-delete", "POST", body) as never,
      params()
    );
  const setup = (opts: { row?: Record<string, unknown> | null; reports?: readonly unknown[]; replies?: readonly unknown[]; removed?: readonly unknown[] }) => {
    handler = (c) => {
      if (c.table === "community_reports") return { data: opts.reports ?? [], error: null };
      if (c.table === "community_comments" && c.op === "delete") return { data: opts.removed ?? [{ id: "c-1" }], error: null };
      if (c.table === "community_comments" && filterValue(c, "eq", "parent_id")) return { data: opts.replies ?? [], error: null };
      if (c.table === "community_comments") return { data: opts.row === undefined ? deletedRow : opts.row, error: null };
      return { data: null, error: null };
    };
  };

  it("최고 관리자가 아니면 403 — 아무것도 읽거나 지우지 않는다", async () => {
    superAdmin = false;
    setup({});
    const res = await call();
    expect(res.status).toBe(403);
    expect(fake.calls).toHaveLength(0);
  });

  it("조건 충족: 감사 기록(행 전체) 뒤 status=deleted 조건으로 지우고 포인트 회수 함수를 부른다", async () => {
    setup({});
    const res = await call();
    expect(res.status).toBe(200);
    const auditOrder = audit.mock.invocationCallOrder[0]!;
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ action: "community_comment.hard_delete", before: deletedRow, after: null })
    );
    const del = fake.calls.find((c) => c.op === "delete")!;
    expect(filterValue(del, "eq", "id")).toBe("c-1");
    expect(filterValue(del, "eq", "status")).toBe("deleted");
    expect(auditOrder).toBeLessThan(reclaim.mock.invocationCallOrder[0]!);
    expect(reclaim).toHaveBeenCalledWith({ targetId: "c-1", targetType: "comment", triggerType: "admin_remove" });
  });

  it.each([
    ["not_deleted", { row: { ...deletedRow, status: "hidden" } }],
    ["too_recent", { row: { ...deletedRow, moderated_at: RECENT, updated_at: RECENT } }],
    ["open_reports", { reports: [{ id: "r-1" }] }],
    ["has_replies", { replies: [{ id: "reply-1" }] }],
  ] as const)("막힘 %s → 400, 지우지 않음", async (code, opts) => {
    setup(opts);
    const res = await call();
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(code);
    expect(fake.calls.some((c) => c.op === "delete")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("감사 기록 실패면 지우지 않는다", async () => {
    setup({});
    audit.mockImplementation(async () => ({ ok: false, error: "x" }));
    const res = await call();
    expect(((await res.json()) as { error: string }).error).toBe("audit_failed");
    expect(fake.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("삭제 시각은 deleted_at 이 먼저 — 최근 삭제(deleted_at)면 moderated_at·updated_at 이 오래돼도 막는다", async () => {
    setup({ row: { ...deletedRow, deleted_at: RECENT } });
    const res = await call();
    expect(((await res.json()) as { error: string }).error).toBe("too_recent");
    setup({ row: { ...deletedRow, moderated_at: null, updated_at: RECENT, deleted_at: OLD } });
    expect((await call()).status).toBe(200);
  });

  it("구조 확인: deleted_at 칸·기존 삭제 행 채우기·트리거(삭제 → now(), 다른 상태 → null, 작성자·관리자 공통)", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20271202200000_community_comment_revisions_deleted_at.sql"),
      "utf8"
    );
    expect(sql).toContain("add column if not exists deleted_at timestamptz");
    expect(sql).toMatch(/set deleted_at = coalesce\(moderated_at, updated_at, created_at\)/);
    const fn = sql.slice(sql.indexOf("create or replace function public.community_comments_track_deleted_at"));
    expect(fn).toMatch(/new\.deleted_at := now\(\)/);
    expect(fn).toMatch(/else\s+new\.deleted_at := null/);
    expect(sql).toMatch(/before insert or update of status, is_deleted on public\.community_comments/);
    // 채우기는 트리거보다 먼저 (기존 행을 트리거 now() 로 덮지 않음)
    expect(sql.indexOf("set deleted_at = coalesce")).toBeLessThan(sql.indexOf("create trigger trg_community_comments_track_deleted_at"));
  });

  it("사유 없으면 400 · 없는 댓글 404", async () => {
    setup({});
    expect((await call({})).status).toBe(400);
    setup({ row: null });
    expect((await call()).status).toBe(404);
  });
});

describe("일괄 POST …/bulk (C6) · 열린 신고 함께 종결 (C5)", () => {
  const rows = [
    { id: CID(1), post_id: "post-1", user_id: "u-1", status: "active", is_hidden: false, is_deleted: false, moderated_by: null },
    { id: CID(2), post_id: "post-1", user_id: "u-2", status: "hidden", is_hidden: true, is_deleted: false, moderated_by: "admin-9" },
  ];
  const call = (body: Record<string, unknown>) =>
    bulkPost(jsonRequest("https://x.test/api/admin/community/engine/comments/bulk", "POST", body) as never);

  it("서버 1회: 댓글마다 조건부 변경 · 성공/실패 집계 · 바뀐 댓글만 열린 신고 종결", async () => {
    handler = (c) => {
      if (c.op === "select" && c.terminal === "many") return { data: rows, error: null };
      if (c.op === "update") return { data: { ...rows[0], status: "hidden" }, error: null };
      return { data: null, error: null };
    };
    const res = await call({
      status: "hidden",
      reason: "광고",
      items: [
        { id: CID(1), expectedStatus: "active" },
        { id: CID(2), expectedStatus: "active" }, // 화면이 본 상태와 다름 → 충돌
        { id: CID(404), expectedStatus: "active" }, // 없음
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      total: number;
      okCount: number;
      failed: Array<{ id: string; code: string }>;
      closedReportCount: number;
    };
    expect(body.total).toBe(3);
    expect(body.okCount).toBe(1);
    expect(body.failed).toEqual([
      { id: CID(2), code: "conflict" },
      { id: CID(404), code: "not_found" },
    ]);
    expect(body.closedReportCount).toBe(2);
    const updates = fake.calls.filter((c) => c.op === "update");
    expect(updates).toHaveLength(1);
    expect(filterValue(updates[0]!, "eq", "id")).toBe(CID(1));
    expect(filterValue(updates[0]!, "eq", "status")).toBe("active");
    // 단건과 같은 부수효과: 포인트 회수 · 감사 · 작성자 알림
    expect(reclaim).toHaveBeenCalledWith({ targetId: CID(1), targetType: "comment", triggerType: "admin_remove" });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(notifyContent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ commentId: CID(1), kind: "hidden" }));
    expect(resolveReports).toHaveBeenCalledTimes(1);
    expect(resolveReports).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      targetType: "comment",
      targetIds: [CID(1)],
      action: "hide",
      actorId: "admin-1",
      reason: "광고",
    });
  });

  it("다시 공개는 신고를 닫지 않고, 작성자가 지운 댓글은 실패로 센다", async () => {
    const authorDeleted = { id: CID(3), post_id: "post-1", user_id: "u-3", status: "deleted", is_hidden: false, is_deleted: true, moderated_by: null };
    handler = (c) => {
      if (c.op === "select" && c.terminal === "many") return { data: [rows[1], authorDeleted], error: null };
      if (c.op === "update") return { data: { ...rows[1], status: "active" }, error: null };
      return { data: null, error: null };
    };
    const res = await call({
      status: "active",
      items: [
        { id: CID(2), expectedStatus: "hidden" },
        { id: CID(3), expectedStatus: "deleted" },
      ],
    });
    const body = (await res.json()) as { okCount: number; failed: Array<{ code: string }> };
    expect(body.okCount).toBe(1);
    expect(body.failed).toEqual([{ id: CID(3), code: "author_deleted_not_restorable" }]);
    expect(resolveReports).not.toHaveBeenCalled();
  });

  it("숨김·삭제는 사유 필수 · 상한 100건", async () => {
    expect((await call({ status: "deleted", items: [{ id: CID(1), expectedStatus: "active" }] })).status).toBe(400);
    const many = Array.from({ length: 101 }, (_, i) => ({ id: CID(1000 + i), expectedStatus: "active" }));
    expect((await call({ status: "active", items: many })).status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("일괄 POST …/bulk — id 형식 · 검색 결과 전체 (재감사 6·14)", () => {
  const call = (body: Record<string, unknown>) =>
    bulkPost(jsonRequest("https://x.test/api/admin/community/engine/comments/bulk", "POST", body) as never);

  it("uuid 가 아닌 id → 400 invalid_ids, DB 를 부르지 않는다", async () => {
    const res = await call({ status: "active", items: [{ id: "not-a-uuid", expectedStatus: "hidden" }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_ids");
    expect(fake.calls).toHaveLength(0);
  });

  it("검색 결과 전체: 목록과 같은 조건으로 다시 센 수가 화면 건수와 다르면 409 stale_selection — 아무것도 바꾸지 않음", async () => {
    rpcHandler = () => ({ data: { total: 4, ids: [CID(1), CID(2), CID(3), CID(4)] }, error: null });
    const res = await call({ status: "hidden", reason: "광고", filterQuery: "status=active&userId=" + CID(9) + "&q=sale", expectedTotal: 3 });
    expect(res.status).toBe(409);
    const j = (await res.json()) as { error: string; total: number };
    expect([j.error, j.total]).toEqual(["stale_selection", 4]);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
    // 목록 GET 과 같은 인자 (작성자·상태·검색)
    expect(fake.rpcCalls[0]!.fn).toBe("admin_community_comments_page");
    expect(fake.rpcCalls[0]!.args).toMatchObject({ p_user_id: CID(9), p_status: "active", p_q_pattern: "%sale%", p_limit: 100, p_offset: 0 });
  });

  it("검색 결과 전체: 건수가 같으면 그 순간 상태를 기대 상태로 조건부 변경", async () => {
    rpcHandler = () => ({ data: { total: 2, ids: [CID(1), CID(2)] }, error: null });
    const rows = [
      { id: CID(1), post_id: "post-1", user_id: "u-1", status: "active", is_hidden: false, is_deleted: false },
      { id: CID(2), post_id: "post-1", user_id: "u-2", status: "active", is_hidden: false, is_deleted: false },
    ];
    handler = (c) => {
      if (c.op === "select" && c.terminal === "many") return { data: rows, error: null };
      if (c.op === "update") return { data: { ...rows[0], status: "hidden" }, error: null };
      return { data: null, error: null };
    };
    const res = await call({ status: "hidden", reason: "광고", filterQuery: "status=active", expectedTotal: 2 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { okCount: number }).okCount).toBe(2);
    const updates = fake.calls.filter((c) => c.op === "update");
    expect(updates.map((u) => filterValue(u, "eq", "status"))).toEqual(["active", "active"]);
  });

  it("검색 결과 전체: 상대 기간 400 · 화면 건수 없음 400", async () => {
    expect(((await (await call({ status: "active", filterQuery: "period=today", expectedTotal: 1 })).json()) as { error: string }).error).toBe("relative_period");
    expect(((await (await call({ status: "active", filterQuery: "status=hidden" })).json()) as { error: string }).error).toBe("expected_total_required");
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe("단건 PATCH — 삭제 성공 시 열린 신고 함께 종결 (C5)", () => {
  it("삭제 → resolveOpenReportsForTargets(comment, delete) · 응답에 닫은 건수", async () => {
    const row = { id: "c-1", post_id: "post-1", user_id: "u-1", status: "active", is_hidden: false, is_deleted: false };
    handler = (c) =>
      c.op === "select" ? { data: [row], error: null } : { data: { ...row, status: "deleted" }, error: null };
    const res = await statusPatch(
      jsonRequest("https://x.test/api/admin/community/engine/comments/c-1", "PATCH", {
        status: "deleted",
        expectedStatus: "active",
        reason: "욕설",
      }) as never,
      params()
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { closedReportCount: number }).closedReportCount).toBe(2);
    expect(resolveReports).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      targetType: "comment",
      targetIds: ["c-1"],
      action: "delete",
      actorId: "admin-1",
      reason: "욕설",
    });
  });
});

/**
 * 정보 공유 어드민 4단계 — 이의신청 판정(C10) · 활동 제한 기간 변경·경고 철회·일괄(C9) 라우트 계약 (가짜 DB).
 * 설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C9·C10 · 마이그레이션 20271202240200.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCommunitySupabase, type FakeCall, type FakeResult, type FakeRpcCall } from "./fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: [], error: null });
let rpcHandler: (call: FakeRpcCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase(
  (c) => handler(c),
  (c) => rpcHandler(c)
);

const actor = { permissions: ["reports", "support"] as string[], isSuperAdmin: false };
const supportGate = { ok: true };

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () => ({
    ok: true,
    userId: "admin-1",
    actor: { userId: "admin-1", permissions: actor.permissions, isSuperAdmin: actor.isSuperAdmin },
    sb: fake.sb,
  }),
}));
vi.mock("@/lib/admin/require-admin-permission", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireAdminPermission: async () =>
      supportGate.ok
        ? { ok: true, actor: { userId: "admin-1", permissions: ["support"], isSuperAdmin: false }, sb: fake.sb }
        : { ok: false, response: NextResponse.json({ ok: false, error: "forbidden_permission" }, { status: 403 }) },
    // 정보 공유 5단계 D7: 범위 권한 가드가 원래 키 거부 뒤 `community` 키를 확인할 때 읽는 actor (이 시험 관리자는 `community` 키 없음)
    requireAdminApiActor: async () => ({ ok: true, actor: { userId: "admin-1", permissions: [], isSuperAdmin: false }, sb: fake.sb }),
  };
});
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async () => new Map([["admin-1", { nickname: "운영자" }]]),
  formatAdminMemberLabel: () => "회원",
  adminMemberHref: (id: string) => `/admin/users/${id}`,
}));
const audits: Array<Record<string, unknown>> = [];
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: async (_sb: unknown, _req: unknown, input: Record<string, unknown>) => {
    audits.push(input);
    return { ok: true };
  },
}));
const notifySanction = vi.fn(async (_sb: unknown, _a: Record<string, unknown>) => undefined);
const notifyContent = vi.fn(async (_sb: unknown, _a: Record<string, unknown>) => undefined);
const notifyAppeal = vi.fn(async (_sb: unknown, _a: Record<string, unknown>) => undefined);
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunityAppealDecided: (sb: unknown, a: Record<string, unknown>) => notifyAppeal(sb, a),
  notifyCommunitySanction: (sb: unknown, a: Record<string, unknown>) => notifySanction(sb, a),
  notifyCommunityContentModerated: (sb: unknown, a: Record<string, unknown>) => notifyContent(sb, a),
}));
const invalidatePost = vi.fn();
const invalidateFeed = vi.fn();
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({
  invalidateCommunityPostDetailSharedCache: (ids: Iterable<string>) => invalidatePost([...ids]),
}));
vi.mock("@/lib/community-feed/community-feed-top-candidates-cache.server", () => ({
  invalidateCommunityFeedTopCandidatesCache: () => invalidateFeed(),
}));
vi.mock("@/lib/support/support-case-service", () => ({
  SUPPORT_MESSAGE_BODY_MAX: 8000,
  enrichSupportCasesForAdminDisplay: async (_sb: unknown, rows: Array<Record<string, unknown>>) =>
    rows.map((r) => ({ ...r, requester_display_name: "회원A", requester_email: null, owner_store_name: null })),
}));

import { POST as decidePOST } from "@/app/api/admin/community/appeals/[caseId]/decide/route";
import { GET as appealsGET } from "@/app/api/admin/community/appeals/route";
import { POST as periodPOST } from "@/app/api/admin/community/restrictions/[id]/period/route";
import { POST as revokePOST } from "@/app/api/admin/community/restrictions/[id]/revoke/route";
import { POST as bulkRevokePOST } from "@/app/api/admin/community/restrictions/bulk-revoke/route";
import { POST as restrictionsPOST } from "@/app/api/admin/community/restrictions/route";
import { communityAppealsRedirectHref } from "@/components/admin/community/appeals/community-appeal-types";

const CASE = "11111111-1111-4111-8111-111111111111";
const SANCTION = "22222222-2222-4222-8222-222222222222";
const POST_ID = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const S2 = "55555555-5555-4555-8555-555555555555";
const S3 = "66666666-6666-4666-8666-666666666666";

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = (path: string, params: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}?${new URLSearchParams(params).toString()}`);
const ctx = <K extends string>(k: K, v: string) => ({ params: Promise.resolve({ [k]: v } as Record<K, string>) });
const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

beforeEach(() => {
  fake.calls.length = 0;
  fake.rpcCalls.length = 0;
  audits.length = 0;
  notifySanction.mockClear();
  notifyContent.mockClear();
  notifyAppeal.mockClear();
  invalidatePost.mockClear();
  invalidateFeed.mockClear();
  actor.permissions = ["reports", "support"];
  actor.isSuperAdmin = false;
  supportGate.ok = true;
  handler = () => ({ data: [], error: null });
  rpcHandler = () => ({ data: null, error: null });
});

const DECIDED_OK = {
  ok: true,
  id: "dec-1",
  decision: "accepted",
  requester_user_id: MEMBER,
  reference_type: "COMMUNITY_SANCTION",
  reference_id: SANCTION,
  sanction_id: SANCTION,
  sanction_kind: "community_restriction",
  sanction_restriction: "post",
  sanction_revoked: true,
  post_id: POST_ID,
  post_restored: true,
  comment_id: null,
  comment_post_id: null,
  comment_restored: false,
};

describe("POST /api/admin/community/appeals/:caseId/decide — 판정 함수 1번 + 커밋 뒤 감사·알림", () => {
  it("이의 인정: DB 함수 인자 · 제한 해제·다시 공개 결과 → 회원 알림은 「판정 결과」 1건(해제·공개를 본문에 합침) · 감사 3건·캐시 만료", async () => {
    rpcHandler = () => ({ data: DECIDED_OK, error: null });
    const res = await decidePOST(post(`/api/admin/community/appeals/${CASE}/decide`, { decision: "accepted", reason: "모임 공지였음" }), ctx("caseId", CASE));
    expect(res.status).toBe(200);
    const j = await json(res);
    expect(j).toMatchObject({ ok: true, decision: "accepted", sanctionRevoked: true, postRestored: true, commentRestored: false });
    expect(fake.rpcCalls).toEqual([
      { fn: "admin_decide_community_appeal", args: { p_case_id: CASE, p_decision: "accepted", p_reason: "모임 공지였음", p_actor_id: "admin-1", p_reply: null } },
    ]);
    // 해제·다시 공개는 DB 함수가 했다 — 라우트가 sanctions·community_posts 를 직접 바꾸지 않는다
    expect(fake.calls.filter((c) => c.op !== "select")).toHaveLength(0);
    // 개별 해제·다시 공개 알림 없음 — 판정 결과 1건에 합친다
    expect(notifySanction).not.toHaveBeenCalled();
    expect(notifyContent).not.toHaveBeenCalled();
    expect(notifyAppeal).toHaveBeenCalledTimes(1);
    expect(notifyAppeal.mock.calls[0][1]).toEqual({
      userId: MEMBER,
      caseId: CASE,
      decision: "accepted",
      reason: "모임 공지였음",
      effects: { sanctionLifted: "restriction", postRestored: true, commentRestored: false, replied: false },
    });
    expect(audits.map((a) => a.action)).toEqual(["community_sanction.revoke", "community_post.status_active", "community_appeal.accepted"]);
    expect(audits[2]).toMatchObject({ targetType: "community_sanction", targetId: SANCTION });
    expect(invalidatePost).toHaveBeenCalledWith([POST_ID]);
    expect(invalidateFeed).toHaveBeenCalledTimes(1);
  });

  it("경고에 대한 이의 인정 → 판정 결과 알림 본문에 「경고 철회」 · 감사 withdraw_warning", async () => {
    rpcHandler = () => ({ data: { ...DECIDED_OK, sanction_kind: "warning", sanction_restriction: null, post_restored: false, post_id: null }, error: null });
    await decidePOST(post(`/api/admin/community/appeals/${CASE}/decide`, { decision: "accepted", reason: "오해" }), ctx("caseId", CASE));
    expect(notifySanction).not.toHaveBeenCalled();
    expect(notifyAppeal.mock.calls[0][1]).toMatchObject({ effects: { sanctionLifted: "warning", postRestored: false } });
    expect(audits.map((a) => a.action)).toEqual(["community_sanction.withdraw_warning", "community_appeal.accepted"]);
  });

  it("이의 기각(답변 없이): 해제·공개 알림은 없고 판정 결과 알림 1건(문의 링크용 caseId) · 문의 닫힘 · 판정 감사 1건", async () => {
    rpcHandler = () => ({
      data: { ...DECIDED_OK, decision: "rejected", sanction_revoked: false, post_restored: false, case_closed: true },
      error: null,
    });
    const res = await decidePOST(post(`/api/admin/community/appeals/${CASE}/decide`, { decision: "rejected", reason: "광고 맞음" }), ctx("caseId", CASE));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ caseClosed: true });
    expect(notifySanction).not.toHaveBeenCalled();
    expect(notifyContent).not.toHaveBeenCalled();
    expect(notifyAppeal).toHaveBeenCalledTimes(1);
    expect(notifyAppeal.mock.calls[0][1]).toEqual({
      userId: MEMBER,
      caseId: CASE,
      decision: "rejected",
      reason: "광고 맞음",
      effects: { sanctionLifted: null, postRestored: false, commentRestored: false, replied: false },
    });
    expect(audits.map((a) => a.action)).toEqual(["community_appeal.rejected"]);
  });

  it("이의 인정인데 해제·다시 공개할 것이 없어도 판정 결과 알림은 간다", async () => {
    rpcHandler = () => ({
      data: { ...DECIDED_OK, sanction_revoked: false, post_restored: false, comment_restored: false },
      error: null,
    });
    await decidePOST(post(`/x`, { decision: "accepted", reason: "이미 만료" }), ctx("caseId", CASE));
    expect(notifySanction).not.toHaveBeenCalled();
    expect(notifyAppeal).toHaveBeenCalledTimes(1);
    expect(notifyAppeal.mock.calls[0][1]).toMatchObject({ decision: "accepted", caseId: CASE });
  });

  it("답변은 판정 API reply → DB 함수 p_reply(같은 트랜잭션) · 판정 결과 알림에 「답변 등록」 · 답변 알림 따로 없음", async () => {
    rpcHandler = () => ({ data: { ...DECIDED_OK, decision: "rejected", sanction_revoked: false, post_restored: false, reply_message_id: "m-1", case_closed: true }, error: null });
    const res = await decidePOST(post(`/x`, { decision: "rejected", reason: "광고 맞음", reply: "  검토했습니다  " }), ctx("caseId", CASE));
    expect(await json(res)).toMatchObject({ ok: true, replied: true, caseClosed: true });
    expect(fake.rpcCalls[0].args.p_reply).toBe("검토했습니다");
    expect(notifyAppeal).toHaveBeenCalledTimes(1);
    expect(notifyAppeal.mock.calls[0][1]).toMatchObject({ effects: { replied: true } });
    expect((await decidePOST(post(`/x`, { decision: "rejected", reason: "사유", reply: 3 }), ctx("caseId", CASE))).status).toBe(400);
  });

  it("닫힌 문의에 답변을 붙이면 400 reply_case_closed(DB 함수가 거부 — 무시하지 않음) · 알림·감사 없음 · 함수는 바꾸기 전에 거부", async () => {
    rpcHandler = () => ({ data: { ok: false, error: "reply_case_closed" }, error: null });
    const res = await decidePOST(post(`/x`, { decision: "accepted", reason: "오해", reply: "답변" }), ctx("caseId", CASE));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ ok: false, error: "reply_case_closed" });
    expect(notifyAppeal).not.toHaveBeenCalled();
    expect(audits).toHaveLength(0);
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271202240200_community_appeal_decisions_sanction_period.sql"), "utf8");
    const decide = sql.slice(sql.indexOf("create or replace function public.admin_decide_community_appeal"), sql.indexOf("revoke all on function public.admin_decide_community_appeal"));
    const code = decide.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    const guard = code.indexOf("if v_reply is not null and v_case.status in ('RESOLVED', 'ARCHIVED') then");
    expect(guard).toBeGreaterThan(0);
    expect(code.slice(guard, guard + 200)).toContain("'reply_case_closed'");
    for (const mutation of ["admin_revoke_community_sanction(", "update public.community_posts", "insert into public.community_appeal_decisions", "insert into public.support_messages"]) {
      expect(code.indexOf(mutation), mutation).toBeGreaterThan(guard);
    }
  });

  it("판정 DB 함수: 답변 기록 → 문의 종료(처리 완료와 같은 칸) · 「처리 완료」 대기열 알림 없음 · 이미 판정(409)이면 답변 전에 끝", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271202240200_community_appeal_decisions_sanction_period.sql"), "utf8");
    const decide = sql.slice(
      sql.indexOf("create or replace function public.admin_decide_community_appeal"),
      sql.indexOf("revoke all on function public.admin_decide_community_appeal")
    );
    const code = decide.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).toContain("p_reply text default null");
    expect(code).not.toContain("support_transition_case(");
    expect(code).not.toContain("admin_notification_outbox");
    const conflict = code.indexOf("'error', 'conflict'");
    const reply = code.indexOf("insert into public.support_messages");
    const close = code.indexOf("set status = 'RESOLVED', resolved_at = v_now, updated_at = v_now, admin_unread_count = 0");
    expect(conflict).toBeGreaterThan(0);
    expect(reply).toBeGreaterThan(conflict);
    expect(close).toBeGreaterThan(reply);
    expect(code).toContain("values (p_case_id, 'ADMIN', null, p_actor_id, 'PUBLIC', v_reply, v_now)");
    expect(code).toContain("update public.support_sessions set closed_at = v_now, last_seen_at = v_now");
    expect(code).toContain("kind in ('support_customer_replied', 'support_case_assigned')");
    expect(code).toContain("if v_case.status not in ('RESOLVED', 'ARCHIVED') then");
    const page = sql.slice(sql.indexOf("create or replace function public.admin_community_appeals_page"));
    expect(page).toContain("c.status in ('RESOLVED', 'ARCHIVED')");
    expect(page).toContain("'pending', count(*) filter (where decision is null and not closed)");
    expect(page).toContain("(p_tab = 'pending' and a2.decision is null and not a2.closed)");
  });

  it("이미 판정됨 → 409 conflict (알림·감사 없음)", async () => {
    rpcHandler = () => ({ data: { ok: false, error: "conflict", decision: "rejected", decided_at: "2026-12-02T01:00:00Z" }, error: null });
    const res = await decidePOST(post(`/api/admin/community/appeals/${CASE}/decide`, { decision: "accepted", reason: "다시" }), ctx("caseId", CASE));
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ ok: false, error: "conflict", decision: "rejected" });
    expect(audits).toHaveLength(0);
    expect(notifySanction).not.toHaveBeenCalled();
  });

  it("이의신청이 아닌 문의 400 · 없는 문의 404 · 함수 없음(적용 전) 503", async () => {
    rpcHandler = () => ({ data: { ok: false, error: "not_appeal" }, error: null });
    expect((await decidePOST(post(`/x`, { decision: "accepted", reason: "사유" }), ctx("caseId", CASE))).status).toBe(400);
    rpcHandler = () => ({ data: { ok: false, error: "not_found" }, error: null });
    expect((await decidePOST(post(`/x`, { decision: "accepted", reason: "사유" }), ctx("caseId", CASE))).status).toBe(404);
    rpcHandler = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const res = await decidePOST(post(`/x`, { decision: "accepted", reason: "사유" }), ctx("caseId", CASE));
    expect(res.status).toBe(503);
    expect(await json(res)).toMatchObject({ error: "rpc_missing" });
  });

  it("권한: 제재(reports) 있어도 고객지원(support) 없으면 403 — 함수 호출 없음 · 입력 검사 400", async () => {
    actor.permissions = ["reports"];
    const res = await decidePOST(post(`/x`, { decision: "accepted", reason: "사유" }), ctx("caseId", CASE));
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: "forbidden_permission", permission: "support" });
    expect(fake.rpcCalls).toHaveLength(0);
    actor.permissions = ["reports", "support"];
    expect((await decidePOST(post(`/x`, { decision: "maybe", reason: "사유" }), ctx("caseId", CASE))).status).toBe(400);
    expect((await decidePOST(post(`/x`, { decision: "accepted", reason: " " }), ctx("caseId", CASE))).status).toBe(400);
    expect((await decidePOST(post(`/x`, { decision: "accepted", reason: "사유" }), ctx("caseId", "nope"))).status).toBe(400);
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe("GET /api/admin/community/appeals — 탭 건수·페이지 DB 함수 + 문의·판정·제재·신고·글 합치기", () => {
  it("탭·페이지 인자 → 함수 · counts 그대로 · 행 = 함수 순서 · 대상 조치·원 신고·숨긴 글·판정", async () => {
    rpcHandler = () => ({
      data: { ok: true, counts: { pending: 1, accepted: 1, rejected: 0, all: 2 }, total: 2, ids: [CASE, S2] },
      error: null,
    });
    handler = (c) => {
      if (c.table === "support_cases")
        return {
          data: [
            { id: S2, public_case_no: "C-2", status: "RESOLVED", category: "OTHER", subject: "s", created_at: "2026-12-01T00:00:00Z", last_message_at: null, requester_user_id: MEMBER, reference_type: "COMMUNITY_POST", reference_id: POST_ID },
            { id: CASE, public_case_no: "C-1", status: "OPEN", category: "ACCOUNT", subject: "s", created_at: "2026-12-02T00:00:00Z", last_message_at: null, requester_user_id: MEMBER, reference_type: "COMMUNITY_SANCTION", reference_id: SANCTION },
          ],
          error: null,
        };
      if (c.table === "community_appeal_decisions")
        return {
          data: [{ support_case_id: S2, decision: "accepted", reason: "오해", decided_by: "admin-1", decided_at: "2026-12-02T02:00:00Z", sanction_revoked: false, post_restored: true, comment_restored: false }],
          error: null,
        };
      if (c.table === "sanctions")
        return {
          data: [{ id: SANCTION, user_id: MEMBER, sanction_type: "community_restriction", restriction: "post", start_at: "2026-12-01T00:00:00Z", end_at: "2099-12-08T00:00:00Z", created_at: "2026-12-01T00:00:00Z", revoked_at: null, source_report_id: S3, source_report_kind: "community_report" }],
          error: null,
        };
      if (c.table === "community_reports") return { data: [{ id: S3, target_type: "post", target_id: POST_ID }], error: null };
      if (c.table === "community_posts") return { data: [{ id: POST_ID, status: "hidden" }], error: null };
      return { data: [], error: null };
    };
    const res = await appealsGET(get("/api/admin/community/appeals", { tab: "all", limit: "20", offset: "0" }));
    expect(res.status).toBe(200);
    const j = await json(res);
    expect(fake.rpcCalls).toEqual([{ fn: "admin_community_appeals_page", args: { p_tab: "all", p_limit: 20, p_offset: 0, p_from: null, p_to: null } }]);
    expect(j.counts).toEqual({ pending: 1, accepted: 1, rejected: 0, all: 2 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 응답 행을 깊게 대조하는 시험
    const rows = j.rows as Array<Record<string, any>>;
    expect(rows.map((r) => r.id)).toEqual([CASE, S2]);
    expect(rows[0].target.sanction).toMatchObject({ id: SANCTION, status: "active", href: `/admin/community/restrictions?sanctionId=${SANCTION}` });
    expect(rows[0].target.report).toEqual({ id: S3, href: `/admin/community/reports?reportId=${S3}` });
    expect(rows[0].target.content).toMatchObject({ type: "post", id: POST_ID, status: "hidden" });
    expect(rows[0].decision).toBeNull();
    expect(rows[1].decision).toMatchObject({ decision: "accepted", decided_by_nickname: "운영자", post_restored: true });
  });

  it("기간 줄(PHT from/to) → DB 함수 p_from/p_to (마닐라 자정 경계) · 잘못된 기간 400", async () => {
    rpcHandler = () => ({ data: { ok: true, counts: { pending: 0, accepted: 0, rejected: 0, all: 0 }, total: 0, ids: [] }, error: null });
    await appealsGET(get("/api/admin/community/appeals", { tab: "all", from: "2026-12-01", to: "2026-12-02" }));
    expect(fake.rpcCalls[0].args).toMatchObject({ p_from: "2026-11-30T16:00:00.000Z", p_to: "2026-12-02T16:00:00.000Z" });
    expect((await appealsGET(get("/api/admin/community/appeals", { from: "2026-13-40" }))).status).toBe(400);
  });

  it("caseId 단건 — 지금 쪽에 없어도 그 이의신청 1건 · 이의신청이 아니면 404 · 페이지 함수 안 부름", async () => {
    handler = (c) =>
      c.table === "support_cases"
        ? { data: [{ id: CASE, public_case_no: "C-1", status: "RESOLVED", category: "ACCOUNT", subject: "s", created_at: "2026-10-01T00:00:00Z", last_message_at: null, requester_user_id: MEMBER, reference_type: "COMMUNITY_SANCTION", reference_id: SANCTION }], error: null }
        : { data: [], error: null };
    const res = await appealsGET(get("/api/admin/community/appeals", { caseId: CASE }));
    expect(res.status).toBe(200);
    expect(((await json(res)).row as Record<string, unknown>).id).toBe(CASE);
    expect(fake.rpcCalls).toHaveLength(0);
    handler = (c) =>
      c.table === "support_cases"
        ? { data: [{ id: CASE, public_case_no: "C-1", status: "OPEN", category: "REPORT", subject: "s", created_at: "2026-10-01T00:00:00Z", last_message_at: null, requester_user_id: MEMBER, reference_type: "COMMUNITY_POST", reference_id: POST_ID }], error: null }
        : { data: [], error: null };
    expect((await appealsGET(get("/api/admin/community/appeals", { caseId: CASE }))).status).toBe(404);
    expect((await appealsGET(get("/api/admin/community/appeals", { caseId: "nope" }))).status).toBe(400);
  });

  it("옛 주소 넘김 — status·caseId·기간 유지", () => {
    const href = (q: Record<string, string>) => communityAppealsRedirectHref((k) => q[k] ?? "");
    expect(href({ type: "appeal" })).toBe("/admin/community/appeals");
    expect(href({ type: "appeal", status: "waiting", caseId: CASE })).toBe(`/admin/community/appeals?caseId=${CASE}`);
    expect(href({ type: "appeal", status: "all", from: "2026-12-01", to: "2026-12-02" })).toBe("/admin/community/appeals?tab=all&from=2026-12-01&to=2026-12-02");
    expect(href({ type: "appeal", status: "resolved" })).toBe("/admin/community/appeals?tab=all");
  });

  it("기본 탭 = 판정 대기 · 잘못된 탭 400 · 함수 없음 503 · support 권한 없음 403", async () => {
    rpcHandler = () => ({ data: { ok: true, counts: { pending: 0, accepted: 0, rejected: 0, all: 0 }, total: 0, ids: [] }, error: null });
    await appealsGET(get("/api/admin/community/appeals"));
    expect(fake.rpcCalls[0].args.p_tab).toBe("pending");
    expect((await appealsGET(get("/api/admin/community/appeals", { tab: "nope" }))).status).toBe(400);
    rpcHandler = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    expect((await appealsGET(get("/api/admin/community/appeals"))).status).toBe(503);
    supportGate.ok = false;
    expect((await appealsGET(get("/api/admin/community/appeals"))).status).toBe(403);
  });
});

describe("활동 제한 기간 변경 · 경고 철회 · 일괄 (C9)", () => {
  it("기간 변경: 함수 인자(일수·화면이 본 종료) · 알림 period_changed(새 종료로 중복 구분) · 감사 change_period", async () => {
    rpcHandler = () => ({
      data: { ok: true, id: SANCTION, user_id: MEMBER, restriction: "comment", before_end_at: "2026-12-08T00:00:00Z", end_at: "2026-12-31T00:00:00Z" },
      error: null,
    });
    const res = await periodPOST(
      post(`/x`, { days: 30, expectedEndAt: "2026-12-08T00:00:00.000Z", reason: "재발" }),
      ctx("id", SANCTION)
    );
    expect(res.status).toBe(200);
    expect(fake.rpcCalls).toEqual([
      {
        fn: "admin_change_community_sanction_period",
        args: { p_sanction_id: SANCTION, p_days: 30, p_expected_end_at: "2026-12-08T00:00:00.000Z", p_actor_id: "admin-1", p_reason: "재발" },
      },
    ]);
    expect(notifySanction.mock.calls[0][1]).toMatchObject({ kind: "period_changed", endAt: "2026-12-31T00:00:00Z", dedupeId: "2026-12-31T00:00:00Z", restriction: "comment" });
    expect(audits[0]).toMatchObject({ action: "community_sanction.change_period", before: { end_at: "2026-12-08T00:00:00Z" } });
  });

  it("기간 변경: 운영 종료 시각(마이크로초) 원문 그대로 DB 로 — 밀리초로 자르지 않는다 · DB 비교도 밀리초 절사 양쪽", async () => {
    const micro = "2026-12-08T03:04:05.123456+00:00";
    rpcHandler = () => ({ data: { ok: true, id: SANCTION, user_id: MEMBER, restriction: "post", before_end_at: micro, end_at: "2026-12-31T00:00:00Z" }, error: null });
    const res = await periodPOST(post(`/x`, { days: 30, expectedEndAt: micro, reason: "재발" }), ctx("id", SANCTION));
    expect(res.status).toBe(200);
    expect(fake.rpcCalls[0].args.p_expected_end_at).toBe(micro);
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271202240200_community_appeal_decisions_sanction_period.sql"), "utf8");
    expect(sql).toContain("date_trunc('milliseconds', v_row.end_at) is distinct from date_trunc('milliseconds', p_expected_end_at)");
    expect(sql).not.toMatch(/if v_row\.end_at is distinct from p_expected_end_at/);
    // 날짜가 아닌 값은 400
    expect((await periodPOST(post(`/x`, { days: 30, expectedEndAt: "nope", reason: "재발" }), ctx("id", SANCTION))).status).toBe(400);
  });

  it("기간 변경: 영구(null) · 다른 관리자가 먼저 바꿈 409 · 이미 해제 409 · 지난 종료 400 · 허용 밖 일수 400 · 화면 종료 시각 필수", async () => {
    rpcHandler = () => ({ data: { ok: false, error: "conflict" }, error: null });
    const r1 = await periodPOST(post(`/x`, { days: null, expectedEndAt: null, reason: "사유" }), ctx("id", SANCTION));
    expect(r1.status).toBe(409);
    expect(fake.rpcCalls[0].args).toMatchObject({ p_days: null, p_expected_end_at: null });
    rpcHandler = () => ({ data: { ok: false, error: "not_active" }, error: null });
    expect((await periodPOST(post(`/x`, { days: 7, expectedEndAt: null, reason: "사유" }), ctx("id", SANCTION))).status).toBe(409);
    rpcHandler = () => ({ data: { ok: false, error: "end_in_past" }, error: null });
    expect((await periodPOST(post(`/x`, { days: 1, expectedEndAt: null, reason: "사유" }), ctx("id", SANCTION))).status).toBe(400);
    const before = fake.rpcCalls.length;
    expect((await periodPOST(post(`/x`, { days: 5, expectedEndAt: null, reason: "사유" }), ctx("id", SANCTION))).status).toBe(400);
    expect((await periodPOST(post(`/x`, { days: 7, reason: "사유" }), ctx("id", SANCTION))).status).toBe(400);
    expect(fake.rpcCalls.length).toBe(before);
    expect(notifySanction).not.toHaveBeenCalled();
  });

  it("경고 철회 = 같은 해제 함수 · 알림 warning_withdrawn · 감사 withdraw_warning / 활동 제한은 그대로 revoked", async () => {
    handler = (c) => (c.table === "sanctions" ? { data: { id: SANCTION, user_id: MEMBER, sanction_type: "warning", restriction: null, end_at: null, revoked_at: null }, error: null } : { data: [], error: null });
    rpcHandler = () => ({ data: { ok: true, id: SANCTION, user_id: MEMBER }, error: null });
    const res = await revokePOST(post(`/x`, { reason: "오해" }), ctx("id", SANCTION));
    expect(await json(res)).toMatchObject({ ok: true, kind: "warning" });
    expect(fake.rpcCalls[0].fn).toBe("admin_revoke_community_sanction");
    expect(notifySanction.mock.calls[0][1]).toMatchObject({ kind: "warning_withdrawn" });
    expect(audits[0]).toMatchObject({ action: "community_sanction.withdraw_warning" });

    handler = (c) => (c.table === "sanctions" ? { data: { id: SANCTION, user_id: MEMBER, sanction_type: "community_restriction", restriction: "all", end_at: null, revoked_at: null }, error: null } : { data: [], error: null });
    await revokePOST(post(`/x`, { reason: "해제" }), ctx("id", SANCTION));
    expect(notifySanction.mock.calls[1][1]).toMatchObject({ kind: "revoked", restriction: "all" });
    expect(audits[1]).toMatchObject({ action: "community_sanction.revoke" });
  });

  it("단건 해제: 기간이 끝난 제한은 409 not_active — 해제 함수·해제 알림·감사 없음", async () => {
    handler = (c) =>
      c.table === "sanctions"
        ? { data: { id: SANCTION, user_id: MEMBER, sanction_type: "community_restriction", restriction: "all", end_at: "2020-01-01T00:00:00Z", revoked_at: null }, error: null }
        : { data: [], error: null };
    rpcHandler = () => ({ data: { ok: true, id: SANCTION, user_id: MEMBER }, error: null });
    const res = await revokePOST(post(`/x`, { reason: "해제" }), ctx("id", SANCTION));
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ ok: false, error: "not_active" });
    expect(fake.rpcCalls).toHaveLength(0);
    expect(notifySanction).not.toHaveBeenCalled();
    expect(audits).toHaveLength(0);
  });

  it("일괄 제한 해제: 제한마다 해제 함수 · 경고·없는 id·이미 해제·만료(함수 안 부름)·경쟁(함수 결과)은 실패로 집계", async () => {
    const EXPIRED = "88888888-8888-4888-8888-888888888888";
    const RACE = "99999999-9999-4999-8999-999999999999";
    handler = (c) =>
      c.table === "sanctions"
        ? {
            data: [
              { id: SANCTION, user_id: MEMBER, sanction_type: "community_restriction", restriction: "post", end_at: null, revoked_at: null },
              { id: S2, user_id: MEMBER, sanction_type: "warning", restriction: null, end_at: null, revoked_at: null },
              { id: S3, user_id: MEMBER, sanction_type: "community_restriction", restriction: "all", end_at: null, revoked_at: "2026-12-01T00:00:00Z" },
              { id: EXPIRED, user_id: MEMBER, sanction_type: "community_restriction", restriction: "all", end_at: "2020-01-01T00:00:00Z", revoked_at: null },
              { id: RACE, user_id: MEMBER, sanction_type: "community_restriction", restriction: "all", end_at: "2099-01-01T00:00:00Z", revoked_at: null },
            ],
            error: null,
          }
        : { data: [], error: null };
    rpcHandler = (c) =>
      c.args.p_sanction_id === RACE ? { data: { ok: false, error: "not_active" }, error: null } : { data: { ok: true, id: c.args.p_sanction_id, user_id: MEMBER }, error: null };
    const missing = "77777777-7777-4777-8777-777777777777";
    const res = await bulkRevokePOST(post(`/x`, { ids: [SANCTION, S2, S3, EXPIRED, RACE, missing], reason: "일괄 해제" }));
    const j = await json(res);
    expect(j).toMatchObject({ ok: true, revoked: 1, failed: 5 });
    expect(j.results).toEqual([
      { id: SANCTION, ok: true, userId: MEMBER },
      { id: S2, ok: false, error: "not_restriction" },
      { id: S3, ok: false, error: "not_active" },
      { id: EXPIRED, ok: false, error: "not_active" },
      { id: RACE, ok: false, error: "not_active" },
      { id: missing, ok: false, error: "not_found" },
    ]);
    // 만료·이미 해제는 해제 함수를 부르지 않는다(함수는 end_at 을 안 봐서 만료도 해제해 버림) · 경쟁만 함수 결과
    expect(fake.rpcCalls.map((c) => c.args.p_sanction_id)).toEqual([SANCTION, RACE]);
    expect(notifySanction).toHaveBeenCalledTimes(1);
    expect(audits).toHaveLength(1);
    expect((await bulkRevokePOST(post(`/x`, { ids: Array.from({ length: 51 }, (_, i) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`), reason: "많음" }))).status).toBe(400);
  });

  it("여러 명 일괄 제재: 회원마다 같은 제재 함수 · 적용·중복·실패 집계 · 중복은 알림·감사 없음", async () => {
    const U2 = "88888888-8888-4888-8888-888888888888";
    const U3 = "99999999-9999-4999-8999-999999999999";
    handler = (c) => (c.table === "sanctions" ? { data: { end_at: null }, error: null } : { data: [], error: null });
    rpcHandler = (c) =>
      c.args.p_user_id === MEMBER
        ? { data: { ok: true, id: "s-new", duplicate: false, end_at: "2026-12-09T00:00:00Z" }, error: null }
        : c.args.p_user_id === U2
          ? { data: { ok: true, id: "s-old", duplicate: true }, error: null }
          : { data: { ok: false, error: "user_not_found" }, error: null };
    const res = await restrictionsPOST(
      post(`/x`, { userIds: [MEMBER, U2, U3, MEMBER], kind: "community_restriction", restriction: "post", days: 7, reason: "스팸 일괄" })
    );
    const j = await json(res);
    expect(j).toMatchObject({ ok: true, bulk: true, applied: 1, duplicates: 1, failed: 1 });
    expect(fake.rpcCalls.map((c) => c.args.p_user_id)).toEqual([MEMBER, U2, U3]);
    expect(notifySanction).toHaveBeenCalledTimes(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "community_sanction.apply_community_restriction", after: { bulk: true } });
    expect((await restrictionsPOST(post(`/x`, { userIds: ["bad"], kind: "warning", reason: "사유" }))).status).toBe(400);
  });
});

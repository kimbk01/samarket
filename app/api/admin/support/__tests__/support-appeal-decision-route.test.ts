/**
 * 어드민 감사 마무리 R2 (G7) — 고객센터 이의제기 「받아들임 / 거절」 판정 API 계약 (가짜 DB).
 * 설계 docs/audit/admin-full-audit-2026-12-03.md §15-1 · 마이그레이션 20271204120000.
 * 권한별 403 · 사유 없음 400 · 이중 판정 409 · 함수(표) 없음 503(아무것도 안 씀) · 받아들임/거절 응답 · 해제 경로별 알림.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Res = { data: unknown; error: { code?: string; message?: string } | null };

const state = vi.hoisted(() => ({
  perms: ["support"] as string[],
  supportOk: true,
  isSuperAdmin: false,
  caseRow: null as Record<string, unknown> | null,
  decisionRes: { data: null, error: null } as Res,
  profile: null as Record<string, unknown> | null,
  /** DB 함수를 부른 뒤 다시 읽는 profile (undefined = 같은 값) */
  profileAfterRpc: undefined as Record<string, unknown> | null | undefined,
  event: null as Record<string, unknown> | null,
  rpcRes: { data: null, error: null } as Res,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  authCalls: [] as Array<{ id: string; attrs: Record<string, unknown> }>,
  authError: null as { message: string } | null,
  writes: [] as string[],
}));

function fakeSb() {
  return {
    from(table: string) {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async (): Promise<Res> => {
          if (table === "support_cases") return { data: state.caseRow, error: null };
          if (table === "support_appeal_decisions") return state.decisionRes;
          if (table === "profiles") {
            const after = state.rpcCalls.length > 0 && state.profileAfterRpc !== undefined;
            return { data: after ? state.profileAfterRpc : state.profile, error: null };
          }
          if (table === "user_moderation_events") return { data: state.event, error: null };
          return { data: null, error: null };
        },
        insert: () => {
          state.writes.push(`insert:${table}`);
          return q;
        },
        update: () => {
          state.writes.push(`update:${table}`);
          return q;
        },
      };
      return q;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return state.rpcRes;
    },
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: Record<string, unknown>) => {
          state.authCalls.push({ id, attrs });
          return { error: state.authError };
        },
      },
    },
  };
}
const sb = fakeSb();

vi.mock("@/lib/admin/require-admin-permission", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireAdminPermission: async (key: string) =>
      state.supportOk
        ? { ok: true, actor: { userId: "admin-1", permissions: state.perms, isSuperAdmin: state.isSuperAdmin }, sb }
        : { ok: false, response: NextResponse.json({ ok: false, error: "forbidden_permission", permission: key }, { status: 403 }) },
  };
});
const invalidateSessions = vi.fn(async () => undefined);
vi.mock("@/lib/admin/admin-user-server", () => ({
  permissionKeyAllowed: (perms: string[], key: string) => perms.includes(key),
  invalidateAllUserSessions: (...a: unknown[]) => invalidateSessions(...(a as [])),
}));
const targetGuard = vi.hoisted(() => ({ ok: true as boolean }));
vi.mock("@/lib/admin-users/member-moderation-target", () => ({
  assertMemberModerationTargetAllowed: async () =>
    targetGuard.ok ? { ok: true } : { ok: false, error: "forbidden_super_admin_target", status: 403 },
}));
const audits: Array<Record<string, unknown>> = [];
vi.mock("@/lib/audit/append-audit-log", () => ({
  appendAuditLog: async (_sb: unknown, row: Record<string, unknown>) => {
    audits.push(row);
  },
}));
const notifyTrade = vi.fn(async (_sb: unknown, _a: Record<string, unknown>) => undefined);
vi.mock("@/lib/notifications/notify-trade-moderation", () => ({
  notifyTradeSanction: (s: unknown, a: Record<string, unknown>) => notifyTrade(s, a),
}));
const notifyCommunity = vi.fn(async (_sb: unknown, _a: Record<string, unknown>) => undefined);
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunitySanction: (s: unknown, a: Record<string, unknown>) => notifyCommunity(s, a),
}));
const notifyMoim = vi.fn(async (_sb: unknown, _to: string[], _i: Record<string, unknown>) => ({ failed: 0 }));
vi.mock("@/lib/moim/server/moim-notify.server", () => ({
  moimNotifyLink: (_s: unknown, _m: boolean, intended: string) => intended,
  moimPaths: { home: (id: string) => `/moim/${id}` },
  notifyMoimAfterResponse: (work: () => Promise<unknown>) => void work(),
  notifyMoimMany: (s: unknown, to: string[], i: Record<string, unknown>) => notifyMoim(s, to, i),
}));
const notifyResolved = vi.fn(async (_sb: unknown, _c: unknown, _a: string) => undefined);
vi.mock("@/lib/support/support-case-service", () => ({
  notifySupportCaseResolvedToRequester: (s: unknown, c: unknown, a: string) => notifyResolved(s, c, a),
}));

import { POST } from "@/app/api/admin/support/cases/[caseId]/appeal-decision/route";

const CASE_ID = "11111111-1111-4111-8111-111111111111";
const REF_ID = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";

function post(body: unknown, caseId = CASE_ID) {
  const req = new NextRequest(`http://localhost/api/admin/support/cases/${caseId}/appeal-decision`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ caseId }) });
}

function setCase(referenceType: string | null) {
  state.caseRow = { id: CASE_ID, requester_user_id: MEMBER, reference_type: referenceType, reference_id: REF_ID, status: "OPEN" };
}

function rpcOk(over: Record<string, unknown>) {
  state.rpcRes = {
    data: {
      ok: true,
      id: "dec-1",
      decision: "accept",
      requester_user_id: MEMBER,
      reference_type: "TRADE_SANCTION",
      reference_id: REF_ID,
      released: true,
      detail: {},
      case_closed: true,
      case: { id: CASE_ID, requester_user_id: MEMBER, status: "RESOLVED" },
      ...over,
    },
    error: null,
  };
}

beforeEach(() => {
  state.perms = ["support"];
  state.supportOk = true;
  state.isSuperAdmin = false;
  setCase("TRADE_SANCTION");
  state.decisionRes = { data: null, error: null };
  state.profile = null;
  state.profileAfterRpc = undefined;
  state.event = null;
  state.rpcRes = { data: null, error: null };
  state.rpcCalls = [];
  state.authCalls = [];
  state.authError = null;
  state.writes = [];
  targetGuard.ok = true;
  audits.length = 0;
  notifyTrade.mockClear();
  notifyCommunity.mockClear();
  notifyMoim.mockClear();
  notifyResolved.mockClear();
  invalidateSessions.mockClear();
});

describe("권한 403", () => {
  it("고객센터(support) 권한이 없으면 403 · 아무것도 읽거나 쓰지 않는다", async () => {
    state.supportOk = false;
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(403);
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("계정 조치 이의 = users 권한 필요 → 없으면 403 forbidden_permission(users)", async () => {
    setCase("ACCOUNT_MODERATION");
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "forbidden_permission", permission: "users" });
    expect(state.rpcCalls).toHaveLength(0);
    expect(state.authCalls).toHaveLength(0);
  });

  it("모임 제재 이의 = moim 권한 필요 → 없으면 403 forbidden_permission(moim)", async () => {
    setCase("MOIM_SANCTION");
    const res = await post({ decision: "reject", reason: "근거 확인" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "forbidden_permission", permission: "moim" });
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("거래 제한 이의 = 거래 가드 O-2(활성 관리자) — support 만 있어도 판정한다", async () => {
    rpcOk({ decision: "reject", released: false });
    const res = await post({ decision: "reject", reason: "근거 확인" });
    expect(res.status).toBe(200);
  });

  it("계정 조치에 users 권한이 있으면 통과 · 최고관리자 대상이면 403(기존 복구 규칙)", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    targetGuard.ok = false;
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(403);
    expect(state.rpcCalls).toHaveLength(0);
  });
});

describe("입력 400", () => {
  it("사유 없음 → 400 reason_required (DB 함수 호출 없음)", async () => {
    for (const reason of [undefined, "", " ", "a"]) {
      const res = await post({ decision: "accept", reason });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "reason_required" });
    }
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("판정 값이 accept/reject 가 아니면 400 · 이의제기 참조가 아니면 400 not_appeal", async () => {
    expect((await post({ decision: "accepted", reason: "근거 확인" })).status).toBe(400);
    setCase("STORE_ORDER");
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "not_appeal" });
    expect(state.rpcCalls).toHaveLength(0);
  });
});

describe("이중 판정 409", () => {
  it("이미 판정 기록이 있으면 409 conflict (쓰기 전 확인)", async () => {
    state.decisionRes = { data: { decision: "reject", decided_at: "2026-12-04T00:00:00Z" }, error: null };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", decision: "reject" });
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("동시에 판정해 DB 함수가 conflict 를 돌려주면 409", async () => {
    state.rpcRes = { data: { ok: false, error: "conflict", decision: "accept", decided_at: "x" }, error: null };
    const res = await post({ decision: "reject", reason: "근거 확인" });
    expect(res.status).toBe(409);
    expect(notifyResolved).not.toHaveBeenCalled();
  });
});

describe("함수 없음 503", () => {
  it("판정 기록 표가 없는 예전 DB → 503 appeal_decision_unavailable · DB 함수·Auth·알림 모두 안 부름", async () => {
    state.decisionRes = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.support_appeal_decisions'" } };
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "appeal_decision_unavailable" });
    expect(state.rpcCalls).toHaveLength(0);
    expect(state.authCalls).toHaveLength(0);
    expect(state.writes).toHaveLength(0);
    expect(notifyResolved).not.toHaveBeenCalled();
  });

  it("함수만 없으면(PGRST202) 503 · 먼저 푼 Auth 차단은 다시 건다", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
    state.rpcRes = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(503);
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none", "876000h"]);
  });
});

describe("받아들임 / 거절", () => {
  it("거래 제한 받아들임 → DB 함수 1회(사유·관리자) · 해제 알림(revoked) · 문의 종료 알림 · 응답", async () => {
    rpcOk({ detail: { user_id: MEMBER, sanction_id: REF_ID } });
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      id: "dec-1",
      decision: "accept",
      referenceType: "TRADE_SANCTION",
      released: true,
      caseClosed: true,
    });
    expect(state.rpcCalls).toHaveLength(1);
    expect(state.rpcCalls[0]).toMatchObject({
      fn: "admin_decide_support_appeal",
      args: { p_case_id: CASE_ID, p_decision: "accept", p_reason: "근거 확인", p_admin_id: "admin-1" },
    });
    expect(notifyTrade).toHaveBeenCalledWith(sb, expect.objectContaining({ userId: MEMBER, sanctionId: REF_ID, kind: "revoked" }));
    expect(notifyResolved).toHaveBeenCalledTimes(1);
  });

  it("거절 → 해제 알림 없음 · 문의 종료 알림만 · released false", async () => {
    rpcOk({ decision: "reject", released: false });
    const res = await post({ decision: "reject", reason: "근거 부족" });
    expect(await res.json()).toMatchObject({ ok: true, decision: "reject", released: false, caseClosed: true });
    expect(notifyTrade).not.toHaveBeenCalled();
    expect(notifyCommunity).not.toHaveBeenCalled();
    expect(notifyMoim).not.toHaveBeenCalled();
    expect(notifyResolved).toHaveBeenCalledTimes(1);
  });

  it("이미 끝난 제재 받아들임(released false) → 해제 알림 없음", async () => {
    rpcOk({ released: false, detail: { user_id: MEMBER } });
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(await res.json()).toMatchObject({ released: false });
    expect(notifyTrade).not.toHaveBeenCalled();
  });

  it("계정 차단 받아들임 → Auth 해제 먼저 → DB 함수 → 세션 정리 (다시 차단 없음)", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
    rpcOk({ reference_type: "ACCOUNT_MODERATION", detail: { user_id: MEMBER, auth_unban_required: true } });
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(200);
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none"]);
    expect(invalidateSessions).toHaveBeenCalledWith(sb, MEMBER, "moderation_restore");
  });

  it("계정 차단 받아들임인데 DB 가 해제하지 않음(released false) → Auth 차단을 되돌린다", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
    rpcOk({ reference_type: "ACCOUNT_MODERATION", released: false, detail: { user_id: MEMBER } });
    await post({ decision: "accept", reason: "근거 확인" });
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none", "876000h"]);
    expect(invalidateSessions).not.toHaveBeenCalled();
  });

  it("계정 정지(suspended) 받아들임 → Auth 호출 없음 · 세션 정리", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "suspended", deleted_at: null };
    state.event = { action: "suspend", user_id: MEMBER };
    rpcOk({ reference_type: "ACCOUNT_MODERATION", detail: { user_id: MEMBER, auth_unban_required: false } });
    await post({ decision: "accept", reason: "근거 확인" });
    expect(state.authCalls).toHaveLength(0);
    expect(invalidateSessions).toHaveBeenCalledTimes(1);
  });

  it("모임 단위 제재 받아들임 → 기존 해제 라우트와 같은 moim_sanction_released 알림", async () => {
    setCase("MOIM_SANCTION");
    state.perms = ["support", "moim"];
    rpcOk({
      reference_type: "MOIM_SANCTION",
      detail: {
        moim_revoke: { moim_id: "m-1", platform_state: "normal", level: "block", name: "등산", notify_user_ids: ["u1", "u2"], moim_status: "active" },
      },
    });
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(200);
    expect(notifyMoim).toHaveBeenCalledWith(
      sb,
      ["u1", "u2"],
      expect.objectContaining({ kind: "moim_sanction_released", variant: "block", moimId: "m-1" })
    );
  });

  it("회원·모임장 이용 제한 받아들임 → 커뮤니티 제한 해제 알림(revoked)", async () => {
    setCase("MOIM_SANCTION");
    state.perms = ["support", "moim"];
    rpcOk({
      reference_type: "MOIM_SANCTION",
      detail: { user_id: MEMBER, community_sanction_id: "cs-1", restriction: "all", target_kind: "member" },
    });
    await post({ decision: "accept", reason: "근거 확인" });
    expect(notifyCommunity).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({ userId: MEMBER, sanctionId: "cs-1", kind: "revoked", restriction: "all" })
    );
    expect(notifyMoim).not.toHaveBeenCalled();
  });

  it("알림이 실패해도 판정은 성공 · sideEffectWarning", async () => {
    rpcOk({ detail: { user_id: MEMBER, sanction_id: REF_ID } });
    notifyTrade.mockRejectedValueOnce(new Error("push down"));
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, sideEffectWarning: true });
  });
});

describe("다시 막기 — 동시 판정·응답 유실 (재감사)", () => {
  function blockedAccountCase() {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
  }

  it("A·B 동시 받아들임 — B 는 conflict, A 가 이미 복구(verified_user) → B 가 로그인 차단을 다시 걸지 않는다", async () => {
    blockedAccountCase();
    state.profileAfterRpc = { status: "verified_user", deleted_at: null };
    state.rpcRes = { data: { ok: false, error: "conflict", decision: "accept", decided_at: "x" }, error: null };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", decision: "accept" });
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none"]);
    expect(audits.filter((a) => a.action === "moderation_restore_failed")).toHaveLength(0);
  });

  it("A 거절·B 받아들임 동시 — B 는 conflict, 계정은 아직 차단(blocked) → 먼저 푼 로그인 차단을 다시 건다", async () => {
    blockedAccountCase();
    state.rpcRes = { data: { ok: false, error: "conflict", decision: "reject", decided_at: "x" }, error: null };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(409);
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none", "876000h"]);
  });

  it("DB 함수는 저장됐는데 응답만 잃음(오류) — 다시 읽은 계정이 verified_user 면 다시 막지 않는다", async () => {
    blockedAccountCase();
    state.profileAfterRpc = { status: "verified_user", deleted_at: null };
    state.rpcRes = { data: null, error: { message: "TypeError: fetch failed" } };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "decide_failed" });
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none"]);
  });

  it("DB 함수 실패(decide_failed)이고 계정이 아직 blocked → 다시 막는다", async () => {
    blockedAccountCase();
    state.rpcRes = { data: null, error: { message: "TypeError: fetch failed" } };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(500);
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none", "876000h"]);
  });
});

describe("해제 안 됨 — not_released_reason (재감사)", () => {
  it("이미 풀렸거나 끝난 제재(already_lifted) → 받아들임 기록 · 문의 종료 · 응답에 이유", async () => {
    rpcOk({ released: false, not_released_reason: "already_lifted", detail: { user_id: MEMBER } });
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, released: false, caseClosed: true, notReleasedReason: "already_lifted" });
    expect(notifyTrade).not.toHaveBeenCalled();
    expect(notifyResolved).toHaveBeenCalledTimes(1);
  });

  for (const reason of ["not_requester_target", "superseded_by_later_action", "level_not_releasable", "unlinked"]) {
    it(`제재가 아직 걸려 있음(${reason}) → 409 not_releasable · 이유 · 알림 없음`, async () => {
      state.rpcRes = { data: { ok: false, error: "not_releasable", not_released_reason: reason }, error: null };
      const res = await post({ decision: "accept", reason: "근거 확인" });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ ok: false, error: "not_releasable", notReleasedReason: reason });
      expect(notifyResolved).not.toHaveBeenCalled();
      expect(notifyTrade).not.toHaveBeenCalled();
    });
  }

  it("계정 차단인데 그 뒤 다른 조치(superseded) → 409 · 먼저 푼 로그인 차단을 다시 건다", async () => {
    setCase("ACCOUNT_MODERATION");
    state.perms = ["support", "users"];
    state.profile = { status: "blocked", deleted_at: null };
    state.event = { action: "ban", user_id: MEMBER };
    state.rpcRes = { data: { ok: false, error: "not_releasable", not_released_reason: "superseded_by_later_action" }, error: null };
    const res = await post({ decision: "accept", reason: "근거 확인" });
    expect(res.status).toBe(409);
    expect(state.authCalls.map((c) => c.attrs.ban_duration)).toEqual(["none", "876000h"]);
  });
});

describe("마이그레이션 계약 — 해제 안 됨 이유 (재감사)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271204120000_support_appeal_decisions.sql"), "utf8");
  const body = sql.slice(sql.indexOf("create or replace function public.admin_decide_support_appeal"));
  it("이유 5가지를 결과에 담는다", () => {
    for (const r of ["already_lifted", "not_requester_target", "superseded_by_later_action", "level_not_releasable", "unlinked"]) {
      expect(body).toContain(`'${r}'`);
    }
    expect(body).toMatch(/'not_released_reason', v_not_released/);
  });
  it("already_lifted 가 아니면 판정을 기록하지 않고 not_releasable 을 돌려준다(기록 insert 보다 앞)", () => {
    const stop = body.indexOf("'error', 'not_releasable'");
    const ins = body.indexOf("insert into public.support_appeal_decisions");
    expect(stop).toBeGreaterThan(0);
    expect(stop).toBeLessThan(ins);
    expect(body).toMatch(/v_not_released is distinct from 'already_lifted'/);
  });
});

describe("마이그레이션 계약 (20271204120000)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271204120000_support_appeal_decisions.sql"), "utf8");
  it("판정 기록 표 — case_id unique · RLS · service_role 만", () => {
    expect(sql).toMatch(/create table if not exists public\.support_appeal_decisions/);
    expect(sql).toMatch(/case_id uuid not null unique/);
    expect(sql).toMatch(/decision text not null check \(decision in \('accept', 'reject'\)\)/);
    expect(sql).toMatch(/alter table public\.support_appeal_decisions enable row level security/);
    expect(sql).toMatch(/revoke all on table public\.support_appeal_decisions from public, anon, authenticated/);
  });
  it("판정 함수 — security definer · service_role 전용 · 이중 판정 conflict · 기존 해제 함수 호출 · 문의 종료", () => {
    expect(sql).toMatch(/security definer/);
    expect(sql).toMatch(/auth\.role\(\)\) is distinct from 'service_role'/);
    expect(sql).toMatch(/'error', 'conflict'/);
    expect(sql).toMatch(/public\.admin_revoke_trade_sanction\(/);
    expect(sql).toMatch(/public\.moim_admin_sanction_revoke\(/);
    expect(sql).toMatch(/public\.admin_revoke_community_sanction\(/);
    expect(sql).toMatch(/public\.moim__admin_log\(/);
    expect(sql).toMatch(/support_transition_case\(p_case_id, 'admin_resolve'/);
    expect(sql).toMatch(/grant execute on function public\.admin_decide_support_appeal\(uuid, text, text, uuid, text, text\) to service_role/);
  });
  it("머리말에 되돌리기 SQL · 적용 전 확인 SELECT", () => {
    expect(sql).toMatch(/drop function if exists public\.admin_decide_support_appeal/);
    expect(sql).toMatch(/drop table if exists public\.support_appeal_decisions/);
    expect(sql).toMatch(/begin read only;/);
  });
});

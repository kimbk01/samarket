/**
 * 정보 공유 어드민 4단계 — 회원 상세·목록 (설계 §4-1 A6 · §4-3 C11 · §5-4 「회원 목록」「회원 상세」 · 시안 §4-6).
 * 실패 재현:
 * - 계정 조치 = 공통 회원 API 그대로: `users` 권한 없으면 403 · 상태가 안 맞으면 409 · 성공 시 같은 처리. 화면 요청 주소·본문 = 공통과 같다.
 * - 회원 목록 일괄 경고·활동 제한 = 제한 목록과 같은 API(`restrictions` userIds) · 회원마다 같은 DB 함수 · 상한 50 하나 · 중복 종료 시각 · 오류 원문 숨김.
 * - 새 탭 API(모임) = `moim` 권한 403 · 행 정리 · 상세 API 계정 상태(공통 판정).
 */
import "@/lib/i18n/admin-catalog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  createFakeCommunitySupabase,
  type FakeCall,
  type FakeResult,
  type FakeRpcCall,
} from "@/lib/admin/community-admin/__tests__/fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
let rpcHandler: (call: FakeRpcCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase(
  (c) => handler(c),
  (c) => rpcHandler(c)
);
let communityGateOk = true;
const allowedKeys = new Set<string>();
const forbidden = (permission: string) => ({
  ok: false,
  response: NextResponse.json({ ok: false, error: "forbidden_permission", permission }, { status: 403 }),
});

const audit = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }));
const notifySanction = vi.fn(async (..._a: unknown[]) => undefined);
const appendAudit = vi.fn(async (..._a: unknown[]) => undefined);

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () =>
    communityGateOk ? { ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb } : forbidden("reports"),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async (key: string) =>
    allowedKeys.has(key)
      ? { ok: true, actor: { userId: "admin-1", isSuperAdmin: false, permissions: [key] }, sb: fake.sb }
      : forbidden(key),
  // 정보 공유 5단계 D7: 범위 권한 가드가 원래 키 거부 뒤 `community` 키를 확인할 때 읽는 actor (이 시험 관리자는 `community` 키 없음)
  requireAdminApiActor: async () => ({
    ok: true,
    actor: { userId: "admin-1", isSuperAdmin: false, permissions: [...allowedKeys] },
    sb: fake.sb,
  }),
}));
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunitySanction: (...a: unknown[]) => notifySanction(...a),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAudit(...a) }));
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async (_sb: unknown, ids: string[]) => new Map(ids.map((id) => [id, { nickname: "운영자", username: "op" }])),
  formatAdminMemberLabel: (i: { nickname?: string } | null) => i?.nickname ?? "",
}));
vi.mock("@/lib/admin-users/member-moderation-target", () => ({
  assertMemberModerationTargetAllowed: async () => ({ ok: true }),
}));
vi.mock("@/lib/admin/admin-user-server", () => ({
  insertModerationEvent: async () => ({ id: "log-1" }),
  invalidateAllUserSessions: async () => ({ ok: true }),
}));
vi.mock("@/lib/admin-business/suspend-owner-store-sales-on-member-sanction", () => ({
  listOwnerStoresSalesSuspendedBySanction: async () => [],
  suspendOwnerStoreSalesOnMemberSanction: async () => [],
}));
vi.mock("@/lib/support/support-assignee-permission-sync", () => ({
  releaseSupportAssignmentsIfNoSupportPermission: async () => undefined,
}));
vi.mock("@/lib/ads/sanctions/pause-advertiser-ads", () => ({
  safePauseAdvertiserRunningAds: async () => ({ paused: 0 }),
}));

import { POST as bulkSanction } from "@/app/api/admin/community/restrictions/route";
import { communityBulkSanctionCounts, postCommunityBulkSanction } from "@/components/admin/community/members/AdminCommunityMembersPage";
import { GET as moimsGet } from "@/app/api/admin/community/members/[userId]/moims/route";
import { GET as detailGet } from "@/app/api/admin/community/members/[userId]/route";
import { GET as memosGet, POST as memosPost } from "@/app/api/admin/community/members/[userId]/memos/route";
import { POST as moderationPost } from "@/app/api/admin/users/[id]/moderation/route";
import {
  communityMemberNoteComposeHref,
  communityAccountActionKind,
  communityAccountActionRequest,
  postCommunityAccountAction,
} from "@/components/admin/community/members/community-member-account-actions";
import { adminActionAllowsRetype, adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const req = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(url, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
  });
const params = <K extends string>(k: K, v: string) => ({ params: Promise.resolve({ [k]: v } as Record<K, string>) });

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  fake.rpcCalls.length = 0;
  communityGateOk = true;
  allowedKeys.clear();
  handler = () => ({ data: null, error: null });
  rpcHandler = () => ({ data: null, error: null });
});

describe("회원 목록 일괄 경고·활동 제한 = 제한 목록과 같은 API (POST /api/admin/community/restrictions userIds)", () => {
  const url = "https://x.test/api/admin/community/restrictions";

  it("moderation 권한이 없으면 403 — DB 함수를 부르지 않는다", async () => {
    communityGateOk = false;
    const res = await bulkSanction(req(url, "POST", { userIds: [id(1)], kind: "warning", reason: "스팸 반복" }));
    expect(res.status).toBe(403);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("상한 하나(50명) 초과·잘못된 id·사유 없음은 400", async () => {
    const many = Array.from({ length: 51 }, (_, i) => id(i + 1));
    const r = await bulkSanction(req(url, "POST", { userIds: many, kind: "warning", reason: "사유 입력" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "too_many_items", params: { max: 50 } });
    expect((await bulkSanction(req(url, "POST", { userIds: ["verify-x"], kind: "warning", reason: "사유 입력" }))).status).toBe(400);
    expect((await bulkSanction(req(url, "POST", { userIds: [id(1)], kind: "warning", reason: "" }))).status).toBe(400);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("회원마다 같은 DB 함수 1번 · 중복은 종료 시각 다시 읽기 · 오류 원문 숨김 · 새 제재만 알림·감사", async () => {
    rpcHandler = (c) => {
      const uid = c.args.p_user_id as string;
      if (uid === id(2)) return { data: { ok: false, error: "conflict" }, error: null };
      if (uid === id(3)) return { data: { ok: true, id: "s-3", duplicate: true }, error: null };
      if (uid === id(4)) return { data: null, error: { message: "relation sanctions secret detail", code: "XX000" } };
      return { data: { ok: true, id: `s-${uid.slice(-1)}`, end_at: null }, error: null };
    };
    handler = (c) => (c.table === "sanctions" ? { data: { end_at: "2026-12-31T00:00:00Z" }, error: null } : { data: null, error: null });
    const res = await bulkSanction(
      req(url, "POST", {
        userIds: [id(1), id(2), id(3), id(4), id(1)],
        kind: "community_restriction",
        restriction: "all",
        days: 7,
        reason: "광고 도배",
      })
    );
    expect(res.status).toBe(200);
    const j = (await res.json()) as Record<string, unknown> & { results: { userId: string; ok: boolean; error?: string }[] };
    expect(j).toMatchObject({ ok: true, bulk: true, applied: 1, duplicates: 1, failed: 2 });
    expect(communityBulkSanctionCounts(j as never)).toEqual({ ok: 2, fail: 2 });
    expect(j.results.find((r) => r.userId === id(2))).toMatchObject({ ok: false, error: "conflict" });
    expect(j.results.find((r) => r.userId === id(4))).toEqual({ userId: id(4), ok: false, error: "apply_failed" });
    expect(JSON.stringify(j)).not.toContain("secret detail");
    // 중복 id 는 한 번만
    expect(fake.rpcCalls.map((c) => c.args.p_user_id)).toEqual([id(1), id(2), id(3), id(4)]);
    expect(fake.rpcCalls[0].args).toMatchObject({ p_kind: "community_restriction", p_restriction: "all", p_days: 7, p_actor_id: "admin-1" });
    // 중복(id3)은 기존 제재 종료 시각을 다시 읽는다
    expect(fake.calls.some((c) => c.table === "sanctions" && c.filters.some((f) => f[1] === "id" && f[2] === "s-3"))).toBe(true);
    // 새 제재(id1)만 알림·감사
    expect(notifySanction).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("회원 목록 화면 요청 = 제한 목록과 같은 주소 · 51명 이상이면 요청하지 않음", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, init?: RequestInit) => {
        calls.push({ url: u, body: JSON.parse(String(init?.body ?? "null")) });
        return new Response(JSON.stringify({ ok: true, bulk: true, applied: 1, duplicates: 0, failed: 0, results: [] }), { status: 200 });
      })
    );
    try {
      const r = await postCommunityBulkSanction({ userIds: [id(1)], kind: "warning", reason: "사유 입력" });
      expect(r.result.ok).toBe(true);
      expect(calls[0]).toEqual({ url: "/api/admin/community/restrictions", body: { userIds: [id(1)], kind: "warning", reason: "사유 입력" } });
      const over = await postCommunityBulkSanction({ userIds: Array.from({ length: 51 }, (_, i) => id(i + 1)), kind: "warning", reason: "사유" });
      expect(over.result).toMatchObject({ ok: false, code: "too_many_items" });
      expect(calls).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("회원 상세 API ?fields=account — 계정 상태만", () => {
  it("프로필(상태)·관리자 역할 2건만 읽고 account 만 돌려준다 · 없는 회원 404", async () => {
    handler = (c) =>
      c.table === "profiles"
        ? { data: { id: id(5), status: "suspended", deleted_at: null }, error: null }
        : c.table === "admin_memberships"
          ? { data: null, error: null }
          : { data: [], error: null };
    const res = await detailGet(req(`https://x.test/api/admin/community/members/${id(5)}?fields=account`), params("userId", id(5)));
    expect(res.status).toBe(200);
    const j = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(j).sort()).toEqual(["account", "ok", "userId"]);
    expect((j.account as Record<string, unknown>).key).toBe("suspended");
    expect([...new Set(fake.calls.map((c) => c.table))].sort()).toEqual(["admin_memberships", "profiles"]);
    expect(fake.calls.find((c) => c.table === "profiles")?.selectCols).toBe("id, status, deleted_at");
    handler = () => ({ data: null, error: null });
    expect((await detailGet(req(`https://x.test/api/admin/community/members/${id(6)}?fields=account`), params("userId", id(6)))).status).toBe(404);
  });
});

describe("메모 시트 「쪽지 쓰기」 = 정보 공유 고객지원 범위판", () => {
  it("공통 /admin/support 로 나가지 않고 /admin/community/support 에서 그 회원(검색어 = 회원 id) 문의 전체", () => {
    const href = communityMemberNoteComposeHref(id(7));
    expect(href.startsWith("/admin/community/support?")).toBe(true);
    const sp = new URL(href, "https://x.test").searchParams;
    expect(sp.get("q")).toBe(id(7));
    expect(sp.get("status")).toBe("all");
  });
});

describe("계정 조치 = 공통 회원 API (/api/admin/users/[id]/moderation)", () => {
  const url = (uid: string) => `https://x.test/api/admin/users/${uid}/moderation`;

  it("users 권한이 없으면 403 (정보 공유 권한만으로는 못 한다)", async () => {
    allowedKeys.add("reports");
    allowedKeys.add("boards");
    const res = await moderationPost(req(url(id(9)), "POST", { action: "suspend", reason: "운영 정책 위반" }), params("id", id(9)));
    expect(res.status).toBe(403);
  });

  it("이미 정상인 회원에게 해제 = 409 (상태가 바뀜 → 화면은 다시 불러옴)", async () => {
    allowedKeys.add("users");
    handler = (c) => (c.table === "profiles" ? { data: { id: id(9), status: "active", deleted_at: null, nickname: "n" }, error: null } : { data: null, error: null });
    const res = await moderationPost(req(url(id(9)), "POST", { action: "restore", reason: "해제 요청" }), params("id", id(9)));
    expect(res.status).toBe(409);
  });

  it("정상 회원 정지 = 성공 (profiles.status = suspended)", async () => {
    allowedKeys.add("users");
    handler = (c) =>
      c.table === "profiles" && c.op === "select"
        ? { data: { id: id(9), status: "active", deleted_at: null, nickname: "n" }, error: null }
        : { data: null, error: null };
    const res = await moderationPost(req(url(id(9)), "POST", { action: "suspend", reason: "운영 정책 위반" }), params("id", id(9)));
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.table === "profiles" && c.op === "update");
    expect(upd?.values).toMatchObject({ status: "suspended" });
  });

  it("화면 요청 = 공통 화면과 같은 주소·본문 · 같은 확인 등급", () => {
    expect(communityAccountActionRequest(id(9), "suspend", "r1")).toEqual({
      url: `/api/admin/users/${id(9)}/moderation`,
      body: { action: "suspend", reason: "r1", scope: "community" },
    });
    expect(communityAccountActionRequest(id(9), "block", "r1").body).toEqual({ action: "ban", reason: "r1", scope: "community" });
    expect(communityAccountActionRequest(id(9), "unsuspend", "r1").body).toEqual({ action: "restore", reason: "r1", scope: "community" });
    expect(communityAccountActionRequest(id(9), "unblock", "r1").body).toEqual({ action: "restore", reason: "r1", scope: "community" });
    expect(communityAccountActionRequest(id(9), "withdraw", "r1")).toEqual({
      url: `/api/admin/users/${id(9)}/delete`,
      body: { mode: "withdraw", reason: "r1", scope: "community" },
    });
    // 정보 공유 화면 정지·차단 = L3(사유 + 회원 이름 재입력, 설계 §5-4) · 공통 화면 정지(sanction)는 L2 그대로
    expect(adminActionLevel(communityAccountActionKind("suspend"))).toBe("L3");
    expect(adminActionLevel(communityAccountActionKind("block"))).toBe("L3");
    expect(adminActionAllowsRetype(communityAccountActionKind("suspend"))).toBe(true);
    expect(adminActionLevel("sanction")).toBe("L2");
    expect(adminActionLevel(communityAccountActionKind("unblock"))).toBe("L2");
    expect(adminActionLevel(communityAccountActionKind("withdraw"))).toBe("L3");
    expect(adminActionAllowsRetype(communityAccountActionKind("withdraw"))).toBe(true);
  });

  describe("화면 요청 결과 — 403·409 는 실패 상태를 그대로 넘긴다", () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = realFetch;
    });
    for (const [status, body, expected] of [
      [403, { ok: false, error: "forbidden_permission" }, { ok: false, status: 403, code: "forbidden_permission" }],
      [409, { ok: false, error: "restore_not_applicable" }, { ok: false, status: 409, code: "restore_not_applicable" }],
      [200, { ok: true }, { ok: true }],
    ] as const) {
      it(`HTTP ${status}`, async () => {
        globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
        const r = await postCommunityAccountAction(id(9), "suspend", "사유 입력");
        expect(r.result).toEqual(expected);
      });
    }
  });
});

describe("새 탭 API — 모임 (/api/admin/community/members/[userId]/moims)", () => {
  const url = (uid: string) => `https://x.test/api/admin/community/members/${uid}/moims`;

  it("moim 권한이 없으면 403", async () => {
    allowedKeys.add("boards");
    const res = await moimsGet(req(url(id(5))), params("userId", id(5)));
    expect(res.status).toBe(403);
  });

  it("가입 행 + 모임 이름·상태를 합친다", async () => {
    allowedKeys.add("moim");
    handler = (c) => {
      if (c.table === "moim_members")
        return {
          data: [{ id: "m-1", moim_id: "g-1", role: "host", status: "active", joined_at: "2026-12-01T00:00:00Z", left_at: null, created_at: "2026-12-01T00:00:00Z" }],
          error: null,
        };
      if (c.table === "moims") return { data: [{ id: "g-1", name: "러닝", status: "active", platform_state: "normal" }], error: null };
      return { data: null, error: null };
    };
    const res = await moimsGet(req(url(id(5))), params("userId", id(5)));
    expect(res.status).toBe(200);
    const j = (await res.json()) as { rows: Record<string, unknown>[] };
    expect(j.rows).toEqual([
      expect.objectContaining({ moim_id: "g-1", moim_name: "러닝", moim_status: "active", role: "host", status: "active" }),
    ]);
    expect(fake.calls.find((c) => c.table === "moim_members")?.filters).toContainEqual(["eq", "user_id", id(5)]);
  });

  it("잘못된 회원 id 는 400", async () => {
    allowedKeys.add("moim");
    const res = await moimsGet(req(url("verify-x")), params("userId", "verify-x"));
    expect(res.status).toBe(400);
  });
});

describe("상세 API 계정 상태 — 공통 회원 상세와 같은 판정", () => {
  it("정지 회원 = suspended · 최고 관리자 역할 표시", async () => {
    handler = (c) => {
      if (c.table === "profiles") return { data: { id: id(7), nickname: "a", status: "suspended", deleted_at: null }, error: null };
      if (c.table === "admin_memberships") return { data: { role: "super_admin" }, error: null };
      return { data: c.terminal === "many" ? [] : null, error: null, count: 0 };
    };
    const res = await detailGet(req(`https://x.test/api/admin/community/members/${id(7)}`), params("userId", id(7)));
    expect(res.status).toBe(200);
    const j = (await res.json()) as { account: { key: string; targetRole: string | null } };
    expect(j.account).toMatchObject({ key: "suspended", targetRole: "super_admin" });
  });

  it("탈퇴 회원(deleted_at) = withdrawn", async () => {
    handler = (c) => {
      if (c.table === "profiles") return { data: { id: id(7), nickname: "a", status: "active", deleted_at: "2026-12-01T00:00:00Z" }, error: null };
      if (c.table === "admin_memberships") return { data: null, error: null };
      return { data: c.terminal === "many" ? [] : null, error: null, count: 0 };
    };
    const res = await detailGet(req(`https://x.test/api/admin/community/members/${id(7)}`), params("userId", id(7)));
    const j = (await res.json()) as { account: { key: string; targetRole: string | null } };
    expect(j.account).toMatchObject({ key: "withdrawn", targetRole: null });
  });
});

describe("내부 메모 (/api/admin/community/members/[userId]/memos)", () => {
  const url = (uid: string) => `https://x.test/api/admin/community/members/${uid}/memos`;

  it("권한 없으면 GET·POST 403 — 표를 건드리지 않는다", async () => {
    communityGateOk = false;
    expect((await memosGet(req(url(id(4))), params("userId", id(4)))).status).toBe(403);
    expect((await memosPost(req(url(id(4)), "POST", { body: "확인 필요" }), params("userId", id(4)))).status).toBe(403);
    expect(fake.calls).toHaveLength(0);
  });

  it("빈 본문·공백만·2000자 초과는 400", async () => {
    for (const body of ["", "   ", "x".repeat(2001)]) {
      const res = await memosPost(req(url(id(4)), "POST", { body }), params("userId", id(4)));
      expect(res.status).toBe(400);
    }
    expect(fake.calls.filter((c) => c.op === "insert")).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("표가 아직 없으면 GET = ready:false · POST = 503 memos_not_ready", async () => {
    handler = () => ({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.community_admin_member_memos'" } });
    const g = await memosGet(req(url(id(4))), params("userId", id(4)));
    expect(g.status).toBe(200);
    expect(await g.json()).toMatchObject({ ok: true, ready: false, memos: [] });
    const p = await memosPost(req(url(id(4)), "POST", { body: "메모" }), params("userId", id(4)));
    expect(p.status).toBe(503);
    expect(await p.json()).toMatchObject({ error: "memos_not_ready" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("저장 성공 = 작성자·회원·본문(앞뒤 공백 제거) 기록 + 감사 community_member.memo_add", async () => {
    handler = (c) =>
      c.op === "insert"
        ? { data: { id: 11, user_id: id(4), author_id: "admin-1", body: "환불 문의 반복", created_at: "2026-12-02T00:00:00Z" }, error: null }
        : { data: null, error: null };
    const res = await memosPost(req(url(id(4)), "POST", { body: "  환불 문의 반복  " }), params("userId", id(4)));
    expect(res.status).toBe(200);
    const ins = fake.calls.find((c) => c.op === "insert");
    expect(ins?.table).toBe("community_admin_member_memos");
    expect(ins?.values).toEqual({ user_id: id(4), author_id: "admin-1", body: "환불 문의 반복" });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][2]).toMatchObject({ action: "community_member.memo_add", targetType: "community_member", targetId: id(4) });
  });

  it("목록 = 이 회원 최근 50건 · 작성자 표시 이름", async () => {
    handler = () => ({
      data: [{ id: 3, user_id: id(4), author_id: "admin-1", body: "b", created_at: "2026-12-02T00:00:00Z" }],
      error: null,
    });
    const res = await memosGet(req(url(id(4))), params("userId", id(4)));
    const j = (await res.json()) as { ready: boolean; memos: { id: string; author_label: string }[] };
    expect(j.ready).toBe(true);
    expect(j.memos).toEqual([expect.objectContaining({ id: "3", author_label: "운영자" })]);
    const sel = fake.calls.find((c) => c.table === "community_admin_member_memos");
    expect(sel?.filters).toContainEqual(["eq", "user_id", id(4)]);
    expect(sel?.limit).toBe(50);
  });
});

/**
 * 감사 F1·F2·F3 (2026-12-04) — GET /api/me/profile 라우트 동작 시험 (Supabase 모의).
 * - claims-only: getUser · 프로필 행 · 관리자 소속이 서로를 기다리지 않고 함께 시작
 * - 빠른 경로: getUser 해결 전에 응답, 남은 일은 after() 로
 * - 느린 경로: getUser 를 기다린 뒤 응답
 * - Server-Timing 헤더 (200·401)
 * - 응답 본문 형태 { ok, profile } 유지
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { DEFAULT_PROFILE_ROW, type ProfileRow } from "@/lib/profile/types";

const afterTasks: Array<() => Promise<void> | void> = [];
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return {
    ...actual,
    after: (task: () => Promise<void> | void) => {
      afterTasks.push(task);
    },
  };
});

const getUser = vi.fn();
let cookieAuthValue: Record<string, unknown> = {};
vi.mock("@/lib/auth/api-session", () => ({
  requireAuthenticatedUserId: async () => ({ ok: false }),
  getOptionalRouteHandlerCookieAuth: async () => cookieAuthValue,
}));
vi.mock("@/lib/security/rate-limit-presets", () => ({
  enforceProfileEnsureQuota: async () => ({ ok: true }),
}));
vi.mock("@/lib/auth/server-guards", () => ({
  ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC: 300,
  syncActiveSessionForUser: vi.fn(async () => undefined),
}));
const serviceSb = { from: vi.fn() };
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => serviceSb,
}));
const fetchProfileRowSafe = vi.fn();
vi.mock("@/lib/profile/fetch-profile-row-safe", async () => {
  const actual = await vi.importActual<typeof import("@/lib/profile/fetch-profile-row-safe")>(
    "@/lib/profile/fetch-profile-row-safe"
  );
  return { ...actual, fetchProfileRowSafe: (...a: unknown[]) => fetchProfileRowSafe(...a) };
});
const hasActiveAdminMembershipOrLegacyRole = vi.fn();
vi.mock("@/lib/admin/admin-membership", () => ({
  hasActiveAdminMembershipOrLegacyRole: (...a: unknown[]) => hasActiveAdminMembershipOrLegacyRole(...a),
}));
const ensureUserProfile = vi.fn();
vi.mock("@/lib/auth/ensure-user-profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/ensure-user-profile")>(
    "@/lib/auth/ensure-user-profile"
  );
  return { ...actual, ensureUserProfile: (...a: unknown[]) => ensureUserProfile(...a) };
});

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function row(id: string, partial: Partial<ProfileRow> = {}): ProfileRow {
  return {
    ...DEFAULT_PROFILE_ROW,
    id,
    email: `${id}@example.com`,
    nickname: "kim",
    member_status: "active",
    status: "active",
    role: "user",
    dibay_id: "dibay_x",
    ...partial,
  } as ProfileRow;
}

function setClaimsOnly(userId: string) {
  cookieAuthValue = {
    userId,
    user: null,
    claimsOnly: true,
    supabase: { auth: { getUser: (...a: unknown[]) => getUser(...a) } },
  };
}

async function callGet(userId: string, query = "lite=1&bypassCache=1") {
  const { GET } = await import("@/app/api/me/profile/route");
  const { NextRequest } = await import("next/server");
  return GET(
    new NextRequest(`http://localhost/api/me/profile?${query}&_u=${userId}`, {
      headers: { "x-vercel-id": "sin1::bom1::abc-123" },
    })
  );
}

describe("GET /api/me/profile — parallel start · deferred getUser · Server-Timing", () => {
  beforeAll(async () => {
    await import("@/app/api/me/profile/route");
  });
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockReset();
    fetchProfileRowSafe.mockReset();
    hasActiveAdminMembershipOrLegacyRole.mockReset();
    ensureUserProfile.mockReset();
    afterTasks.length = 0;
    ensureUserProfile.mockResolvedValue({ profile: { id: "x" }, created: false, linked: true });
  });

  it("F2: getUser, profile row and admin membership are all called before any resolves", async () => {
    const uid = "11111111-1111-1111-1111-000000000001";
    setClaimsOnly(uid);
    const g = deferred<{ data: { user: User | null } }>();
    const f = deferred<ProfileRow | null>();
    const a = deferred<boolean>();
    getUser.mockReturnValueOnce(g.promise);
    fetchProfileRowSafe.mockReturnValueOnce(f.promise);
    hasActiveAdminMembershipOrLegacyRole.mockReturnValueOnce(a.promise);

    const resP = callGet(uid);
    await flush();
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(fetchProfileRowSafe).toHaveBeenCalledTimes(1);
    expect(hasActiveAdminMembershipOrLegacyRole).toHaveBeenCalledTimes(1);

    a.resolve(false);
    f.resolve(row(uid));
    g.resolve({ data: { user: { id: uid, email: `${uid}@example.com`, identities: [] } as unknown as User } });
    const res = await resP;
    expect(res.status).toBe(200);
  });

  it("F3 fast path: responds while getUser is still pending; ensure work is handed to after()", async () => {
    const uid = "11111111-1111-1111-1111-000000000002";
    setClaimsOnly(uid);
    const g = deferred<{ data: { user: User | null } }>();
    getUser.mockReturnValueOnce(g.promise);
    fetchProfileRowSafe.mockResolvedValueOnce(row(uid));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(true);

    const res = await callGet(uid);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; profile: ProfileRow };
    expect(Object.keys(body)).toEqual(["ok", "profile"]);
    expect(body.ok).toBe(true);
    expect(body.profile.id).toBe(uid);
    expect(body.profile.privilegedAdmin).toBe(true);
    expect(ensureUserProfile).not.toHaveBeenCalled();
    expect(afterTasks).toHaveLength(1);

    const timing = res.headers.get("Server-Timing") ?? "";
    expect(timing).toMatch(/auth;dur=[\d.]+/);
    expect(timing).toContain(`getuser;desc="deferred";dur=0`);
    expect(timing).toMatch(/profile;dur=[\d.]+/);
    expect(timing).toMatch(/admin;dur=[\d.]+/);

    const user = { id: uid, email: `${uid}@example.com`, identities: [] } as unknown as User;
    g.resolve({ data: { user } });
    await afterTasks[0]!();
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect(ensureUserProfile.mock.calls[0]![1]).toBe(user);
  });

  it("slow path (new/incomplete row): getUser awaited before the response, nothing deferred", async () => {
    const uid = "11111111-1111-1111-1111-000000000003";
    setClaimsOnly(uid);
    const g = deferred<{ data: { user: User | null } }>();
    getUser.mockReturnValueOnce(g.promise);
    fetchProfileRowSafe.mockResolvedValueOnce(row(uid, { nickname: null }));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);

    let done = false;
    const resP = callGet(uid).then((r) => {
      done = true;
      return r;
    });
    await flush();
    expect(done).toBe(false);
    const user = { id: uid, email: `${uid}@example.com`, identities: [] } as unknown as User;
    g.resolve({ data: { user } });
    const res = await resP;
    expect(res.status).toBe(200);
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect(afterTasks).toHaveLength(0);
    expect(res.headers.get("Server-Timing") ?? "").toMatch(/getuser;dur=[\d.]+/);
  });

  it("getUser returns a different id → treated as null (no ensure), response unchanged", async () => {
    const uid = "11111111-1111-1111-1111-000000000004";
    setClaimsOnly(uid);
    getUser.mockResolvedValueOnce({ data: { user: { id: "someone-else" } } });
    fetchProfileRowSafe.mockResolvedValueOnce(row(uid, { nickname: null }));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const res = await callGet(uid);
    const body = (await res.json()) as { ok: boolean; profile: ProfileRow };
    expect(body.profile.id).toBe(uid);
    expect(ensureUserProfile).not.toHaveBeenCalled();
  });

  it("deleted member row: profile returned as-is (judgement left to ensureUserProfile after response)", async () => {
    const uid = "11111111-1111-1111-1111-000000000005";
    setClaimsOnly(uid);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    fetchProfileRowSafe.mockResolvedValueOnce(
      row(uid, { deleted_at: "2026-11-01T00:00:00Z", status: "deleted" } as Partial<ProfileRow>)
    );
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const res = await callGet(uid);
    const body = (await res.json()) as { ok: boolean; profile: ProfileRow };
    expect(body.profile.deleted_at).toBe("2026-11-01T00:00:00Z");
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]!();
    expect(ensureUserProfile).not.toHaveBeenCalled();
  });

  it("401 without cookie still carries Server-Timing", async () => {
    cookieAuthValue = { userId: null, user: null, claimsOnly: false, supabase: null };
    const res = await callGet("anon");
    expect(res.status).toBe(401);
    expect(res.headers.get("Server-Timing") ?? "").toMatch(/^auth;dur=[\d.]+, getuser;dur=0, profile;dur=0, admin;dur=0$/);
  });
});

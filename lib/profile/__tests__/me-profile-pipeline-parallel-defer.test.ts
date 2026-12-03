/**
 * 감사 F2·F3 (2026-12-04) — GET /api/me/profile claims-only 경로:
 * - getUser · 프로필 행 · 관리자 소속을 함께 시작 (F2)
 * - 빠른 경로(기존 회원)는 getUser 대기·provider 식별자 보존 쓰기를 응답 뒤(after)로 (F3)
 * - 신규·행 없음·자격 없는 행은 지금처럼 응답 전에 getUser 를 기다림
 * - 다른 호출처(supabaseUserPromise 없음)는 기존 순서 그대로
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { DEFAULT_PROFILE_ROW, type ProfileRow } from "@/lib/profile/types";

const hasActiveAdminMembershipOrLegacyRole = vi.fn();
const fetchProfileRowSafe = vi.fn();
const ensureUserProfile = vi.fn();
const ensureProfileForUserId = vi.fn();
const ensureAutoDibayIdAssigned = vi.fn();
const tryCreateSupabaseServiceClient = vi.fn(() => null);

vi.mock("@/lib/admin/admin-membership", () => ({
  hasActiveAdminMembershipOrLegacyRole: (...args: unknown[]) =>
    hasActiveAdminMembershipOrLegacyRole(...args),
}));
vi.mock("@/lib/profile/fetch-profile-row-safe", () => ({
  fetchProfileRowSafe: (...args: unknown[]) => fetchProfileRowSafe(...args),
}));
vi.mock("@/lib/auth/ensure-user-profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/ensure-user-profile")>(
    "@/lib/auth/ensure-user-profile"
  );
  return {
    ...actual,
    ensureUserProfile: (...args: unknown[]) => ensureUserProfile(...args),
  };
});
vi.mock("@/lib/profile/ensure-profile-for-user-id", () => ({
  ensureProfileForUserId: (...args: unknown[]) => ensureProfileForUserId(...args),
}));
vi.mock("@/lib/auth/assign-auto-dibay-id.server", () => ({
  ensureAutoDibayIdAssigned: (...args: unknown[]) => ensureAutoDibayIdAssigned(...args),
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => tryCreateSupabaseServiceClient(),
}));
vi.mock("@/lib/auth/member-access", () => ({
  ensureAuthProfileRow: vi.fn(async () => undefined),
}));

import { runMeProfileReadPipeline } from "@/lib/profile/me-profile-read-pipeline";

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

function row(partial: Partial<ProfileRow> = {}): ProfileRow {
  return {
    ...DEFAULT_PROFILE_ROW,
    id: "u1",
    email: "u@example.com",
    nickname: "kim",
    member_status: "active",
    status: "active",
    role: "user",
    dibay_id: "dibay_test",
    ...partial,
  } as ProfileRow;
}

function googleUser(): User {
  return {
    id: "u1",
    email: "u@example.com",
    app_metadata: { provider: "google" },
    user_metadata: {},
    identities: [
      { provider: "google", provider_id: "g-sub-1", identity_data: { sub: "g-sub-1" } },
    ],
  } as unknown as User;
}

/** service client — profiles UPDATE 기록 */
function fakeServiceSb() {
  const updates: Array<Record<string, unknown>> = [];
  const from = vi.fn((table: string) => ({
    update: (patch: Record<string, unknown>) => {
      updates.push({ table, ...patch });
      return { eq: () => Promise.resolve({ data: null, error: null }) };
    },
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }),
  }));
  return { sb: { from } as never, from, updates };
}

describe("me-profile-read-pipeline — claims-only parallel + deferred ensure (F2·F3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ensureUserProfile.mockResolvedValue({ duplicateWarning: false });
    ensureProfileForUserId.mockResolvedValue(null);
    ensureAutoDibayIdAssigned.mockResolvedValue(undefined);
    tryCreateSupabaseServiceClient.mockReturnValue(null);
  });

  it("F2: profile row + admin membership start before any resolves (getUser already started by caller)", async () => {
    const getUser = deferred<User | null>();
    const fetchD = deferred<ProfileRow | null>();
    const adminD = deferred<boolean>();
    fetchProfileRowSafe.mockReturnValueOnce(fetchD.promise);
    hasActiveAdminMembershipOrLegacyRole.mockReturnValueOnce(adminD.promise);
    const deferAfterResponse = vi.fn();

    const out = runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: getUser.promise,
      deferAfterResponse,
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    await flush();
    expect(fetchProfileRowSafe).toHaveBeenCalledTimes(1);
    expect(hasActiveAdminMembershipOrLegacyRole).toHaveBeenCalledTimes(1);

    adminD.resolve(true);
    fetchD.resolve(row());
    const profile = await out;
    expect(profile?.privilegedAdmin).toBe(true);
    expect(profile?.id).toBe("u1");
  });

  it("F3 fast path: responds without awaiting getUser; provider write runs in the after() task", async () => {
    const getUser = deferred<User | null>();
    const { sb, updates } = fakeServiceSb();
    fetchProfileRowSafe.mockResolvedValueOnce(row({ provider: null, auth_provider: null } as Partial<ProfileRow>));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const actual = await vi.importActual<typeof import("@/lib/auth/ensure-user-profile")>(
      "@/lib/auth/ensure-user-profile"
    );
    ensureUserProfile.mockImplementation((...a: unknown[]) =>
      (actual.ensureUserProfile as (...x: unknown[]) => unknown)(...a)
    );
    const tasks: Array<() => Promise<void>> = [];
    const perf = (await import("@/lib/profile/me-profile-read-pipeline")).createEmptyMeProfilePipelinePerf();

    const profile = await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: getUser.promise,
      deferAfterResponse: (t) => tasks.push(t),
      routeSb: {} as never,
      serviceSb: sb,
      pipelineStepMs: perf,
    });

    /* getUser 미해결 상태에서 응답용 프로필이 나왔다 */
    expect(profile?.id).toBe("u1");
    expect(profile?.privilegedAdmin).toBe(false);
    expect(perf.ensure_deferred_after_response).toBe(1);
    expect(tasks).toHaveLength(1);
    expect(ensureUserProfile).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);

    /* 응답 뒤: getUser 해결 → 같은 행으로 ensureUserProfile → provider 식별자 보존 쓰기 */
    getUser.resolve(googleUser());
    await tasks[0]!();
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect((ensureUserProfile.mock.calls[0]![2] as { existingProfileRow: ProfileRow }).existingProfileRow.id).toBe("u1");
    expect(updates).toEqual([
      { table: "profiles", provider: "google", auth_provider: "google", provider_user_id: "g-sub-1" },
    ]);
  });

  it("F3 deferred task: getUser null → no ensure, no write (same as supabaseUser=null)", async () => {
    const getUser = deferred<User | null>();
    fetchProfileRowSafe.mockResolvedValueOnce(row());
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const tasks: Array<() => Promise<void>> = [];
    await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: getUser.promise,
      deferAfterResponse: (t) => tasks.push(t),
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    getUser.resolve(null);
    await tasks[0]!();
    expect(ensureUserProfile).not.toHaveBeenCalled();
  });

  it("deleted member: deferred, and real ensureUserProfile keeps withdrawn-first judgement (no write)", async () => {
    const getUser = deferred<User | null>();
    const { sb, from } = fakeServiceSb();
    const deletedRow = row({ deleted_at: "2026-11-01T00:00:00Z", status: "deleted", member_status: "deleted" } as Partial<ProfileRow>);
    fetchProfileRowSafe.mockResolvedValueOnce(deletedRow);
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const actual = await vi.importActual<typeof import("@/lib/auth/ensure-user-profile")>(
      "@/lib/auth/ensure-user-profile"
    );
    const outcomes: unknown[] = [];
    ensureUserProfile.mockImplementation(async (...a: unknown[]) => {
      const o = await (actual.ensureUserProfile as (...x: unknown[]) => Promise<unknown>)(...a);
      outcomes.push(o);
      return o;
    });
    const tasks: Array<() => Promise<void>> = [];
    const profile = await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: getUser.promise,
      deferAfterResponse: (t) => tasks.push(t),
      routeSb: {} as never,
      serviceSb: sb,
    });
    expect(profile?.deleted_at).toBe("2026-11-01T00:00:00Z");
    expect(tasks).toHaveLength(1);
    getUser.resolve(googleUser());
    await tasks[0]!();
    expect(outcomes).toEqual([{ profile: { id: "u1" }, created: false, linked: false }]);
    expect(from).not.toHaveBeenCalled();
  });

  it("slow path (row not fast-path eligible): awaits getUser before responding", async () => {
    const getUser = deferred<User | null>();
    fetchProfileRowSafe.mockResolvedValueOnce(row({ nickname: null }));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const deferAfterResponse = vi.fn();
    let settled = false;
    const out = runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: getUser.promise,
      deferAfterResponse,
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    }).then((p) => {
      settled = true;
      return p;
    });
    await flush();
    expect(settled).toBe(false);
    expect(ensureUserProfile).not.toHaveBeenCalled();
    const u = googleUser();
    getUser.resolve(u);
    const profile = await out;
    expect(profile?.id).toBe("u1");
    expect(deferAfterResponse).not.toHaveBeenCalled();
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect(ensureUserProfile.mock.calls[0]![1]).toBe(u);
  });

  it("slow path getUser null: no ensure, profile still returned", async () => {
    fetchProfileRowSafe.mockResolvedValueOnce(row({ nickname: null }));
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(true);
    const profile = await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: Promise.resolve(null),
      deferAfterResponse: vi.fn(),
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    expect(ensureUserProfile).not.toHaveBeenCalled();
    expect(profile?.privilegedAdmin).toBe(true);
  });

  it("missing row: awaits getUser, ensure with null row, then fallback chain (refetch → ensureProfileForUserId)", async () => {
    const u = googleUser();
    fetchProfileRowSafe.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(row());
    ensureProfileForUserId.mockResolvedValueOnce(null);
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const deferAfterResponse = vi.fn();
    const profile = await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: Promise.resolve(u),
      deferAfterResponse,
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    expect(deferAfterResponse).not.toHaveBeenCalled();
    expect(ensureUserProfile).toHaveBeenCalledWith(expect.anything(), u, expect.objectContaining({ existingProfileRow: null }));
    expect(ensureProfileForUserId).toHaveBeenCalledTimes(1);
    expect(fetchProfileRowSafe).toHaveBeenCalledTimes(3);
    expect(profile?.id).toBe("u1");
    expect(profile?.privilegedAdmin).toBe(false);
  });

  it("empty dibay_id (refetch follows): not deferred so the refetched row sees the provider write", async () => {
    fetchProfileRowSafe.mockResolvedValueOnce(row({ dibay_id: null } as Partial<ProfileRow>)).mockResolvedValueOnce(row());
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const deferAfterResponse = vi.fn();
    await runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: null,
      supabaseUserPromise: Promise.resolve(googleUser()),
      deferAfterResponse,
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    expect(deferAfterResponse).not.toHaveBeenCalled();
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect(ensureAutoDibayIdAssigned).toHaveBeenCalledTimes(1);
  });

  it("other callers (supabaseUser given, no promise): original serial order — admin only after profile settles", async () => {
    const fetchD = deferred<ProfileRow | null>();
    fetchProfileRowSafe.mockReturnValueOnce(fetchD.promise);
    hasActiveAdminMembershipOrLegacyRole.mockResolvedValueOnce(false);
    const out = runMeProfileReadPipeline({
      authUserId: "u1",
      supabaseUser: googleUser(),
      routeSb: {} as never,
      serviceSb: fakeServiceSb().sb,
    });
    await flush();
    expect(hasActiveAdminMembershipOrLegacyRole).not.toHaveBeenCalled();
    fetchD.resolve(row());
    await out;
    expect(ensureUserProfile).toHaveBeenCalledTimes(1);
    expect(hasActiveAdminMembershipOrLegacyRole).toHaveBeenCalledTimes(1);
  });
});

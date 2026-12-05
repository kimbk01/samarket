/**
 * 라운지 공감·댓글 쓰기 — 요청 안 확인을 DB 함수 1번으로 (2026-12-06 · Owner 「1·2·3번 구현 승인」 · 회원별 한도 없음)
 * 마이그레이션 `supabase/migrations/20271206200000_community_engagement_single_call.sql`.
 *
 * (a) 호출 수: 공감 새로 넣기 6 → 2 · 해제 5 → 1 · 이미 공감 4 → 2 · 댓글 쓰기(앞 관문 뒤) 6 → 2
 * (b) 응답 모양: 성공·이미 공감·해제·차단·숨김 글·없는 글·가입 미완 — DB 함수 경로와 예전 경로가 같다
 * (c) 함수가 없는 DB(PGRST202): 예전 경로로 같은 결과
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  createEngagementFakeSupabase,
  type EngagementDb,
  type EngagementFakeState,
} from "@/lib/community/__tests__/helpers/engagement-fake-supabase";

const U = "11111111-1111-4111-8111-111111111111";
const AUTHOR = "a0000000-0000-4000-8000-00000000000a";
const BLOCKER = "b0000000-0000-4000-8000-00000000000b";
const P_OK = "aaaaaaaa-0000-4000-8000-000000000001";
const P_STATUS_HIDDEN = "aaaaaaaa-0000-4000-8000-000000000002";
const P_IS_HIDDEN = "aaaaaaaa-0000-4000-8000-000000000003";
const P_BLOCKED = "aaaaaaaa-0000-4000-8000-000000000004";
const P_OWN_HIDDEN = "aaaaaaaa-0000-4000-8000-000000000005";
const LEGACY_ID = "eeeeeeee-0000-4000-8000-000000000001";

let state: EngagementFakeState;
let registered = true;
const notifyLike = vi.fn(async () => undefined);
const notifyComment = vi.fn(async () => undefined);
const reward = vi.fn(async (_input: Record<string, unknown>) => undefined);

function fake() {
  return createEngagementFakeSupabase(state, () => registered);
}

vi.mock("@/lib/auth/api-session", () => ({
  requireAuthenticatedUserId: async () => ({ ok: true, userId: U }),
}));
vi.mock("@/lib/auth/api-session-require", () => ({
  requireAuthenticatedUserId: async () => ({ ok: true, userId: U }),
}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fake() }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => fake() }));
/** 쓰기 검사 스냅샷 — 운영과 같이 RPC 1번(센다), 결과만 시험 값 */
vi.mock("@/lib/auth/load-member-write-gate-snapshot", () => ({
  loadMemberWriteGateSnapshot: async () => {
    const { data } = await fake().rpc("member_write_gate_snapshot", { p_user_id: U });
    const reg = (data as { registered: boolean }).registered;
    return {
      lifecycle: { kind: "RESOLVED", profile: { status: "active", deleted_at: null } },
      consent: { adminRole: null },
      registration: { phoneVerified: reg, hasDefaultMaster: true },
    };
  },
}));
vi.mock("@/lib/notifications/community-social-inapp-notify", () => ({
  notifyCommunityPostLikeReceived: notifyLike,
  notifyCommunityPostCommentReceived: notifyComment,
}));
vi.mock("@/lib/notifications/notification-targets", () => ({ bumpNotificationTarget: vi.fn(async () => undefined) }));
vi.mock("@/lib/community/community-import-principal", () => ({ loadCommunityImportPrincipalUserId: async () => null }));
vi.mock("@/lib/push/keep-alive-after-response", () => ({ keepAliveAfterResponse: () => undefined }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateCommunityPostDetailSharedCache: () => undefined }));
/** 댓글 쓰기 앞 관문(이번 변경 밖 · 호출 수 불변)은 통과로 둔다 — 아래 호출 수는 관문 뒤 구간 */
vi.mock("@/lib/auth/server-guards", () => ({
  validateActiveSession: async () => ({ ok: true, profile: { id: U, nickname: "nick", member_type: "premium" } }),
}));
vi.mock("@/lib/community/community-write-restriction", () => ({ assertCommunityWriteAllowed: async () => null }));
vi.mock("@/lib/auth/require-signup-complete-api", () => ({ requireSignupCompleteForUser: async () => ({ ok: true }) }));
vi.mock("@/lib/profile/require-profile-completion.server", () => ({
  requireProfileFieldsForAction: async () => ({ ok: true }),
}));
/** 인스턴스 메모리 분당 상한(12) — 이번 변경 밖. 시험이 같은 회원으로 여러 번 써서 통과로 둔다 */
vi.mock("@/lib/http/api-route", async (orig) => ({
  ...(await orig<typeof import("@/lib/http/api-route")>()),
  enforceRateLimit: async () => ({ ok: true }),
}));
vi.mock("@/lib/community-feed/banned-word-guard.server", () => ({ guardBannedWords: async () => ({ ok: true }) }));
vi.mock("@/lib/community-points/apply-community-point", () => ({
  applyCommunityCommentReward: (input: Record<string, unknown>) => reward(input),
}));
/** 운영 공유 캐시가 찬 상태(관리자 저장 때만 만료) — DB 호출 0 */
vi.mock("@/lib/admin-settings/admin-setting-shared-cache.server", () => ({
  readAdminSettingShared: async () => ({
    data: { value_json: { min_comment_interval_sec: 60 }, updated_at: null },
    error: null,
  }),
}));

function seed(): EngagementDb {
  return {
    community_posts: [
      { id: P_OK, user_id: AUTHOR, status: "active", is_hidden: false, is_deleted: false, like_count: 0, like_count_added: 5, source_legacy_post_id: LEGACY_ID, is_question: true, topic_slug: "qa" },
      { id: P_STATUS_HIDDEN, user_id: AUTHOR, status: "hidden", is_hidden: false, is_deleted: false, like_count: 0, like_count_added: 0 },
      { id: P_IS_HIDDEN, user_id: AUTHOR, status: "active", is_hidden: true, is_deleted: false, like_count: 0, like_count_added: 0 },
      { id: P_BLOCKED, user_id: BLOCKER, status: "active", is_hidden: false, is_deleted: false, like_count: 0, like_count_added: 0 },
      { id: P_OWN_HIDDEN, user_id: U, status: "hidden", is_hidden: false, is_deleted: false, like_count: 0, like_count_added: 0 },
    ],
    community_post_likes: [],
    user_social_relations: [{ owner_user_id: BLOCKER, target_user_id: U, relation_type: "blocked", is_active: true }],
    community_comments: [{ id: "c-old", post_id: P_OK, user_id: U, created_at: "2026-12-01T00:00:00.000Z", status: "active", is_hidden: false, is_deleted: false }],
    admin_settings: [{ key: "community_feed_ops", value_json: { min_comment_interval_sec: 60 } }],
    profiles: [{ id: U, nickname: "nick", member_type: "premium" }],
  };
}

beforeEach(() => {
  state = { db: seed(), calls: [], rpcMissing: false };
  registered = true;
  notifyLike.mockClear();
  notifyComment.mockClear();
  reward.mockClear();
});

const ctx = (postId: string) => ({ params: Promise.resolve({ postId }) });
const likeReq = (body?: unknown) =>
  new NextRequest(new URL("http://localhost/x"), {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });

async function like(postId: string, body?: unknown) {
  const { POST } = await import("@/app/api/community/posts/[postId]/like/route");
  state.calls = [];
  const res = await POST(likeReq(body), ctx(postId));
  return { status: res.status, json: await res.json(), calls: [...state.calls] };
}

describe("(a) 공감 POST 호출 수 — DB 함수 1번 (+ 넣을 수 있을 때만 가입 확인 1번)", () => {
  it("새로 공감: 가입 확인 1 + DB 함수 1 = 2번 (예전: 글 1 + 차단 1 + 내 공감 1 + 가입 1 + 넣기 1 + 공감 수 1 = 6)", async () => {
    const r = await like(P_OK, { liked: true });
    expect(r.json).toEqual({ ok: true, liked: true, like_count: 6 });
    expect(r.calls).toEqual(["rpc.member_write_gate_snapshot", "rpc.community_post_like_set"]);
    expect(notifyLike).toHaveBeenCalledTimes(1);
  });

  it("해제(liked:false): DB 함수 1번 (예전 5번) · 가입 확인 없음", async () => {
    await like(P_OK, { liked: true });
    const r = await like(P_OK, { liked: false });
    expect(r.json).toEqual({ ok: true, liked: false, like_count: 5 });
    expect(r.calls).toEqual(["rpc.community_post_like_set"]);
  });

  it("함수 없는 DB 의 예전 경로는 6번 — 줄어든 양의 기준", async () => {
    state.rpcMissing = true;
    const r = await like(P_OK, { liked: true });
    expect(r.json).toEqual({ ok: true, liked: true, like_count: 6 });
    const legacy = r.calls.filter((c) => c !== "rpc.community_post_like_set" && c !== "rpc.member_write_gate_snapshot");
    expect(legacy).toEqual([
      "rest.community_posts.select",
      "rest.user_social_relations.select",
      "rest.community_post_likes.select",
      "rest.community_post_likes.insert",
      "rest.community_posts.select",
    ]);
    expect(r.calls.filter((c) => c === "rpc.member_write_gate_snapshot")).toHaveLength(2);
  });
});

describe("(b) 응답 모양 — DB 함수 경로 = 예전 경로", () => {
  type Step = { postId: string; body?: unknown; reg?: boolean };
  const scenarios: Record<string, Step[]> = {
    "새로 공감": [{ postId: P_OK, body: { liked: true } }],
    "이미 공감(중복)": [{ postId: P_OK, body: { liked: true } }, { postId: P_OK, body: { liked: true } }],
    "해제": [{ postId: P_OK, body: { liked: true } }, { postId: P_OK, body: { liked: false } }],
    "본문 없는 토글 두 번": [{ postId: P_OK }, { postId: P_OK }],
    "옛 id 로 공감": [{ postId: LEGACY_ID, body: { liked: true } }],
    "차단 관계 403": [{ postId: P_BLOCKED, body: { liked: true } }],
    "status=hidden 글 404(code 있음)": [{ postId: P_STATUS_HIDDEN, body: { liked: true } }],
    "is_hidden 글 404(code 없음)": [{ postId: P_IS_HIDDEN, body: { liked: true } }],
    "없는 글·uuid 아님 404": [{ postId: "not-a-uuid", body: { liked: true } }],
    "내 숨김 글은 공감 가능": [{ postId: P_OWN_HIDDEN, body: { liked: true } }],
    "가입 미완 새 공감 403": [{ postId: P_OK, body: { liked: true }, reg: false }],
    "가입 미완이어도 해제·이미 공감은 통과": [
      { postId: P_OK, body: { liked: true } },
      { postId: P_OK, body: { liked: true }, reg: false },
      { postId: P_OK, body: { liked: false }, reg: false },
    ],
    "가입 미완 + 숨김 글은 404 먼저": [{ postId: P_STATUS_HIDDEN, body: { liked: true }, reg: false }],
  };

  async function run(steps: Step[], missing: boolean) {
    state = { db: seed(), calls: [], rpcMissing: missing };
    const out: Array<{ status: number; json: unknown }> = [];
    for (const s of steps) {
      registered = s.reg ?? true;
      const r = await like(s.postId, s.body);
      out.push({ status: r.status, json: r.json });
    }
    return { out, likes: state.db.community_post_likes.map((l) => `${l.post_id}:${l.user_id}`), notified: notifyLike.mock.calls.length };
  }

  for (const [name, steps] of Object.entries(scenarios)) {
    it(name, async () => {
      notifyLike.mockClear();
      const viaRpc = await run(steps, false);
      notifyLike.mockClear();
      const viaLegacy = await run(steps, true);
      expect(viaRpc).toEqual(viaLegacy);
    });
  }

  it("대표 응답 값", async () => {
    expect((await like(P_BLOCKED, { liked: true })).json).toEqual({
      ok: false,
      error: "community_like_blocked_relation",
      code: "community_like_blocked_relation",
    });
    expect(await like(P_STATUS_HIDDEN, { liked: true })).toMatchObject({ status: 404, json: { ok: false, error: "not_found", code: "not_found" } });
    expect(await like(P_IS_HIDDEN, { liked: true })).toMatchObject({ status: 404, json: { ok: false, error: "not_found" } });
    registered = false;
    expect(await like(P_OK, { liked: true })).toMatchObject({ status: 403, json: { error: "signup_incomplete", step: "phone" } });
    expect(state.db.community_post_likes).toHaveLength(0);
  });
});

describe("(c) 함수 없는 DB — 예전 경로", () => {
  it("공감·해제가 그대로 된다", async () => {
    state.rpcMissing = true;
    expect((await like(P_OK, { liked: true })).json).toEqual({ ok: true, liked: true, like_count: 6 });
    expect((await like(P_OK, { liked: false })).json).toEqual({ ok: true, liked: false, like_count: 5 });
  });

  it("다른 RPC 오류는 예전 경로로 다시 하지 않고 500", async () => {
    const { POST } = await import("@/app/api/community/posts/[postId]/like/route");
    const sbMod = await import("@/lib/chat/supabase-server");
    const spy = vi.spyOn(sbMod, "getSupabaseServer").mockReturnValue({
      rpc: async () => ({ data: null, error: { code: "57014", message: "timeout" } }),
      from: () => {
        throw new Error("legacy must not run");
      },
    } as never);
    const res = await POST(likeReq({ liked: false }), ctx(P_OK));
    spy.mockRestore();
    expect(res.status).toBe(500);
  });
});

describe("댓글 쓰기 POST", () => {
  const commentReq = (content = "hello there friend") =>
    new NextRequest(new URL("http://localhost/x"), {
      method: "POST",
      body: JSON.stringify({ content }),
      headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 200)}` },
    });

  async function comment(postId: string) {
    const { POST } = await import("@/app/api/community/posts/[postId]/comments/route");
    state.calls = [];
    const res = await POST(commentReq(), ctx(postId));
    return { status: res.status, json: await res.json(), calls: [...state.calls] };
  }

  it("(a) 관문 뒤 호출: 글·차단·마지막 댓글 = DB 함수 1번 + 넣기 1번 = 2 (예전 설정 1 + 글 1 + 마지막 댓글 1 + 차단 1 + 넣기 1 + 포인트 profiles 1 = 6)", async () => {
    const r = await comment(P_OK);
    expect(r.status).toBe(200);
    expect(r.calls).toEqual(["rpc.community_comment_guard", "rest.community_comments.insert"]);
    /** 포인트 지급은 요청 첫머리에서 읽은 profiles 칸을 그대로 쓴다 */
    expect(reward).toHaveBeenCalledWith(expect.objectContaining({ userNickname: "nick", userType: "premium", isQuestion: true, topicSlug: "qa" }));
  });

  it("(c) 함수 없는 DB 는 예전 조회 그대로", async () => {
    state.rpcMissing = true;
    const r = await comment(P_OK);
    expect(r.status).toBe(200);
    expect(r.calls).toEqual([
      "rpc.community_comment_guard",
      "rest.community_posts.select",
      "rest.community_comments.select",
      "rest.user_social_relations.select",
      "rest.community_comments.insert",
    ]);
  });

  it("(b) 판정 — 함수 경로 = 예전 경로 (없는 글 404 · 숨김 글 404 · 차단 403 · 간격 429 · 정상 200)", async () => {
    const cases: Array<[string, (db: EngagementDb) => void, number]> = [
      [P_IS_HIDDEN, () => undefined, 404],
      [P_STATUS_HIDDEN, () => undefined, 404],
      [P_BLOCKED, () => undefined, 403],
      ["not-a-uuid", () => undefined, 404],
      [LEGACY_ID, () => undefined, 200],
      [P_OK, (db) => db.community_comments.push({ id: "c-new", user_id: U, created_at: new Date().toISOString() }), 429],
    ];
    for (const [postId, prep, expected] of cases) {
      const results: unknown[] = [];
      for (const missing of [false, true]) {
        state = { db: seed(), calls: [], rpcMissing: missing };
        prep(state.db);
        const r = await comment(postId);
        results.push({ status: r.status, json: postId === P_OK || postId === LEGACY_ID ? Object.keys(r.json as object) : r.json });
      }
      expect(results[0]).toEqual(results[1]);
      expect((results[0] as { status: number }).status).toBe(expected);
    }
  });
});

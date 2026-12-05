import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeCommunitySupabase, jsonRequest, type FakeCall, type FakeResult } from "./fake-community-supabase";

/**
 * 정보 공유 6단계 F1 재감사 (2026-12-03 결정) — 앱 글쓰기·글 수정의 질문 글 판정 = 주제 「질문 허용」.
 * 앱에는 글마다 켜고 끄는 칸이 없으므로 켜진 주제의 글은 모두 질문 글, 꺼진 주제는 아님 (slug 와 무관).
 * 글 수정은 주제가 바뀔 때만 새 주제 값으로 다시 정하고, 포인트는 건드리지 않는다.
 */

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase((c) => handler(c));
const reward = vi.fn(async (..._a: unknown[]) => undefined);
const reclaim = vi.fn(async (..._a: unknown[]) => undefined);

vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fake.sb }));
vi.mock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserId: async () => ({ ok: true, userId: "u-1" }) }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true, profile: {} }) }));
vi.mock("@/lib/auth/require-signup-complete-api", () => ({ requireSignupCompleteForUser: async () => ({ ok: true }) }));
vi.mock("@/lib/profile/require-profile-completion.server", () => ({ requireProfileFieldsForAction: async () => ({ ok: true }) }));
vi.mock("@/lib/community/community-write-restriction", () => ({ assertCommunityWriteAllowed: async () => null }));
vi.mock("@/lib/community-feed/community-ops-settings", () => ({
  getCommunityFeedOps: async () => ({
    banned_words: [],
    max_title_length: 200,
    max_content_length: 20000,
    max_comment_length: 4000,
    max_posts_per_day: 0,
    min_comment_interval_sec: 0,
    write_editor_rollout: "admin",
  }),
  countUserCommunityPostsToday: async () => 0,
}));
vi.mock("@/lib/community-feed/banned-word-guard.server", () => ({ guardBannedWords: async () => ({ ok: true }) }));
vi.mock("@/lib/community-feed/philife-neighborhood-section", () => ({
  getPhilifeNeighborhoodSectionSlugServer: async () => "dongnae",
}));
vi.mock("@/lib/community-points/content-acceptance", () => ({
  evaluateCommunityPostAcceptance: () => ({ ok: true }),
  communityAcceptanceErrorCode: (c: string) => c,
}));
vi.mock("@/lib/points/community-point-bridge", () => ({
  applyCommunityPointRewardOnPostWrite: (...a: unknown[]) => reward(...a),
  applyCommunityPointReclaimOnPostDelete: (...a: unknown[]) => reclaim(...a),
}));
vi.mock("@/lib/addresses/community-public-region-label", () => ({
  publicRegionLabelLeaksPrivateDetail: () => false,
}));
vi.mock("@/lib/community/community-post-public-region", () => ({
  communityPublicCityFromLguId: () => "Makati",
  resolveCommunityPostRegionForUser: async () => ({ regionLabel: "Makati", regionLguId: null }),
}));
vi.mock("@/lib/philife/post-body-images", () => ({ resolveMemberPostImages: () => ({ ok: true, images: [] }) }));
vi.mock("@/lib/community/member-rich-body", () => ({
  resolveMemberRichBody: (i: { content?: unknown }) => ({ content: String(i.content ?? ""), contentBlocks: null }),
}));
vi.mock("@/lib/neighborhood/lgu-location.server", () => ({
  parseLguLocationKey: () => "137602000",
  ensureLguLocationId: async () => "loc-1",
  legacyLocationRowToLguId: () => null,
}));
vi.mock("@/lib/neighborhood/community-feed-page-shared.server", () => ({ invalidateCommunityFeedPageSharedCache: () => {} }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateCommunityPostDetailSharedCache: () => {} }));
vi.mock("@/lib/community-feed/queries", () => ({ resolveCanonicalCommunityPostId: async () => null }));
vi.mock("@/lib/neighborhood/dev-sample-data", () => ({ getNeighborhoodDevSamplePost: () => null }));

const TOPICS: Record<string, { id: string; slug: string; allow_question: boolean }> = {
  golf: { id: "t-golf", slug: "golf", allow_question: true },
  free: { id: "t-free", slug: "free", allow_question: false },
  question: { id: "t-q", slug: "question", allow_question: true },
};

function baseHandler(post?: Record<string, unknown>) {
  return (c: FakeCall): FakeResult => {
    if (c.table === "community_sections") return { data: { id: "s1", slug: "dongnae" }, error: null };
    if (c.table === "community_topics") {
      const slug = c.filters.find(([k, col]) => k === "eq" && col === "slug")?.[2] as string;
      const t = TOPICS[slug];
      return { data: t ? { ...t, is_feed_sort: false } : null, error: null };
    }
    if (c.table === "community_posts" && c.op === "insert") return { data: { id: "p-new" }, error: null };
    if (c.table === "community_posts" && c.op === "select") return { data: post ?? null, error: null };
    return { data: null, error: null };
  };
}

const lastWrite = (op: FakeCall["op"]) =>
  [...fake.calls].reverse().find((c) => c.table === "community_posts" && c.op === op);

beforeEach(() => {
  fake.calls.length = 0;
  reward.mockClear();
  handler = baseHandler();
});

async function create(category: string) {
  const { POST } = await import("@/app/api/community/neighborhood-posts/route");
  return POST(
    jsonRequest("http://x/api/community/neighborhood-posts", "POST", {
      locationKey: "lgu:137602000:",
      category,
      title: "제목",
      content: "본문입니다",
    }) as never
  );
}

describe("앱 글쓰기 — 질문 글 = 주제 「질문 허용」", () => {
  it("질문 허용 켜진 주제(slug 가 question 아님) → is_question true · 포인트도 질문으로", async () => {
    const res = await create("golf");
    expect(res.status).toBe(200);
    expect((lastWrite("insert")!.values as { is_question: boolean }).is_question).toBe(true);
    expect((reward.mock.calls[0]![0] as { isQuestion: boolean }).isQuestion).toBe(true);
  });

  it("질문 허용 꺼진 주제 → is_question false", async () => {
    const res = await create("free");
    expect(res.status).toBe(200);
    expect((lastWrite("insert")!.values as { is_question: boolean }).is_question).toBe(false);
    expect((reward.mock.calls[0]![0] as { isQuestion: boolean }).isQuestion).toBe(false);
  });

  it("질문있어요(slug question · 켜짐) → 예전과 같이 질문 글", async () => {
    await create("question");
    expect((lastWrite("insert")!.values as { is_question: boolean }).is_question).toBe(true);
  });
});

async function edit(category: string, post: Record<string, unknown>) {
  handler = baseHandler(post);
  const { PATCH } = await import("@/app/api/community/neighborhood-posts/[postId]/route");
  return PATCH(
    jsonRequest("http://x/api/community/neighborhood-posts/p1", "PATCH", { category, title: "제목", content: "본문입니다" }) as never,
    { params: Promise.resolve({ postId: "p1" }) }
  );
}

const MY_POST = { id: "p1", user_id: "u-1", status: "active", is_deleted: false, is_hidden: false, section_id: "s1", content: "x", images: [] };

describe("앱 글 수정 — 주제를 바꾸면 새 주제 「질문 허용」으로", () => {
  it("꺼진 주제 → 켜진 주제: is_question true", async () => {
    const res = await edit("golf", { ...MY_POST, topic_id: "t-free" });
    expect(res.status).toBe(200);
    expect((lastWrite("update")!.values as { is_question?: boolean }).is_question).toBe(true);
  });

  it("켜진 주제 → 꺼진 주제: is_question false", async () => {
    await edit("free", { ...MY_POST, topic_id: "t-golf" });
    expect((lastWrite("update")!.values as { is_question?: boolean }).is_question).toBe(false);
  });

  it("같은 주제 그대로면 is_question 을 건드리지 않는다 (관리자가 글마다 바꾼 값 유지) · 포인트 호출 없음", async () => {
    await edit("golf", { ...MY_POST, topic_id: "t-golf" });
    expect("is_question" in (lastWrite("update")!.values as object)).toBe(false);
    expect(reward).not.toHaveBeenCalled();
    expect(reclaim).not.toHaveBeenCalled();
  });
});

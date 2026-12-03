/**
 * 정보 공유 6단계 F5 재감사 (2026-12-03 결정) — 숨김·사용 중지 주제 글은 메인 피드 「전체」 탭에서만 뺀다.
 * 작성 글 목록(authorUserId)·해시태그·검색어(q)·광고 고정 글(postIds)·주제 칩(category)은 거르지 않는다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSb, type FakeDb } from "@/lib/community/__tests__/neighbor-follow-fake-sb";

const AUTHOR = "22222222-2222-4222-8222-222222222222";

let db: FakeDb;
let fake: ReturnType<typeof createFakeSb>;
const hiddenLoader = vi.fn(async () => ["golf"]);

vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fake }));
vi.mock("@/lib/neighborhood/philife-feed-shared-config-cache.server", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadPhilifeHiddenTopicSlugsShared: () => hiddenLoader(),
}));

function postRow(id: string, topic: string, i: number) {
  const at = new Date(Date.UTC(2026, 11, 3, 0, 0, 0) - i * 60_000).toISOString();
  return {
    id,
    user_id: AUTHOR,
    title: `post ${id}`,
    content: "body #golfday keyword",
    summary: "body #golfday keyword",
    status: "active",
    is_hidden: false,
    is_deleted: false,
    published_at: at,
    created_at: at,
    location_id: "loc-1",
    topic_slug: topic,
    category: topic,
    like_count: 0,
    comment_count: 0,
    view_count: 0,
    images: [],
  };
}

beforeEach(() => {
  hiddenLoader.mockClear();
  db = {
    community_posts: [postRow("p-golf", "golf", 0), postRow("p-life", "life", 1), postRow("p-none", "", 2)],
    user_relationships: [],
    profiles: [],
  };
  fake = createFakeSb(db);
});

async function list(extra: Record<string, unknown>) {
  const { listNeighborhoodFeed } = await import("@/lib/neighborhood/queries");
  const r = await listNeighborhoodFeed({
    allLocations: true,
    feedSort: "latest",
    limit: 20,
    topics: [{ slug: "life", name: "생활" }],
    ...extra,
  } as never);
  return r.posts.map((p) => p.id).sort();
}

describe("숨김 주제 거름 범위", () => {
  it("메인 피드 「전체」: 숨긴 주제 글 빠짐 · 주제 없는 글은 남음", async () => {
    expect(await list({})).toEqual(["p-life", "p-none"]);
    expect(hiddenLoader).toHaveBeenCalled();
  });

  it("작성 글 목록(authorUserId): 거르지 않음", async () => {
    expect(await list({ authorUserId: AUTHOR })).toEqual(["p-golf", "p-life", "p-none"]);
    expect(hiddenLoader).not.toHaveBeenCalled();
  });

  it("해시태그: 거르지 않음", async () => {
    expect(await list({ hashtag: "golfday" })).toEqual(["p-golf", "p-life", "p-none"]);
    expect(hiddenLoader).not.toHaveBeenCalled();
  });

  it("검색어(q): 거르지 않음", async () => {
    expect(await list({ q: "keyword" })).toEqual(["p-golf", "p-life", "p-none"]);
    expect(hiddenLoader).not.toHaveBeenCalled();
  });

  it("정렬 전용 칩(추천): category 에 slug 가 와도 주제 거름 없는 「전체」라 숨긴 주제 글 빠짐 (재감사 2)", async () => {
    const topics = [
      { slug: "life", name: "생활" },
      { slug: "recommended", name: "추천", is_feed_sort: true, feed_sort_mode: "recommended" },
    ];
    expect(await list({ category: "recommended", topics })).toEqual(["p-life", "p-none"]);
    expect(hiddenLoader).toHaveBeenCalled();
  });

  it("주제 칩(life): 그 주제 글만 · 숨김 목록과 무관", async () => {
    expect(await list({ category: "life" })).toEqual(["p-life"]);
  });

  it("캐시 시차 — 숨김 목록은 비었는데(다시 보이게 함) 보이는 주제 목록엔 아직 골프 없음: 「전체」에서 골프 글 빠짐 (slug 배지 방지 · 12-03 실기)", async () => {
    hiddenLoader.mockImplementationOnce(async () => []);
    const topics = [{ slug: "life", name: "생활", is_visible: true }];
    expect(await list({ topics })).toEqual(["p-life", "p-none"]);
  });

  it("보이는 주제 목록에 골프가 들어오면 「전체」에 골프 글이 다시 나옴", async () => {
    hiddenLoader.mockImplementationOnce(async () => []);
    const topics = [
      { slug: "life", name: "생활", is_visible: true },
      { slug: "golf", name: "골프", is_visible: true },
    ];
    expect(await list({ topics })).toEqual(["p-golf", "p-life", "p-none"]);
  });

  it("옛 분류 slug(notice) 글은 보이는 주제 목록에 없어도 「전체」에 남음 (재감사)", async () => {
    hiddenLoader.mockImplementationOnce(async () => []);
    db.community_posts.push(postRow("p-notice", "notice", 3));
    const topics = [{ slug: "life", name: "생활", is_visible: true }];
    expect(await list({ topics })).toEqual(["p-life", "p-none", "p-notice"]);
  });

  it("보이는 주제 기준은 「전체」에만 — 작성 글 목록은 목록에 없는 주제 글도 그대로", async () => {
    const topics = [{ slug: "life", name: "생활", is_visible: true }];
    expect(await list({ authorUserId: AUTHOR, topics })).toEqual(["p-golf", "p-life", "p-none"]);
  });

  it("광고 고정 글(postIds): 거르지 않음", async () => {
    expect(await list({ postIds: ["p-golf", "p-life"] })).toEqual(["p-golf", "p-life"]);
    expect(hiddenLoader).not.toHaveBeenCalled();
  });

  it("읽은 창이 전부 숨김 주제 글이어도 다음 페이지 기준점이 나와 멈추지 않음 (재감사 낮음)", async () => {
    db.community_posts = [
      postRow("g1", "golf", 0),
      postRow("g2", "golf", 1),
      postRow("g3", "golf", 2),
      postRow("l1", "life", 3),
      postRow("l2", "life", 4),
    ];
    const { listNeighborhoodFeed } = await import("@/lib/neighborhood/queries");
    const base = { allLocations: true, feedSort: "latest", limit: 2, topics: [{ slug: "life", name: "생활" }] };
    const p1 = await listNeighborhoodFeed(base as never);
    expect(p1.posts).toEqual([]);
    expect(p1.hasMore).toBe(true);
    // 기준점 = 마지막으로 읽은 행(g3) — 다음 요청은 g3 이후(l1·l2)부터. (시험용 가짜 DB 는 keyset 조건을 흉내 내지 않아 2쪽은 보지 않는다)
    expect(p1.nextCursor?.id).toBe("g3");
  });
});


/**
 * 동네 피드 글 목록 공유 캐시 (공개 콘텐츠 공유 캐시 2단계 · 2026-12-01).
 * - 보는 사람과 상관없는 목록만 공유 캐시, 키에 보는 사람 없음
 * - 작성자별·관심이웃만·검색·태그·글 id 지정은 캐시를 쓰지 않음
 * - 차단·숨긴 글은 캐시 뒤에서 매번 거름
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const readerCalls: string[][] = [];
let sharedRows: Record<string, unknown>[] | undefined;
vi.mock("@/lib/neighborhood/community-feed-page-shared.server", () => ({
  CommunityFeedPageSharedReadError: class extends Error {},
  readCommunityFeedPageShared: async (keyParts: string[]) => {
    readerCalls.push(keyParts);
    return sharedRows === undefined
      ? undefined
      : { rows: sharedRows, effectiveSelectCols: "id", chronologyCol: "published_at", useTopicSlug: true };
  },
}));

const directSelect = vi.fn();
function q(): Record<string, unknown> {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "not", "order", "or", "range", "limit", "is", "neq", "gte", "lte"]) {
    chain[m] = () => chain;
  }
  chain.then = (res: (v: unknown) => unknown) => {
    directSelect();
    return Promise.resolve({ data: [], error: null }).then(res);
  };
  chain.maybeSingle = async () => ({ data: null, error: null });
  return chain;
}
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => ({ from: () => q(), rpc: async () => ({ data: null, error: { message: "x" } }) }),
}));
vi.mock("@/lib/community-feed/community-feed-top-candidates-cache.server", () => ({
  loadCommunityFeedTopCandidatesShared: async () => [],
}));
let blocked = new Set<string>();
vi.mock("@/lib/neighborhood/feed-viewer-exclusions.server", () => ({ loadFeedViewerExclusions: async () => null }));
vi.mock("@/lib/neighborhood/social-filter", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchBlockedAuthorIdsForViewer: async () => blocked,
}));

import { listNeighborhoodFeed } from "@/lib/neighborhood/queries";

const LOC = "55555555-5555-4555-8555-555555555555";
const AUTHOR = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";

function row(id: string, userId = AUTHOR) {
  return {
    id,
    user_id: userId,
    title: "t",
    status: "active",
    is_deleted: false,
    is_hidden: false,
    location_id: LOC,
    published_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
  };
}

beforeEach(() => {
  readerCalls.length = 0;
  sharedRows = [];
  blocked = new Set();
  directSelect.mockClear();
});

describe("동네 피드 글 목록 공유 캐시", () => {
  it("보는 사람과 상관없는 목록은 공유 캐시 — 키에 보는 사람 id 없음", async () => {
    await listNeighborhoodFeed({ locationId: LOC, viewerUserId: VIEWER, topics: [] });
    await listNeighborhoodFeed({ locationId: LOC, viewerUserId: null, topics: [] });
    expect(readerCalls.length).toBe(2);
    expect(readerCalls[0]).toEqual(readerCalls[1]);
    expect(readerCalls[0].join("|")).not.toContain(VIEWER);
    expect(readerCalls[0][0]).toBe(LOC);
  });

  it("작성자별·관심이웃만·검색·태그·글 id 지정은 공유 캐시를 쓰지 않는다", async () => {
    await listNeighborhoodFeed({ locationId: LOC, authorUserId: AUTHOR, topics: [] });
    await listNeighborhoodFeed({ locationId: LOC, q: "hello", topics: [] });
    await listNeighborhoodFeed({ locationId: LOC, hashtag: "tag", topics: [] });
    await listNeighborhoodFeed({ allLocations: true, postIds: [AUTHOR], topics: [] });
    expect(readerCalls).toEqual([]);
    expect(directSelect).toHaveBeenCalled();
  });

  it("차단한 작성자의 글은 캐시 행에 있어도 매번 뺀다", async () => {
    sharedRows = [row("66666666-6666-4666-8666-666666666666"), row("77777777-7777-4777-8777-777777777777", VIEWER)];
    blocked = new Set([AUTHOR]);
    const res = await listNeighborhoodFeed({ locationId: LOC, viewerUserId: "33333333-3333-4333-8333-333333333333", topics: [] });
    expect(res.posts.map((p) => p.id)).toEqual(["77777777-7777-4777-8777-777777777777"]);
  });

  it("공유 캐시 실패면 지금처럼 직접 읽는다", async () => {
    sharedRows = undefined;
    await listNeighborhoodFeed({ locationId: LOC, topics: [] });
    expect(readerCalls.length).toBe(1);
    expect(directSelect).toHaveBeenCalled();
  });
});

/**
 * 글 상세 공유 캐시 (설계 2026-12-01 §4 1단계) — 캐시 키·태그에 보는 사람이 없고, 라운지 상세는 보는 사람 조건을 캐시 뒤에서 건다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const cacheCalls: { keyParts: string[]; tags: string[] }[] = [];
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: () => unknown, keyParts: string[], opts: { tags: string[] }) =>
    () => {
      cacheCalls.push({ keyParts, tags: opts.tags });
      return fn();
    },
  revalidateTag: vi.fn(),
}));

let loadRow: Record<string, unknown> | null = null;
let modResult: { data: unknown; error: unknown } = { data: null, error: null };
vi.mock("@/lib/posts/map-post-detail-row", () => ({ loadPostRowForDetail: async () => loadRow }));
vi.mock("@/lib/posts/fetch-post-row-for-trade-chat", () => ({ fetchPostRowForTradeChatById: async () => null }));
vi.mock("@/lib/supabase/resolve-service-supabase-for-api", () => ({
  resolveServiceSupabaseForApi: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => modResult }) }) }),
  }),
}));

/* 라운지: 공유 행 읽기를 바꿔 끼우고, DB 는 직접 읽기 경로에서만 쓰인다 */
let communityShared: unknown;
const communityReader = vi.fn(async () => communityShared);
vi.mock("@/lib/neighborhood/community-post-detail-shared.server", () => ({
  readCommunityPostDetailRowShared: (...a: unknown[]) => communityReader(...(a as [])),
}));
const directQuery = vi.fn();
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => ({
    from: () => {
      directQuery();
      const q = {
        select: () => q,
        eq: () => q,
        or: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
  }),
}));

import { readTradePostDetailRowShared } from "@/lib/posts/trade-post-detail-shared.server";
import { getNeighborhoodPostDetail } from "@/lib/neighborhood/queries";

const POST = "44444444-4444-4444-8444-444444444444";
const OWNER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  cacheCalls.length = 0;
  loadRow = null;
  modResult = { data: null, error: null };
  communityShared = undefined;
  communityReader.mockClear();
  directQuery.mockClear();
});

describe("거래 상세 공유 행 — 키·태그", () => {
  it("키·태그는 글 id(소문자)뿐 — 보는 사람 값 없음", async () => {
    loadRow = { id: POST, status: "active" };
    expect(await readTradePostDetailRowShared(` ${POST.toUpperCase()} `)).toEqual(loadRow);
    expect(cacheCalls).toEqual([
      { keyParts: ["trade-post-detail-row:v1", POST], tags: [`trade-post-detail:${POST}`, "trade-post-detail:all"] },
    ]);
  });

  it("없는 글은 null, 숨긴 글의 조치 상태 읽기 실패는 undefined(캐시 안 함)", async () => {
    loadRow = null;
    expect(await readTradePostDetailRowShared(POST)).toBeNull();
    loadRow = { id: POST, status: "hidden" };
    modResult = { data: null, error: { message: "boom" } };
    expect(await readTradePostDetailRowShared(POST)).toBeUndefined();
    modResult = { data: { moderation_state: "admin_hidden" }, error: null };
    expect(await readTradePostDetailRowShared(POST)).toEqual({ id: POST, status: "hidden", moderation_state: "admin_hidden" });
  });
});

describe("라운지 상세 — 보는 사람 조건은 캐시 뒤에서", () => {
  it("공개 아닌 글은 작성자가 아니면 「없는 글」(직접 읽기 없음)", async () => {
    communityShared = { row: { id: POST, user_id: OWNER, status: "hidden" }, detailExtrasInRow: true };
    expect(await getNeighborhoodPostDetail(POST, { viewerUserId: null, lang: "ko" })).toBeNull();
    expect(await getNeighborhoodPostDetail(POST, { viewerUserId: "someone", lang: "ko" })).toBeNull();
    expect(directQuery).not.toHaveBeenCalled();
  });

  it("없는 글(null)은 null", async () => {
    communityShared = null;
    expect(await getNeighborhoodPostDetail(POST, { viewerUserId: OWNER, lang: "ko" })).toBeNull();
    expect(directQuery).not.toHaveBeenCalled();
  });

  it("글 수정 화면(fresh)은 공유 캐시를 건너뛰고 직접 읽는다", async () => {
    await getNeighborhoodPostDetail(POST, { viewerUserId: OWNER, lang: "ko", fresh: true });
    expect(communityReader).not.toHaveBeenCalled();
    expect(directQuery).toHaveBeenCalled();
  });

  it("공유 캐시 실패(undefined)면 보는 사람 조건을 건 직접 읽기", async () => {
    communityShared = undefined;
    await getNeighborhoodPostDetail(POST, { viewerUserId: OWNER, lang: "ko" });
    expect(communityReader).toHaveBeenCalledTimes(1);
    expect(directQuery).toHaveBeenCalled();
  });
});

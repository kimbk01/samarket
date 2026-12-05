/**
 * 라운지 글 상세 — 광고 여부 공유 캐시 읽기 조건 (라운지 목록 카드 SSOT 재감사 · 없는 글에 광고 조회 0).
 * 캐시에 없을 때 조건(글 있음)이 false 면 DB 를 부르지 않고 캐시에도 남기지 않는다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn(async () => true) }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => fn,
  revalidateTag: () => {},
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/promotion/promotion-live-target", () => ({ queryPromotionLiveForTarget: query }));

import { readCommunityPromotionLiveShared } from "@/lib/neighborhood/community-post-detail-shared.server";

const ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

beforeEach(() => query.mockClear());

describe("readCommunityPromotionLiveShared onlyIf", () => {
  it("글이 없으면(조건 false) 광고 DB 조회 0번 · 결과 undefined", async () => {
    await expect(readCommunityPromotionLiveShared(ID, { onlyIf: Promise.resolve(false) })).resolves.toBeUndefined();
    expect(query).not.toHaveBeenCalled();
  });

  it("글이 있으면(조건 true) 1번 조회해 값", async () => {
    await expect(readCommunityPromotionLiveShared(ID, { onlyIf: Promise.resolve(true) })).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("조건 없이 부르면 예전과 같다", async () => {
    await expect(readCommunityPromotionLiveShared(ID)).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

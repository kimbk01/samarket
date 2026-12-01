/**
 * 글 상세 공유 캐시 (설계 2026-12-01 §4 1단계) — 캐시에는 보는 사람과 상관없는 값만, 보는 사람 판단은 캐시 뒤에서 매번.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- 공통: unstable_cache 는 키·태그만 기록하고 함수를 그대로 부른다 ---------- */
const cacheCalls: { keyParts: string[]; tags: string[] }[] = [];
const revalidateTag = vi.fn();
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: () => unknown, keyParts: string[], opts: { tags: string[] }) =>
    () => {
      cacheCalls.push({ keyParts, tags: opts.tags });
      return fn();
    },
  revalidateTag: (...a: unknown[]) => revalidateTag(...a),
}));

/* ---------- 거래 상세: 공유 읽기 함수를 대신해 캐시 뒤 판단만 본다 ---------- */
let sharedRow: Record<string, unknown> | null | undefined;
let sharedLabel: string | null | undefined;
const directRow = vi.fn(async () => null as Record<string, unknown> | null);
const enrich = vi.fn(async (..._a: unknown[]) => {});
const blockedPair = vi.fn(async () => ({ blockedEitherWay: false }));
const isAdmin = vi.fn(async () => false);

vi.mock("@/lib/posts/trade-post-detail-shared.server", () => ({
  readTradePostDetailRowShared: vi.fn(async () => sharedRow),
  readTradeAuthorLabelShared: vi.fn(async () => sharedLabel),
}));
vi.mock("@/lib/posts/map-post-detail-row", async (orig) => ({
  ...(await orig<typeof import("@/lib/posts/map-post-detail-row")>()),
  loadPostRowForDetail: () => directRow(),
}));
vi.mock("@/lib/posts/fetch-post-row-for-trade-chat", () => ({ fetchPostRowForTradeChatById: async () => null }));
vi.mock("@/lib/posts/enrich-posts-author-nicknames", () => ({
  enrichPostsAuthorNicknamesFromProfiles: (...a: unknown[]) => enrich(...a),
}));
vi.mock("@/lib/social/user-block-ssot", () => ({ fetchBlockedPairFromSb: () => blockedPair() }));
vi.mock("@/lib/admin/admin-membership", () => ({ hasActiveAdminMembershipOrLegacyRole: () => isAdmin() }));
vi.mock("@/lib/supabase/resolve-service-supabase-for-api", () => ({ resolveServiceSupabaseForApi: () => ({}) }));

import { loadPostDetailShared } from "@/lib/posts/load-post-detail-shared";
import {
  PostDetailSharedNotFound,
  readPostDetailShared,
  invalidateTradePostDetailSharedCache,
  invalidateCommunityPostDetailSharedCache,
} from "@/lib/posts/post-detail-shared-cache.server";

const clients = { readSb: {} as never, serviceSb: {} as never, favoritesSb: {} as never };
const SELLER = "11111111-1111-4111-8111-111111111111";
const BUYER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const POST = "44444444-4444-4444-8444-444444444444";

function row(extra: Record<string, unknown> = {}) {
  return { id: POST, user_id: SELLER, trade_category_id: "c1", status: "active", reserved_buyer_id: BUYER, ...extra };
}

beforeEach(() => {
  cacheCalls.length = 0;
  sharedRow = undefined;
  sharedLabel = undefined;
  directRow.mockReset().mockResolvedValue(null);
  enrich.mockClear();
  blockedPair.mockReset().mockResolvedValue({ blockedEitherWay: false });
  isAdmin.mockReset().mockResolvedValue(false);
  revalidateTag.mockReset();
});

describe("거래 상세 — 같은 캐시 행, 보는 사람마다 다른 답", () => {
  it("구매자 id 는 판매자·그 구매자에게만 (캐시 행은 같음)", async () => {
    sharedRow = row();
    expect((await loadPostDetailShared(clients, POST, OTHER))?.reserved_buyer_id).toBeNull();
    expect((await loadPostDetailShared(clients, POST, null))?.reserved_buyer_id).toBeNull();
    expect((await loadPostDetailShared(clients, POST, BUYER))?.reserved_buyer_id).toBe(BUYER);
    expect((await loadPostDetailShared(clients, POST, SELLER))?.reserved_buyer_id).toBe(BUYER);
    expect(sharedRow.reserved_buyer_id).toBe(BUYER);
    expect(directRow).not.toHaveBeenCalled();
  });

  it("숨긴 글은 작성자·관리자만", async () => {
    sharedRow = row({ status: "hidden", moderation_state: "owner_hidden" });
    expect(await loadPostDetailShared(clients, POST, null)).toBeNull();
    expect(await loadPostDetailShared(clients, POST, OTHER)).toBeNull();
    expect(await loadPostDetailShared(clients, POST, SELLER)).not.toBeNull();
    isAdmin.mockResolvedValue(true);
    expect(await loadPostDetailShared(clients, POST, OTHER)).not.toBeNull();
  });

  it("차단 관계면 캐시에 있어도 「없는 글」", async () => {
    sharedRow = row();
    blockedPair.mockResolvedValue({ blockedEitherWay: true });
    expect(await loadPostDetailShared(clients, POST, OTHER)).toBeNull();
  });

  it("없는 글(null)은 직접 다시 읽지 않고 null", async () => {
    sharedRow = null;
    expect(await loadPostDetailShared(clients, POST, OTHER)).toBeNull();
    expect(directRow).not.toHaveBeenCalled();
  });

  it("공유 캐시 실패(undefined)면 지금처럼 직접 읽는다", async () => {
    sharedRow = undefined;
    directRow.mockResolvedValue(row());
    const p = await loadPostDetailShared(clients, POST, OTHER);
    expect(directRow).toHaveBeenCalled();
    expect(p?.reserved_buyer_id).toBeNull();
  });

  it("작성자 이름: 공유 값이 있으면 그 값, 실패면 지금처럼 프로필에서", async () => {
    sharedRow = row();
    sharedLabel = "판매자닉";
    expect((await loadPostDetailShared(clients, POST, OTHER))?.author_nickname).toBe("판매자닉");
    expect(enrich).not.toHaveBeenCalled();
    sharedLabel = undefined;
    await loadPostDetailShared(clients, POST, OTHER);
    expect(enrich).toHaveBeenCalledTimes(1);
  });
});

describe("공유 캐시 읽기·지우기", () => {
  it("없는 글은 null(캐시 안 함), 오류는 undefined(호출부가 직접)", async () => {
    expect(
      await readPostDetailShared(["k"], ["t"], async () => {
        throw new PostDetailSharedNotFound();
      })
    ).toBeNull();
    expect(
      await readPostDetailShared(["k"], ["t"], async () => {
        throw new Error("db");
      })
    ).toBeUndefined();
    expect(await readPostDetailShared(["k"], ["t"], async () => 7)).toBe(7);
  });

  it("지우기는 글 id 태그를 소문자로 즉시 만료(중복·빈 값 제외)", () => {
    invalidateTradePostDetailSharedCache([POST.toUpperCase(), POST, "", null]);
    invalidateCommunityPostDetailSharedCache([POST]);
    expect(revalidateTag.mock.calls).toEqual([
      [`trade-post-detail:${POST}`, { expire: 0 }],
      [`community-post-detail:${POST}`, { expire: 0 }],
      /** 2단계: 라운지 글이 바뀌면 동네 피드 글 목록도 함께 */
      ["community-feed-page:all", { expire: 0 }],
    ]);
  });

  it("요청 밖에서 지우기가 던져도 쓰기 흐름을 막지 않는다", () => {
    revalidateTag.mockImplementation(() => {
      throw new Error("outside request");
    });
    expect(() => invalidateTradePostDetailSharedCache([POST])).not.toThrow();
  });
});

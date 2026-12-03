/**
 * 탈퇴·영구 삭제 → 거래 글 자동 숨김(DB 트리거)을 앱에 바로 반영 (Owner 2026-12-03 「탈퇴 회원 자동 숨김 앱 목록 반영 진행해라」).
 * 트리거가 DB 안에서 숨기므로 앱 글 상세 공유 캐시(60초)는 모른다 → 바꾸기 전에 노출 글 id 를 읽고 성공 뒤 지운다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const detailInvalidate = vi.fn();
const sellerInvalidate = vi.fn();
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({
  invalidateTradePostDetailSharedCache: (ids: Iterable<string>) => detailInvalidate([...ids]),
  invalidateTradeSellerPublicSharedCache: (ids: Iterable<string>) => sellerInvalidate([...ids]),
}));

import { loadMemberVisibleTradePostIds, purgeAuthUserById } from "@/lib/admin/admin-user-deletion";

type Filter = [string, string, unknown];

function makeSb(opts: { deleteUserError?: string | null; postsError?: boolean } = {}) {
  const filters: Filter[] = [];
  const events: string[] = [];
  const postsChain = {
    select: () => postsChain,
    eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), postsChain),
    is: (c: string, v: unknown) => (filters.push(["is", c, v]), postsChain),
    then: (resolve: (v: unknown) => unknown) => {
      events.push("read_posts");
      return Promise.resolve(
        opts.postsError ? { data: null, error: { code: "x" } } : { data: [{ id: "p1" }, { id: "p2" }], error: null }
      ).then(resolve);
    },
  };
  const sb = {
    from: (t: string) => {
      if (t === "posts") return postsChain;
      if (t === "profiles") return { delete: () => ({ eq: async () => (events.push("delete_profile"), { error: null }) }) };
      throw new Error(`unexpected ${t}`);
    },
    auth: {
      admin: {
        deleteUser: async () => {
          events.push("delete_user");
          return { error: opts.deleteUserError ? { message: opts.deleteUserError } : null };
        },
      },
    },
  };
  return { sb: sb as never, filters, events };
}

describe("탈퇴·영구 삭제 — 자동 숨김 글 앱 공유 캐시 지우기", () => {
  beforeEach(() => {
    detailInvalidate.mockReset();
    sellerInvalidate.mockReset();
  });

  it("노출 글 조건 = 트리거와 같음 (회원 글 · 라운지 아님 · 관리자 노출)", async () => {
    const { sb, filters } = makeSb();
    expect(await loadMemberVisibleTradePostIds(sb, "u1")).toEqual(["p1", "p2"]);
    expect(filters).toEqual([
      ["eq", "user_id", "u1"],
      ["is", "community_topic_id", null],
      ["eq", "moderation_state", "visible"],
    ]);
  });

  it("영구 삭제 성공 → 삭제 전에 읽은 글 상세·판매자 캐시를 지운다", async () => {
    const { sb, events } = makeSb();
    expect(await purgeAuthUserById(sb, "u1")).toEqual({ ok: true });
    expect(events).toEqual(["read_posts", "delete_user"]);
    expect(detailInvalidate).toHaveBeenCalledWith(["p1", "p2"]);
    expect(sellerInvalidate).toHaveBeenCalledWith(["u1"]);
  });

  it("Auth 가 없고 프로필만 남은 경우(프로필 삭제)도 지운다", async () => {
    const { sb, events } = makeSb({ deleteUserError: "User not found" });
    expect(await purgeAuthUserById(sb, "u1")).toEqual({ ok: true });
    expect(events).toEqual(["read_posts", "delete_user", "delete_profile"]);
    expect(detailInvalidate).toHaveBeenCalledWith(["p1", "p2"]);
  });

  it("영구 삭제 실패 → 캐시를 지우지 않는다 (글은 그대로 노출)", async () => {
    const { sb } = makeSb({ deleteUserError: "db down" });
    expect((await purgeAuthUserById(sb, "u1")).ok).toBe(false);
    expect(detailInvalidate).not.toHaveBeenCalled();
    expect(sellerInvalidate).not.toHaveBeenCalled();
  });

  it("글 id 읽기 실패는 삭제를 막지 않는다 (판매자 캐시만 지움 · 글은 60초 자연 만료)", async () => {
    const { sb } = makeSb({ postsError: true });
    expect(await purgeAuthUserById(sb, "u1")).toEqual({ ok: true });
    expect(detailInvalidate).not.toHaveBeenCalled();
    expect(sellerInvalidate).toHaveBeenCalledWith(["u1"]);
  });

  it("어드민 탈퇴 경로: 프로필 탈퇴 저장 전에 글 id 를 읽고, 저장 성공 뒤 지운다", () => {
    const s = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/delete/route.ts"), "utf8");
    const read = s.indexOf("loadMemberVisibleTradePostIds(sb, userId)");
    const write = s.indexOf("buildWithdrawProfilePatch(now)");
    const fail = s.indexOf("if (updateErr)", write);
    const expire = s.indexOf("expireMemberTradePostSharedCaches(userId, tradePostIds)");
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(write);
    expect(fail).toBeGreaterThan(write);
    expect(expire).toBeGreaterThan(fail);
  });
});

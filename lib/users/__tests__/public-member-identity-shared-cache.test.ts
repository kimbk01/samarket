import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-05 다른 회원 이름·사진 서버 공유 기억 (설계 request-overhead-shared-cache-design-2026-12-04 §4-3 · Owner 「승인, 진행」).
 * - 기억에 있는 회원은 DB 를 읽지 않는다 · 없는 회원이 있으면 DB 1번(.in) — 지금보다 왕복이 늘지 않는다
 * - 없는 회원·DB 오류는 기억하지 않는다
 * - 50명 넘는 몫은 DB 1번 직접
 * - 공유 기억 실패 → 지금처럼 DB 1번
 * - 결과는 공개 신원 4칸만 (display_name·username·bio 를 읽지 않음)
 * - 이름·사진을 바꾸는 저장 지점이 부르는 `invalidateTradeSellerPublicSharedCache` 가 이 칸 태그도 지운다
 */
const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  broken: false,
  expired: [] as string[],
}));

vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, keyParts: string[], opts: { tags?: string[] }) => async () => {
    if (h.broken) throw new Error("Invariant: incrementalCache missing in unstable_cache");
    const key = keyParts.join("|");
    if (h.store.has(key)) return JSON.parse(JSON.stringify(h.store.get(key)));
    const v = await fn(); // throw → 저장 안 됨 (Next 와 같음)
    h.store.set(key, v);
    void opts;
    return v;
  },
  revalidateTag: (tag: string) => {
    h.expired.push(tag);
  },
}));

import {
  MEMBER_IDENTITY_SHARED_COLUMNS,
  MEMBER_IDENTITY_SHARED_MAX_IDS,
  memberIdentitySharedTag,
  selectMemberIdentityProfileShared,
  selectMemberIdentityProfilesShared,
} from "@/lib/users/public-member-identity-shared-cache.server";
import { invalidateTradeSellerPublicSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

type Row = Record<string, string | null>;

function uid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function full(n: number): Row {
  return {
    id: uid(n),
    display_name: `dn${n}`,
    nickname: `nick${n}`,
    username: `user${n}`,
    dibay_id: `dib${n}`,
    avatar_url: `https://a/${n}.png`,
    bio: `bio${n}`,
  };
}

function makeSb(rows: Row[], opts: { error?: unknown } = {}) {
  const calls: { select: string; ids: string[] }[] = [];
  const sb = {
    from: (table: string) => {
      expect(table).toBe("profiles");
      return {
        select: (cols: string) => ({
          in: async (_col: string, ids: string[]) => {
            calls.push({ select: cols, ids: [...ids] });
            if (opts.error) return { data: null, error: opts.error };
            return { data: rows.filter((r) => ids.includes(String(r.id))), error: null };
          },
        }),
      };
    },
  };
  return { sb, calls };
}

describe("member identity shared cache", () => {
  beforeEach(() => {
    h.store.clear();
    h.broken = false;
    h.expired = [];
  });

  it("처음은 DB 1번(.in, 공개 신원 4칸) · 두 번째는 DB 0번 · 결과는 4칸만", async () => {
    const { sb, calls } = makeSb([full(1), full(2)]);
    const a = await selectMemberIdentityProfilesShared(sb, [uid(1), uid(2)]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.select).toBe(MEMBER_IDENTITY_SHARED_COLUMNS);
    expect(a.error).toBeNull();
    expect(a.data).toEqual([
      { id: uid(1), nickname: "nick1", dibay_id: "dib1", avatar_url: "https://a/1.png" },
      { id: uid(2), nickname: "nick2", dibay_id: "dib2", avatar_url: "https://a/2.png" },
    ]);
    const b = await selectMemberIdentityProfilesShared(sb, [uid(2), uid(1)]);
    expect(calls).toHaveLength(1);
    expect(b.data?.map((r) => r.id)).toEqual([uid(2), uid(1)]);
  });

  it("기억에 없는 회원이 섞이면 DB 1번 — 왕복이 늘지 않는다", async () => {
    const { sb, calls } = makeSb([full(1), full(2), full(3)]);
    await selectMemberIdentityProfilesShared(sb, [uid(1)]);
    expect(calls).toHaveLength(1);
    const r = await selectMemberIdentityProfilesShared(sb, [uid(1), uid(2), uid(3)]);
    expect(calls).toHaveLength(2);
    expect(r.data?.map((x) => x.id)).toEqual([uid(1), uid(2), uid(3)]);
  });

  it("없는 회원은 기억하지 않는다 — 매번 지금처럼 DB 를 본다", async () => {
    const { sb, calls } = makeSb([full(1)]);
    const a = await selectMemberIdentityProfilesShared(sb, [uid(1), uid(9)]);
    expect(a.data?.map((x) => x.id)).toEqual([uid(1)]);
    expect([...h.store.keys()].some((k) => k.endsWith(uid(9)))).toBe(false);
    await selectMemberIdentityProfilesShared(sb, [uid(9)]);
    expect(calls).toHaveLength(2);
  });

  it("DB 오류 → 지금처럼 error 를 돌려주고 기억하지 않는다", async () => {
    const { sb } = makeSb([], { error: { message: "boom" } });
    const r = await selectMemberIdentityProfilesShared(sb, [uid(1)]);
    expect(r.data).toBeNull();
    expect(r.error).toEqual({ message: "boom" });
    expect(h.store.size).toBe(0);
  });

  it("공유 기억 자체가 실패하면 지금처럼 DB 1번", async () => {
    h.broken = true;
    const { sb, calls } = makeSb([full(1), full(2)]);
    const r = await selectMemberIdentityProfilesShared(sb, [uid(1), uid(2)]);
    expect(calls).toHaveLength(1);
    expect(r.data?.map((x) => x.id)).toEqual([uid(1), uid(2)]);
  });

  it("50명 넘으면 넘는 몫은 기억하지 않고, DB 는 요청 전체를 1번(.in)에 읽는다 — 왕복이 늘지 않는다", async () => {
    const rows = Array.from({ length: 55 }, (_, i) => full(i + 1));
    const { sb, calls } = makeSb(rows);
    const r = await selectMemberIdentityProfilesShared(
      sb,
      rows.map((x) => String(x.id))
    );
    expect(r.data).toHaveLength(55);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.ids).toHaveLength(55);
    expect(h.store.size).toBe(MEMBER_IDENTITY_SHARED_MAX_IDS);
    // 앞 50명이 기억에 있어도 넘는 몫 때문에 DB 1번 (지금과 같은 횟수)
    await selectMemberIdentityProfilesShared(sb, rows.map((x) => String(x.id)));
    expect(calls).toHaveLength(2);
  });

  it("공유 기억이 60초 넘은 옛 값을 주면(stale-while-revalidate) 쓰지 않고 DB 에서 새 값 — 늦는 상한 60초", async () => {
    const { sb, calls } = makeSb([{ ...full(1), nickname: "새이름" }]);
    h.store.set(`member-identity-shared:v3||${uid(1)}`, { fetchedAt: Date.now() - 60_001, row: full(1) });
    const r = await selectMemberIdentityProfilesShared(sb, [uid(1)]);
    expect(calls).toHaveLength(1);
    expect(r.data?.[0]?.nickname).toBe("새이름");
    // 59초 된 값은 그대로 쓴다
    h.store.set(`member-identity-shared:v3||${uid(1)}`, { fetchedAt: Date.now() - 59_000, row: full(1) });
    const r2 = await selectMemberIdentityProfilesShared(sb, [uid(1)]);
    expect(calls).toHaveLength(1);
    expect(r2.data?.[0]?.nickname).toBe("nick1");
  });

  it("삭제된 회원의 옛 칸도 60초 뒤에는 쓰지 않는다", async () => {
    const { sb } = makeSb([]);
    h.store.set(`member-identity-shared:v3||${uid(7)}`, { fetchedAt: Date.now() - 61_000, row: full(7) });
    const r = await selectMemberIdentityProfilesShared(sb, [uid(7)]);
    expect(r.data).toEqual([]);
  });

  it("공유 칸 밖 칸을 요청하면 지금처럼 DB 직접", async () => {
    const { sb, calls } = makeSb([full(1)]);
    await selectMemberIdentityProfilesShared(sb, [uid(1)], "id, nickname, trust_score");
    expect(calls[0]!.select).toBe("id, nickname, trust_score");
    expect(h.store.size).toBe(0);
  });

  it("한 명 = maybeSingle 모양", async () => {
    const { sb } = makeSb([full(4)]);
    expect((await selectMemberIdentityProfileShared(sb, uid(4))).data).toEqual({
      id: uid(4),
      nickname: "nick4",
      dibay_id: "dib4",
      avatar_url: "https://a/4.png",
    });
    expect((await selectMemberIdentityProfileShared(sb, uid(8))).data).toBeNull();
  });

  it("이름·사진 저장 지점이 부르는 판매자 공개 정보 지우기가 이 칸 태그도 지운다", () => {
    invalidateTradeSellerPublicSharedCache([uid(1).toUpperCase()]);
    expect(h.expired).toContain(memberIdentitySharedTag(uid(1)));
    expect(memberIdentitySharedTag(uid(1).toUpperCase())).toBe(`member-identity:${uid(1)}`);
  });
});

describe("소스 계약 — 호출처·저장 지점", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  const CALLERS = [
    "lib/chats/resolve-author-nickname.ts",
    "lib/posts/enrich-posts-author-nicknames.ts",
    "lib/community-feed/queries.ts",
    "lib/community-messenger/group/group-room-read-service.ts",
    "lib/community-messenger/group/group-room-repository.ts",
    "lib/stores/buyer-public-label.ts",
    "lib/promotion/community-paid-exposure-feed.ts",
    "app/api/me/relations/[type]/route.ts",
  ];

  it("바꾼 호출처는 공유 기억 함수를 쓰고, profiles 를 공개 신원 칸으로 직접 읽지 않는다", () => {
    for (const f of CALLERS) {
      const src = read(f);
      expect(src, f).toMatch(/selectMemberIdentityProfiles?Shared\(/);
      expect(src, f).not.toMatch(/\.select\(MEMBER_IDENTITY_PROFILE_SELECT\)/);
    }
    // 메신저 service.ts 의 fetchProfilesByIds 는 수신 전화 푸시(발신자 이름·사진)에도 쓰여 통화 변경 규정 대상 — 이번에 바꾸지 않는다
    expect(read("lib/community-messenger/service.ts")).not.toContain("public-member-identity-shared-cache");
  });

  it("클라이언트가 쓰는 순수 함수는 서버 공유 기억 파일과 분리돼 있다", () => {
    const pure = read("lib/chats/post-author-user-id.ts");
    expect(pure).not.toMatch(/^import\s/m);
    for (const f of [
      "app/(main)/post/[id]/PostDetailPageClient.tsx",
      "components/post/PostDetailView.tsx",
      "components/post/PostCard.tsx",
      "components/favorites/FavoritePostTradeActions.tsx",
      "components/favorites/FavoritePostCard.tsx",
    ]) {
      expect(read(f), f).not.toContain('"@/lib/chats/resolve-author-nickname"');
    }
  });

  /**
   * 이름·사진·아이디(공유 칸 7개)를 바꾸는 저장 지점 = 판매자 공개 정보 지우기를 부르는 지점.
   * 직접 부르거나 `clearProfileResponseCacheForUser`·`expireMemberTradePostSharedCaches` 를 거친다.
   */
  const WRITERS = [
    "app/api/me/profile/route.ts",
    "app/api/me/dibay-id/assign-auto/route.ts",
    "app/api/me/dibay-id/confirm/route.ts",
    "app/api/me/username/confirm/route.ts",
    "lib/auth/phone-otp-server-sync.ts",
    "app/api/admin/users/[id]/route.ts",
    "app/api/admin/users/[id]/delete/route.ts",
    "app/api/admin/member-profile-content/[id]/route.ts",
    "app/api/admin/staff/[id]/route.ts",
    "lib/admin/admin-user-deletion.ts",
  ];

  it("저장 지점마다 지우기를 부른다", () => {
    for (const f of WRITERS) {
      expect(read(f), f).toMatch(
        /invalidateTradeSellerPublicSharedCache\(|clearProfileResponseCacheForUser\(|expireMemberTradePostSharedCaches\(/
      );
    }
    expect(read("lib/profile/profile-response-cache.ts")).toContain("invalidateTradeSellerPublicSharedCache([userId])");
    // 재감사 지적: 아이디만 바꾸는 관리자 경로(patch 비어 있음)·인증 전 이름 저장 — 함수 안에서 직접 지운다
    const adminUser = read("app/api/admin/users/[id]/route.ts");
    const rpcAt = adminUser.indexOf('sb.rpc("admin_set_dibay_id"');
    expect(rpcAt).toBeGreaterThan(0);
    expect(adminUser.slice(rpcAt, rpcAt + 1800)).toContain("invalidateTradeSellerPublicSharedCache([userId])");
    const otp = read("lib/auth/phone-otp-server-sync.ts");
    const fnAt = otp.indexOf("export async function patchProfileDisplayName");
    const fnEnd = otp.indexOf("export async function", fnAt + 10);
    expect(otp.slice(fnAt, fnEnd)).toContain("invalidateTradeSellerPublicSharedCache([userId])");
  });
});

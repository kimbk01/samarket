import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCommunitySupabase,
  filterValue,
  jsonRequest,
  type FakeCall,
  type FakeResult,
} from "./fake-community-supabase";

/**
 * 409(다른 관리자 선처리) — 정보 공유 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-5 E9.
 * 화면이 읽은 행 버전(`expectedUpdatedAt`)으로 조건부 UPDATE/DELETE 를 하고, 0행이면 409 `stale` 을 돌려준다.
 * 시험은 「조건부 쓰기가 0행」을 재현해 실패(409)를 확인하고, 쓰기에 `updated_at` 조건이 실렸는지도 본다.
 */

const SEEN = "2026-12-01T10:00:00.123456+00:00";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase((c) => handler(c));
const audit = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }));

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb }),
}));
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fake.sb }));
vi.mock("@/lib/neighborhood/philife-neighborhood-topics", () => ({ clearPhilifeDefaultSectionTopicsCache: () => {} }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({
  invalidateAllCommunityPostDetailSharedCache: () => {},
  invalidateCommunityPostDetailSharedCache: () => {},
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({ notifyCommunityPostPinned: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/community-feed/community-feed-top-candidates-cache.server", () => ({
  invalidateCommunityFeedTopCandidatesCache: () => {},
}));

const TOPIC = {
  id: "t1",
  section_id: "s1",
  name: "골프",
  name_en: "Golf",
  slug: "golf",
  sort_order: 1,
  is_active: true,
  is_visible: true,
  is_feed_sort: false,
  feed_sort_mode: null,
  allow_question: true,
  feed_list_skin: "compact_media",
  updated_at: SEEN,
};

const lastWrite = (op: FakeCall["op"], table: string) =>
  [...fake.calls].reverse().find((c) => c.op === op && c.table === table);

describe("정보 공유 409 stale — 조건부 쓰기 0행", () => {
  beforeEach(() => {
    fake.calls.length = 0;
    audit.mockClear();
  });

  it("주제 수정 저장: 다른 관리자가 먼저 바꿔 조건부 UPDATE 0행 → 409 stale", async () => {
    handler = (c) => {
      if (c.table === "community_topics" && c.op === "select") return { data: { ...TOPIC }, error: null };
      if (c.table === "community_topics" && c.op === "update") return { data: null, error: null };
      return { data: null, error: null };
    };
    const { PATCH } = await import("@/app/api/admin/community/topics/[id]/route");
    const res = await PATCH(
      jsonRequest("http://x/api/admin/community/topics/t1", "PATCH", {
        name: "골프",
        name_en: "Golf",
        is_active: false,
        expectedUpdatedAt: SEEN,
      }) as never,
      { params: Promise.resolve({ id: "t1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const upd = lastWrite("update", "community_topics");
    expect(upd).toBeDefined();
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
    expect(typeof (upd!.values as Record<string, unknown>).updated_at).toBe("string");
    expect(audit).not.toHaveBeenCalled();
  });

  it("주제 삭제(L1): 조건부 DELETE 0행 → 409 stale (사유 없이도 처리 · 글 있음 검사는 그대로)", async () => {
    handler = (c) => {
      if (c.table === "community_posts") return { data: null, error: null, count: 0 };
      if (c.table === "community_topics" && c.op === "select") return { data: { ...TOPIC }, error: null };
      if (c.table === "community_topics" && c.op === "delete") return { data: [], error: null };
      return { data: null, error: null };
    };
    const { DELETE } = await import("@/app/api/admin/community/topics/[id]/route");
    const res = await DELETE(
      jsonRequest("http://x/api/admin/community/topics/t1", "DELETE", { expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ id: "t1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const del = lastWrite("delete", "community_topics");
    expect(filterValue(del!, "eq", "updated_at")).toBe(SEEN);
  });

  it("주제 삭제: 글이 있으면 기존 규칙대로 막는다 (409 topic_has_posts)", async () => {
    handler = (c) => {
      if (c.table === "community_posts") return { data: null, error: null, count: 3 };
      return { data: null, error: null };
    };
    const { DELETE } = await import("@/app/api/admin/community/topics/[id]/route");
    const res = await DELETE(
      jsonRequest("http://x/api/admin/community/topics/t1", "DELETE", { expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ id: "t1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("topic_has_posts");
    expect(lastWrite("delete", "community_topics")).toBeUndefined();
  });

  it("섹션 수정 저장: 조건부 UPDATE 0행 → 409 stale", async () => {
    handler = (c) => {
      // 피드 섹션 해석(slug 로 조회)은 기본 dongnae 행이 없다고 둔다 — 수정 대상은 id 로 조회
      if (c.table === "community_sections" && c.op === "select" && filterValue(c, "eq", "id") === "s1") {
        // 앱 피드가 쓰지 않는 섹션 (피드 섹션은 F4 보호로 409 section_used_by_feed — 별도 시험)
        return { data: { id: "s1", name: "행사", slug: "events", sort_order: 0, is_active: true }, error: null };
      }
      if (c.table === "community_sections" && c.op === "update") return { data: null, error: null };
      return { data: null, error: null };
    };
    const { PATCH } = await import("@/app/api/admin/community/sections/[id]/route");
    const res = await PATCH(
      jsonRequest("http://x/api/admin/community/sections/s1", "PATCH", { is_active: false, expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ id: "s1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const upd = lastWrite("update", "community_sections");
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
    expect(audit).not.toHaveBeenCalled();
  });

  it("섹션 삭제(L1): 조건부 DELETE 0행 → 409 stale", async () => {
    handler = (c) => {
      if (c.table === "community_posts") return { data: null, error: null, count: 0 };
      if (c.table === "community_sections" && c.op === "select") return { data: { id: "s1", name: "동네" }, error: null };
      if (c.table === "community_sections" && c.op === "delete") return { data: [], error: null };
      return { data: null, error: null };
    };
    const { DELETE } = await import("@/app/api/admin/community/sections/[id]/route");
    const res = await DELETE(
      jsonRequest("http://x/api/admin/community/sections/s1", "DELETE", { expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ id: "s1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const del = lastWrite("delete", "community_sections");
    expect(filterValue(del!, "eq", "updated_at")).toBe(SEEN);
  });

  it("피드·글쓰기 설정: 같은 버전으로 읽었지만 조건부 UPDATE 0행(경합) → 409 stale", async () => {
    handler = (c) => {
      if (c.table === "admin_settings" && c.op === "select") {
        return { data: { value_json: { max_title_length: 100 }, updated_at: SEEN }, error: null };
      }
      if (c.table === "admin_settings" && c.op === "update") return { data: [], error: null };
      return { data: null, error: null };
    };
    const { PUT } = await import("@/app/api/admin/community/settings/route");
    const res = await PUT(
      jsonRequest("http://x/api/admin/community/settings", "PUT", { max_title_length: 120, expectedUpdatedAt: SEEN }) as never
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const upd = lastWrite("update", "admin_settings");
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
  });

  it("상단 고정 해제: 화면 버전으로 조건부 UPDATE 0행 → 409 stale", async () => {
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select") {
        return { data: { id: "p1", pinned_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T11:00:00+00:00" }, error: null };
      }
      if (c.table === "community_posts" && c.op === "update") return { data: null, error: null };
      return { data: null, error: null };
    };
    const { DELETE } = await import("@/app/api/admin/community/engine/posts/[postId]/pin/route");
    const res = await DELETE(
      jsonRequest("http://x/api/admin/community/engine/posts/p1/pin", "DELETE", { expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ postId: "p1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const upd = lastWrite("update", "community_posts");
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
    expect(audit).not.toHaveBeenCalled();
  });

  it("상단 고정 해제: 버전을 안 보내는 화면(게시글 상세)은 기존 동작 — 이미 풀렸으면 200 unchanged", async () => {
    handler = (c) => {
      if (c.table === "community_posts" && c.op === "select") return { data: { id: "p1", pinned_at: null }, error: null };
      return { data: null, error: null };
    };
    const { DELETE } = await import("@/app/api/admin/community/engine/posts/[postId]/pin/route");
    const res = await DELETE(jsonRequest("http://x/api/admin/community/engine/posts/p1/pin", "DELETE", {}) as never, {
      params: Promise.resolve({ postId: "p1" }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { unchanged?: boolean }).unchanged).toBe(true);
  });

  it("포인트 정책 저장(DB 함수): 화면 버전 조건부 UPDATE 0행 → code stale 로 던진다", async () => {
    handler = (c) => {
      if (c.table === "board_point_policies" && c.op === "update") return { data: null, error: null };
      return { data: null, error: null };
    };
    const { saveBoardPointPolicyDb } = await import("@/lib/points/point-policy-db");
    const err = await saveBoardPointPolicyDb(
      fake.sb as never,
      { id: "bp-1", boardKey: "community_global", boardName: "전체", isActive: true } as never,
      { expectedUpdatedAt: SEEN }
    ).catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe("stale");
    const upd = lastWrite("update", "board_point_policies");
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
    expect(filterValue(upd!, "eq", "id")).toBe("bp-1");
    expect(lastWrite("upsert", "board_point_policies")).toBeUndefined();
  });
});

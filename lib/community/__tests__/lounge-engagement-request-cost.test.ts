/**
 * 라운지 글 열기·공감·댓글 호출 줄이기 (설계 docs/audit/lounge-engagement-request-cost-design-2026-12-06.md)
 * ① 글 id 확인 + 판정 칸 = 요청 1번 · ② 글 열기 알림 칸 지우기 1번 · ④ 확인된 차단 결과 넘겨쓰기
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeCall, type FakeDb } from "@/lib/mypage/__tests__/helpers/fake-postgrest";

let db: FakeDb = {};
let calls: FakeCall[] = [];
let failTables: string[] = [];
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => createFakeSupabase(db, { calls, failTables }),
}));

const src = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const postSelects = () => calls.filter((c) => c.table === "community_posts" && c.op === "select");

describe("① resolveCommunityPostGateRow — id 확인과 판정 칸을 한 번에", () => {
  beforeEach(() => {
    calls = [];
    failTables = [];
    db = {
      community_posts: [
        { id: "p1", user_id: "a", status: "active", is_hidden: false, is_deleted: false, source_legacy_post_id: null },
        { id: "p2", user_id: "a", status: "hidden", is_hidden: false, is_deleted: false, source_legacy_post_id: "old-2" },
        { id: "p3", user_id: "a", status: "active", is_hidden: true, is_deleted: false, source_legacy_post_id: null },
        { id: "p4", user_id: "a", status: "deleted", is_hidden: false, is_deleted: true, source_legacy_post_id: null },
      ],
    };
  });

  it("바로 찾으면 community_posts 조회 1번, 요청한 칸을 함께 돌려준다", async () => {
    const { resolveCommunityPostGateRow } = await import("@/lib/community-feed/queries");
    const found = await resolveCommunityPostGateRow<{ id: string; user_id: string; status: string }>(
      "p1",
      "id, user_id, status"
    );
    expect(found).toEqual({ id: "p1", row: expect.objectContaining({ id: "p1", user_id: "a", status: "active" }) });
    expect(postSelects()).toHaveLength(1);
  });

  it("기존 함수와 같은 조건 — 숨김(is_hidden)·삭제(status) 글은 없음, status=hidden·is_hidden=false 글은 찾음", async () => {
    const { resolveCommunityPostGateRow, resolveCanonicalCommunityPostId } = await import("@/lib/community-feed/queries");
    for (const id of ["p1", "p2", "p3", "p4", "nope"]) {
      const a = await resolveCanonicalCommunityPostId(id);
      const b = await resolveCommunityPostGateRow(id, "id, user_id");
      expect(b?.id ?? null).toBe(a);
    }
  });

  it("옛 id(source_legacy_post_id)도 같은 순서로 찾는다", async () => {
    const { resolveCommunityPostGateRow } = await import("@/lib/community-feed/queries");
    const found = await resolveCommunityPostGateRow("old-2", "id, user_id, status");
    expect(found?.id).toBe("p2");
    expect(postSelects()).toHaveLength(2);
  });

  it("id 칸이 없으면 붙여서 읽는다 · DB 오류는 기존처럼 없음(null)", async () => {
    const { resolveCommunityPostGateRow } = await import("@/lib/community-feed/queries");
    await resolveCommunityPostGateRow("p1", "user_id, status");
    expect(postSelects()[0]?.args[0]).toBe("id, user_id, status");
    calls = [];
    failTables = ["community_posts"];
    expect(await resolveCommunityPostGateRow("p1", "id, user_id")).toBeNull();
  });
});

describe("라우트 — 같은 글 다시 읽기 제거 (구조 확인)", () => {
  it("공감 POST: 글 판정은 합친 조회 결과로, community_posts 직접 읽기는 공감 수 1번만", () => {
    const s = src("app/api/community/posts/[postId]/like/route.ts");
    const post = s.slice(s.indexOf("export async function POST"), s.indexOf("export async function DELETE"));
    expect(post).toContain("resolveCommunityPostGateRow");
    expect(post).not.toContain("resolveCanonicalCommunityPostId(");
    expect(s.match(/from\("community_posts"\)/g)?.length).toBe(1);
    expect(post).toContain("blockCheckedRecipientIds: [gate.authorId]");
  });

  it("댓글 GET·POST: 합친 조회 1번, 포인트 지급에 글 행 넘김, 차단 목록은 기억 없이 새로 읽음", () => {
    const s = src("app/api/community/posts/[postId]/comments/route.ts");
    expect(s).not.toContain('from("community_posts")');
    expect(s.match(/resolveCommunityPostGateRow</g)?.length).toBe(2);
    expect(s).toContain("is_question, topic_slug");
    expect(s).toMatch(/applyCommunityPointRewardOnCommentWrite\(\{[\s\S]*post: \{/);
    expect(s).toContain("await fetchBlockedAuthorIdsForViewerSb(sb, auth.userId)");
    expect(s).not.toContain("fetchBlockedAuthorIdsForViewer(sb");
    expect(s).toContain("blockCheckedRecipientIds:");
  });

  it("조회 기록 POST: 판정·작성자 본인 응답을 합친 조회 1번으로", () => {
    const s = src("app/api/community/posts/[postId]/view/route.ts");
    expect(s).toContain("resolveCommunityPostGateRow");
    expect(s).toContain("display_view_count");
    const authorSelf = s.slice(s.indexOf("if (authorId === viewerUserId)"), s.indexOf("isBlockedEitherWay(viewerUserId"));
    expect(authorSelf).not.toContain('from("community_posts")');
  });

  it("포인트 지급: 넘겨받은 글 행이 있으면 같은 글을 읽지 않는다", () => {
    const s = src("lib/points/community-point-bridge.ts");
    const fn = s.slice(s.indexOf("export async function applyCommunityPointRewardOnCommentWrite"));
    expect(fn).toMatch(/if \(input\.post\) \{\s*row = input\.post;/);
  });
});

describe("② 글 열기 — 알림 칸 지우기는 read-thread 하나로", () => {
  it("CommunityDetail 은 /api/me/notification-targets/clear 를 부르지 않고 read-thread 는 그대로 부른다", () => {
    const s = src("components/community/CommunityDetail.tsx");
    expect(s).not.toMatch(/fetch\(\s*"\/api\/me\/notification-targets\/clear"/);
    expect(s).toContain("postNotificationThreadRead(postId");
    expect(s).toContain('threadType: "community_post"');
  });

  it("read-thread 는 안 읽은 알림 0개여도 community_post 칸을 지운다", () => {
    const svc = src("lib/notifications/pipeline/notify-read-service.ts");
    expect(svc).toContain("clearNotificationTargetsAfterThreadRead");
    const bridge = src("lib/notifications/notification-target-read-bridge.ts");
    const part = bridge.slice(bridge.indexOf('if (threadType === "community_post")'));
    expect(part.slice(0, 300)).toContain('targetType: "community_post"');
  });
});

describe("고정 영역 무변경 (메신저·푸시)", () => {
  it("notification-targets.ts(메신저 보내기 공유)·푸시 안전 확인은 확인 표시를 쓰지 않는다", () => {
    expect(src("lib/notifications/notification-targets.ts")).not.toContain("block_checked");
    expect(src("lib/push/dispatch/notification-delivery-safety-gate.ts")).not.toContain("block_checked");
  });
});

describe("요청 예산 등록 — 운영 계수기 집계 이름과 같은 키", () => {
  it("공감·댓글 쓰기·댓글 읽기·조회 기록 예산 키가 운영 집계 이름으로 바뀐다", async () => {
    const { ROUTE_SUPABASE_CALL_BUDGET } = await import("@/lib/perf/request-budget");
    const { budgetKeyToRollupMetric } = await import("@/lib/perf/supabase-call-counter");
    const expected: Record<string, string> = {
      "/api/philife/posts/[postId]/like": "api.philife.posts.:postid.like",
      "/api/philife/posts/[postId]/comments@post": "api.philife.posts.:postid.comments::post",
      "/api/philife/posts/[postId]/comments@get": "api.philife.posts.:postid.comments::get",
      "/api/philife/posts/[postId]/view": "api.philife.posts.:postid.view",
    };
    for (const [key, metric] of Object.entries(expected)) {
      expect(typeof ROUTE_SUPABASE_CALL_BUDGET[key]).toBe("number");
      expect(budgetKeyToRollupMetric(key)).toBe(metric);
    }
  });
});

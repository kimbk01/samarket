/**
 * 정보 공유 어드민 3단계 — 게시글 상세 편집 완전판(C2·C3)·숨기기/삭제 시 열린 신고 종결(C5)·관리자 글 쓰기(C1)·
 * 공지로 올리기·공지 고정 수정/순서(C8) 서버 계약 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 · §5-4).
 * 각 API: 권한 없음 403 · 잘못된 입력 400 · 다른 관리자 선처리 409 · 성공.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  createFakeCommunitySupabase,
  filterValue,
  jsonRequest,
  type FakeCall,
  type FakeResult,
  type FakeRpcCall,
} from "./fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: null, error: null });
let rpcHandler: (call: FakeRpcCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase(
  (c) => handler(c),
  (c) => rpcHandler(c)
);

let gateOk = true;
const audit = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }));
const notifyContent = vi.fn(async (..._a: unknown[]) => undefined);
const resolveReports = vi.fn(async (..._a: unknown[]) => ({ closedIds: ["rep-1", "rep-2"], warning: false }));
let topicMeta: Record<string, unknown> | null = null;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/community-admin/community-admin-guards", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireCommunityAdmin: async () =>
      gateOk
        ? { ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb }
        : { ok: false, response: NextResponse.json({ ok: false, error: "forbidden_permission" }, { status: 403 }) },
  };
});
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunityContentModerated: (...a: unknown[]) => notifyContent(...a),
  notifyCommunityPostPinned: async () => undefined,
  notifyCommunityPromotionEnded: async () => undefined,
  notifyCommunityReportProcessed: async () => undefined,
}));
vi.mock("@/lib/admin/community-admin/resolve-target-reports.server", () => ({
  resolveOpenReportsForTargets: (...a: unknown[]) => resolveReports(...a),
  closeOpenReportsAfterPostRemoval: async (sb: unknown, req: unknown, i: { postId: string; action: string; actorId: string; reason: string | null }) => {
    const c = (await resolveReports(sb, req, { targetType: "post", targetIds: [i.postId], action: i.action, actorId: i.actorId, reason: i.reason ?? "" })) as { closedIds: string[]; warning: boolean };
    return { closedReportIds: c.closedIds, reportCloseWarning: c.warning };
  },
}));
vi.mock("@/lib/points/community-point-bridge", () => ({
  applyCommunityPointReclaimOnPostAdminRemove: async () => undefined,
}));
vi.mock("@/lib/community-feed/philife-neighborhood-section", () => ({
  getPhilifeNeighborhoodSectionSlugServer: async () => "philife",
}));
vi.mock("@/lib/community-feed/queries", () => ({
  resolveTopicMeta: async () => topicMeta,
}));
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "",
}));
vi.mock("@/lib/neighborhood/lgu-location.server", () => ({
  parseLguLocationKey: (key: string) => key.match(/^lgu:(\d{10}):?$/)?.[1] ?? null,
  ensureLguLocationId: async (_sb: unknown, id: string) => `loc-${id}`,
}));
/** 공개 단계 시 이름 — 주소 단일 정의 2단계 (글 시 코드 → formatAddress public) */
vi.mock("@/lib/community/community-post-public-region", () => ({
  communityPublicCityFromLguId: (id: string | null | undefined) => (id === "0722170000" ? "Cebu City" : null),
}));

import { PATCH as postPatch } from "@/app/api/admin/community/engine/posts/[postId]/route";
import { POST as createPost } from "@/app/api/admin/community/engine/posts/create/route";
import { PATCH as noticePatch } from "@/app/api/admin/community/notices/[postId]/route";
import { POST as pinOrder } from "@/app/api/admin/community/notices/pin-order/route";
import { POST as noticeCreate } from "@/app/api/admin/community/notices/route";
import { PATCH as pinEdit } from "@/app/api/admin/community/engine/posts/[postId]/pin/route";
import { GET as revisionsGet } from "@/app/api/admin/community/engine/posts/[postId]/revisions/route";

const LOADED = "2026-12-01T01:00:00.123456+00:00";
const IMG = (n: string) => `https://proj.supabase.co/storage/v1/object/public/post-images/admin-1/community/${n}.webp`;
const memberPost = {
  id: "post-1",
  user_id: "author-1",
  origin_kind: "member",
  status: "active",
  is_reported: false,
  title: "제목",
  content: "본문",
  content_blocks: null,
  images: [IMG("a"), IMG("b")],
  thumbnail_url: null,
  topic_id: "topic-1",
  topic_slug: "free",
  location_id: "loc-old",
  region_label: "Manila",
  is_question: false,
  is_notice: false,
  pinned_at: null,
  updated_at: LOADED,
};

function patchPost(body: Record<string, unknown>) {
  return postPatch(jsonRequest("https://x.test/api/admin/community/engine/posts/post-1", "PATCH", body) as never, {
    params: Promise.resolve({ postId: "post-1" }),
  });
}

function postHandler(before: Record<string, unknown>, opts: { topicAllowQuestion?: boolean } = {}) {
  return (c: FakeCall): FakeResult => {
    if (c.table === "community_posts" && c.op === "select") return { data: before, error: null };
    if (c.table === "community_posts" && c.op === "update") {
      return { data: { ...before, ...(c.values as object), updated_at: "2026-12-01T02:00:00.000001+00:00" }, error: null };
    }
    if (c.table === "community_topics") return { data: { allow_question: opts.topicAllowQuestion === true }, error: null };
    if (c.table === "point_promotion_orders") return { data: [], error: null };
    return { data: null, error: null };
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  fake.rpcCalls.length = 0;
  gateOk = true;
  topicMeta = null;
  handler = () => ({ data: null, error: null });
  rpcHandler = () => ({ data: null, error: null });
});

describe("게시글 상세 PATCH — 사진·동네·질문 표시·서식 (C2·C3)", () => {
  it("권한 없음 403 — 아무것도 바꾸지 않음", async () => {
    gateOk = false;
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("b"), IMG("a")], reason: "순서" });
    expect(res.status).toBe(403);
    expect(fake.calls.length).toBe(0);
  });

  it("409 — 화면이 읽은 버전과 다르면 바꾸지 않음", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: "2026-11-30T00:00:00Z", images: [IMG("b"), IMG("a")], reason: "순서" });
    expect(res.status).toBe(409);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("사진 순서 변경 = 사유 필수 400", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("b"), IMG("a")] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("reason_required");
  });

  it("사진 순서·추가 저장 → images 순서 그대로 + community_post_images 행 다시 쓰기 + 작성자 알림(edited)", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("b"), IMG("a"), IMG("c")], reason: "사진 정리" });
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.table === "community_posts" && c.op === "update")!;
    expect((upd.values as { images: string[] }).images).toEqual([IMG("b"), IMG("a"), IMG("c")]);
    const ins = fake.calls.find((c) => c.table === "community_post_images" && c.op === "insert")!;
    expect((ins.values as Array<{ image_url: string; sort_order: number }>).map((r) => [r.image_url, r.sort_order])).toEqual([
      [IMG("b"), 0],
      [IMG("a"), 1],
      [IMG("c"), 2],
    ]);
    expect(notifyContent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "edited", reason: "사진 정리" }));
  });

  it("DIBAY 저장소가 아닌 새 사진 주소 400 image_not_allowed", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("a"), "https://evil.example/x.jpg"], reason: "사진" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("image_not_allowed");
  });

  it("31장 400 too_many_images (조용히 자르지 않음)", async () => {
    handler = postHandler(memberPost);
    const many = Array.from({ length: 31 }, (_, i) => IMG(`n${i}`));
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: many, reason: "사진" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("too_many_images");
  });

  it("동네 변경 → 회원 글과 같은 LGU 저장값(location_id·region_label)", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, locationLguId: "0722170000", reason: "동네 정정" });
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.table === "community_posts" && c.op === "update")!;
    expect(upd.values).toMatchObject({
      location_id: "loc-0722170000",
      region_label: "Cebu City",
      region_lgu_id: "0722170000",
      last_edited_role: "admin",
    });
  });

  it("없는 동네 400 location_invalid", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, locationLguId: "9999999999", reason: "동네" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("location_invalid");
  });

  it("주제 범위로 고정 중인 글의 주제 변경 409 topic_pinned — 아무것도 바꾸지 않음", async () => {
    handler = postHandler({ ...memberPost, pin_scope: "topic", pinned_at: "2026-11-30T00:00:00Z", pinned_until: null });
    const res = await patchPost({ expectedUpdatedAt: LOADED, topicId: "topic-other", topicSlug: "other", reason: "주제 이동" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("topic_pinned");
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("질문 허용이 아닌 주제에서 질문 표시 400 question_not_allowed", async () => {
    handler = postHandler(memberPost, { topicAllowQuestion: false });
    const res = await patchPost({ expectedUpdatedAt: LOADED, isQuestion: true, reason: "질문" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("question_not_allowed");
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("질문 허용 주제면 is_question 저장", async () => {
    handler = postHandler(memberPost, { topicAllowQuestion: true });
    const res = await patchPost({ expectedUpdatedAt: LOADED, isQuestion: true, reason: "질문 글" });
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.table === "community_posts" && c.op === "update")!;
    expect((upd.values as { is_question: boolean }).is_question).toBe(true);
  });

  it("서식 글(C3): 블록으로 저장하면 서식이 남는다 — 평문 저장처럼 content_blocks=null 로 풀지 않음", async () => {
    const rich = [
      { t: "h", level: 2, text: "제목줄" },
      { t: "p", text: "굵게", runs: [{ text: "굵게", b: true }] },
    ];
    handler = postHandler({ ...memberPost, content: "제목줄\n\n굵게", content_blocks: rich });
    const edited = [
      { t: "h", level: 2, text: "제목줄" },
      { t: "p", text: "굵게 고침", runs: [{ text: "굵게", b: true }, { text: " 고침" }] },
    ];
    const res = await patchPost({ expectedUpdatedAt: LOADED, contentBlocks: edited, reason: "오탈자" });
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.table === "community_posts" && c.op === "update")!;
    const v = upd.values as { content: string; content_blocks: unknown };
    expect(v.content).toBe("제목줄\n\n굵게 고침");
    expect(v.content_blocks).toEqual(edited);
  });
});

describe("게시글 상세 숨기기·삭제 → 열린 신고 함께 종결 (C5)", () => {
  it("숨기기 성공 → resolveOpenReportsForTargets(post, hide) + 응답 closedReportIds", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, status: "hidden", reason: "광고성 글" });
    expect(res.status).toBe(200);
    expect(resolveReports).toHaveBeenCalledWith(fake.sb, expect.anything(), {
      targetType: "post",
      targetIds: ["post-1"],
      action: "hide",
      actorId: "admin-1",
      reason: "광고성 글",
    });
    const json = (await res.json()) as { closedReportIds: string[]; reportCloseWarning: boolean };
    expect(json.closedReportIds).toEqual(["rep-1", "rep-2"]);
    expect(json.reportCloseWarning).toBe(false);
  });

  it("삭제 → action delete · 종결 실패는 경고 플래그만 (조치는 성공)", async () => {
    handler = postHandler(memberPost);
    resolveReports.mockResolvedValueOnce({ closedIds: [], warning: true });
    const res = await patchPost({ expectedUpdatedAt: LOADED, status: "deleted", reason: "스팸" });
    expect(res.status).toBe(200);
    expect(resolveReports).toHaveBeenCalledWith(fake.sb, expect.anything(), expect.objectContaining({ action: "delete" }));
    expect(((await res.json()) as { reportCloseWarning: boolean }).reportCloseWarning).toBe(true);
  });

  it("조치가 실패(409)하면 신고를 닫지 않는다", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: "2026-11-30T00:00:00Z", status: "hidden", reason: "광고" });
    expect(res.status).toBe(409);
    expect(resolveReports).not.toHaveBeenCalled();
  });

  it("본문 수정만 하면 신고 종결을 부르지 않는다", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, title: "새 제목", reason: "제목 정정" });
    expect(res.status).toBe(200);
    expect(resolveReports).not.toHaveBeenCalled();
  });
});

describe("관리자 글 쓰기 POST /engine/posts/create (C1)", () => {
  const TOPIC = { id: "topic-1", is_feed_sort: false, allow_question: true, feed_list_skin: "default" };
  function createHandler(opts: { imageInsertError?: boolean } = {}) {
    return (c: FakeCall): FakeResult => {
      if (c.table === "community_sections") return { data: { id: "sec-1", slug: "philife" }, error: null };
      if (c.table === "community_posts" && c.op === "insert") return { data: { id: "new-1", ...(c.values as object) }, error: null };
      if (c.table === "community_post_images" && c.op === "insert") {
        return { data: null, error: opts.imageInsertError ? { message: "x" } : null };
      }
      return { data: null, error: null };
    };
  }
  function call(body: Record<string, unknown>) {
    return createPost(jsonRequest("https://x.test/api/admin/community/engine/posts/create", "POST", body) as never);
  }
  const base = { title: "운영 안내", content: "본문입니다", topicId: "topic-1", topicSlug: "free" };

  it("권한 없음 403", async () => {
    gateOk = false;
    const res = await call(base);
    expect(res.status).toBe(403);
    expect(fake.calls.length).toBe(0);
  });

  it("제목 없음 400 title_required · 주제 없음 400 topic_required", async () => {
    let res = await call({ ...base, title: " " });
    expect(((await res.json()) as { error: string }).error).toBe("title_required");
    res = await call({ ...base, topicId: "" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("topic_required");
  });

  it("질문 허용이 아닌 주제에 질문 표시 400", async () => {
    topicMeta = { ...TOPIC, allow_question: false };
    handler = createHandler();
    const res = await call({ ...base, isQuestion: true });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("question_not_allowed");
    expect(fake.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("성공 201 — 운영팀 작성자·회원 글과 같은 피드 칸·사진 행·동네·공지·고정", async () => {
    topicMeta = TOPIC;
    handler = createHandler();
    rpcHandler = () => ({ data: { ok: true, limit: 3, count: 1 }, error: null });
    const res = await call({
      ...base,
      images: [IMG("a"), IMG("b")],
      locationLguId: "0722170000",
      isQuestion: true,
      isNotice: true,
      endsAt: "2026-12-10T00:00:00.000Z",
      pin: { scope: "feed", until: null },
    });
    expect(res.status).toBe(201);
    const ins = fake.calls.find((c) => c.table === "community_posts" && c.op === "insert")!;
    expect(ins.values).toMatchObject({
      user_id: "admin-1",
      origin_kind: "admin",
      section_id: "sec-1",
      section_slug: "philife",
      topic_id: "topic-1",
      topic_slug: "free",
      status: "active",
      is_sample_data: false,
      is_question: true,
      is_notice: true,
      notice_ends_at: "2026-12-10T00:00:00.000Z",
      location_id: "loc-0722170000",
      region_label: "Cebu City",
      region_lgu_id: "0722170000",
      images: [IMG("a"), IMG("b")],
    });
    const imgRows = fake.calls.find((c) => c.table === "community_post_images" && c.op === "insert")!;
    expect((imgRows.values as unknown[]).length).toBe(2);
    expect(fake.rpcCalls[0]).toMatchObject({ fn: "admin_set_community_post_pin", args: { p_post_id: "new-1", p_scope: "feed" } });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "community_notice.create" }));
  });

  it("일반 글(공지 아님) — is_notice=false · 감사 community_post.create", async () => {
    topicMeta = TOPIC;
    handler = createHandler();
    const res = await call(base);
    expect(res.status).toBe(201);
    const ins = fake.calls.find((c) => c.table === "community_posts" && c.op === "insert")!;
    expect((ins.values as { is_notice: boolean; notice_starts_at: unknown }).is_notice).toBe(false);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "community_post.create" }));
  });

  it("사진 행 저장 실패 → 글을 지우고 500 image_save_failed", async () => {
    topicMeta = TOPIC;
    handler = createHandler({ imageInsertError: true });
    const res = await call({ ...base, images: [IMG("a")] });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("image_save_failed");
    const del = fake.calls.find((c) => c.table === "community_posts" && c.op === "delete")!;
    expect(filterValue(del, "eq", "id")).toBe("new-1");
  });
});

describe("공지 PATCH — 공지로 올리기 · 고정 범위/마감 변경 (C8)", () => {
  function call(body: Record<string, unknown>) {
    return noticePatch(jsonRequest("https://x.test/api/admin/community/notices/post-1", "PATCH", body) as never, {
      params: Promise.resolve({ postId: "post-1" }),
    });
  }

  it("권한 없음 403", async () => {
    gateOk = false;
    const res = await call({ action: "start", expectedUpdatedAt: LOADED });
    expect(res.status).toBe(403);
  });

  it("공지로 올리기 — 409 (다른 관리자 선처리) · 성공 시 is_notice + 기간", async () => {
    handler = (c) =>
      c.op === "select" ? { data: memberPost, error: null } : { data: { ...memberPost, ...(c.values as object) }, error: null };
    let res = await call({ action: "start", expectedUpdatedAt: "2026-11-30T00:00:00Z" });
    expect(res.status).toBe(409);
    res = await call({ action: "start", expectedUpdatedAt: LOADED, endsAt: "2026-12-20T00:00:00.000Z" });
    expect(res.status).toBe(200);
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(upd.values).toMatchObject({ is_notice: true, notice_starts_at: null, notice_ends_at: "2026-12-20T00:00:00.000Z" });
    expect(filterValue(upd, "eq", "updated_at")).toBe(LOADED);
  });

  it("이미 게시 중인 공지는 400 already_notice", async () => {
    handler = () => ({ data: { ...memberPost, is_notice: true, notice_ends_at: null }, error: null });
    const res = await call({ action: "start", expectedUpdatedAt: LOADED });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("already_notice");
  });

  it("고정만 변경 — 409 CAS · 성공 시 고정 DB 함수(지금 순서 유지)", async () => {
    const notice = {
      ...memberPost,
      is_notice: true,
      pinned_at: "2026-12-01T00:00:00Z",
      pinned_until: null,
      pin_scope: "feed",
      pin_rank: 2,
    };
    handler = () => ({ data: notice, error: null });
    rpcHandler = () => ({ data: { ok: true, limit: 3, count: 2 }, error: null });
    let res = await call({ expectedUpdatedAt: "2026-11-30T00:00:00Z", pin: { scope: "feed", until: "2026-12-31T00:00:00.000Z" } });
    expect(res.status).toBe(409);
    expect(fake.rpcCalls.length).toBe(0);
    res = await call({ expectedUpdatedAt: LOADED, pin: { scope: "feed", until: "2026-12-31T00:00:00.000Z" } });
    expect(res.status).toBe(200);
    expect(fake.rpcCalls[0]).toMatchObject({
      fn: "admin_set_community_post_pin_checked",
      args: { p_post_id: "post-1", p_scope: "feed", p_until: "2026-12-31T00:00:00.000Z", p_rank: 2, p_expected_updated_at: LOADED },
    });
    expect(((await res.json()) as { pin: { ok: boolean } }).pin.ok).toBe(true);
  });

  it("잘못된 고정 범위 400 invalid_scope", async () => {
    const res = await call({ expectedUpdatedAt: LOADED, pin: { scope: "all" } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_scope");
  });
});

describe("고정 순서 POST /notices/pin-order (C8 · 서버 1회 저장)", () => {
  function call(body: Record<string, unknown>) {
    return pinOrder(jsonRequest("https://x.test/api/admin/community/notices/pin-order", "POST", body) as never);
  }

  it("권한 없음 403", async () => {
    gateOk = false;
    const res = await call({ scope: "feed", ids: ["a", "b"] });
    expect(res.status).toBe(403);
  });

  it("잘못된 범위 400 · 주제 범위에 주제 없음 400", async () => {
    let res = await call({ scope: "all", ids: ["a"] });
    expect(res.status).toBe(400);
    res = await call({ scope: "topic", ids: ["a"] });
    expect(((await res.json()) as { error: string }).error).toBe("topic_required");
  });

  it("DB 함수가 묶음이 다르다고 하면 409 stale (앱은 직접 UPDATE 하지 않음)", async () => {
    handler = (c) => (c.op === "select" ? { data: [{ id: "a", pin_rank: 0 }, { id: "c", pin_rank: 1 }], error: null } : { data: null, error: null });
    rpcHandler = (c) => (c.fn === "admin_set_community_pin_order" ? { data: { ok: false, error: "stale", current_ids: ["a", "c"] }, error: null } : { data: null, error: null });
    const res = await call({ scope: "feed", ids: ["a", "b"] });
    expect(res.status).toBe(409);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("성공 — DB 함수 한 번(받은 순서 그대로) · 바뀐 글만 감사", async () => {
    handler = (c) =>
      c.op === "select"
        ? { data: [{ id: "a", pin_rank: 0 }, { id: "b", pin_rank: 1 }, { id: "c", pin_rank: 2 }], error: null }
        : { data: null, error: null };
    const seen: Array<{ fn: string; args: Record<string, unknown> }> = [];
    rpcHandler = (c) => {
      seen.push(c);
      return c.fn === "admin_set_community_pin_order" ? { data: { ok: true, count: 3 }, error: null } : { data: null, error: null };
    };
    const res = await call({ scope: "feed", ids: ["c", "a", "b"] });
    expect(res.status).toBe(200);
    const pin = seen.filter((c) => c.fn === "admin_set_community_pin_order");
    expect(pin).toHaveLength(1);
    expect(pin[0]!.args).toEqual({ p_scope: "feed", p_topic_id: null, p_ids: ["c", "a", "b"] });
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
    expect(((await res.json()) as { changed: string[] }).changed).toEqual(["c", "a", "b"]);
  });

  it("DB 함수가 없으면 503 (적용 전 — 일부만 바뀌는 저장 안 함)", async () => {
    handler = (c) => (c.op === "select" ? { data: [{ id: "a", pin_rank: 0 }], error: null } : { data: null, error: null });
    rpcHandler = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.admin_set_community_pin_order" } });
    const res = await call({ scope: "feed", ids: ["a"] });
    expect(res.status).toBe(503);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });
});

/* ───────── 3단계 재감사 정정 (실패 재현) ───────── */

const PINNED_NOTICE = {
  ...memberPost,
  is_notice: true,
  pinned_at: "2026-12-01T00:00:00Z",
  pinned_until: null,
  pin_scope: "feed",
  pin_rank: 1,
};
/** 고정 한도 세기 = neq(id) 가 걸린 head count 조회 */
const isPinCount = (c: FakeCall) => c.table === "community_posts" && c.op === "select" && c.filters.some(([k, col]) => k === "neq" && col === "id");

describe("재감사 5 — 공지 PATCH 고정 변경은 본문 저장 전에 검증 (반만 저장 금지) · 해제는 읽은 버전 조건부", () => {
  function call(body: Record<string, unknown>) {
    return noticePatch(jsonRequest("https://x.test/api/admin/community/notices/post-1", "PATCH", body) as never, {
      params: Promise.resolve({ postId: "post-1" }),
    });
  }

  it("본문 수정 + 주제 범위 고정(한도 초과) → 409 pin_limit, 본문도 저장하지 않음", async () => {
    handler = (c) => {
      if (isPinCount(c)) return { data: null, error: null, count: 2 };
      if (c.op === "select") return { data: { ...PINNED_NOTICE }, error: null };
      return { data: { ...PINNED_NOTICE, ...(c.values as object) }, error: null };
    };
    const res = await call({ expectedUpdatedAt: LOADED, title: "새 제목", pin: { scope: "topic", until: null } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("pin_limit");
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("숨기기 + 고정 → 409 not_active, 아무것도 저장하지 않음", async () => {
    handler = (c) => (c.op === "select" ? { data: { ...PINNED_NOTICE }, error: null, count: 0 } : { data: null, error: null });
    const res = await call({ expectedUpdatedAt: LOADED, status: "hidden", reason: "광고", pin: { scope: "topic", until: null } });
    expect(res.status).toBe(409);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("지난 마감 → 400 invalid_until, 아무것도 저장하지 않음", async () => {
    handler = (c) => (c.op === "select" ? { data: { ...PINNED_NOTICE }, error: null } : { data: null, error: null });
    const res = await call({ expectedUpdatedAt: LOADED, title: "새 제목", pin: { scope: "topic", until: "2020-01-01T00:00:00Z" } });
    expect(res.status).toBe(400);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("해제(pin:null) = 읽은 updated_at 조건 UPDATE · 0행이면 409 stale", async () => {
    handler = (c) => (c.op === "select" ? { data: { ...PINNED_NOTICE }, error: null } : { data: null, error: null });
    const res = await call({ expectedUpdatedAt: LOADED, pin: null });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(filterValue(upd, "eq", "updated_at")).toBe(LOADED);
    expect((upd.values as { pinned_at: unknown; updated_at: unknown }).pinned_at).toBeNull();
    expect(typeof (upd.values as { updated_at: unknown }).updated_at).toBe("string");
  });

  it("고정 함수가 버전이 다르다고 하면(stale) 200 이 아니라 409 — 고정만 바꾸는 요청", async () => {
    handler = (c) => (c.op === "select" ? { data: { ...PINNED_NOTICE }, error: null, count: 0 } : { data: null, error: null });
    rpcHandler = () => ({ data: { ok: false, error: "stale" }, error: null });
    const res = await call({ expectedUpdatedAt: LOADED, pin: { scope: "topic", until: null } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("stale");
  });

  it("함수 적용 전(PGRST202) — 버전 확인 뒤 기존 고정 함수로 폴백", async () => {
    handler = (c) => (c.op === "select" ? { data: { ...PINNED_NOTICE }, error: null, count: 0 } : { data: null, error: null });
    rpcHandler = (r) =>
      r.fn === "admin_set_community_post_pin_checked"
        ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
        : { data: { ok: true, limit: 2, count: 1 }, error: null };
    const res = await call({ expectedUpdatedAt: LOADED, pin: { scope: "topic", until: null } });
    expect(res.status).toBe(200);
    expect(fake.rpcCalls.map((r) => r.fn)).toEqual(["admin_set_community_post_pin_checked", "admin_set_community_post_pin"]);
  });
});

describe("재감사 4 — 공지 화면에서 숨김·삭제해도 열린 신고 종결", () => {
  function call(body: Record<string, unknown>) {
    return noticePatch(jsonRequest("https://x.test/api/admin/community/notices/post-1", "PATCH", body) as never, {
      params: Promise.resolve({ postId: "post-1" }),
    });
  }
  it("「공지 종료 + 글 숨기기」 → 신고 종결(hide) · 응답 closedReportIds", async () => {
    handler = (c) =>
      c.op === "select"
        ? { data: { ...PINNED_NOTICE }, error: null }
        : { data: { ...PINNED_NOTICE, ...(c.values as object) }, error: null };
    const res = await call({ action: "end", expectedUpdatedAt: LOADED, alsoHide: true, reason: "광고성" });
    expect(res.status).toBe(200);
    expect(resolveReports).toHaveBeenCalledWith(fake.sb, expect.anything(), expect.objectContaining({ targetIds: ["post-1"], action: "hide", reason: "광고성" }));
    expect(((await res.json()) as { closedReportIds: string[] }).closedReportIds).toEqual(["rep-1", "rep-2"]);
  });
  it("공지 종료만(숨기지 않음) → 신고 종결 안 함", async () => {
    handler = (c) =>
      c.op === "select"
        ? { data: { ...PINNED_NOTICE }, error: null }
        : { data: { ...PINNED_NOTICE, ...(c.values as object) }, error: null };
    await call({ action: "end", expectedUpdatedAt: LOADED });
    expect(resolveReports).not.toHaveBeenCalled();
  });
  it("공지 PATCH status=deleted → 신고 종결(delete)", async () => {
    handler = postHandler({ ...memberPost, is_notice: true });
    const res = await call({ expectedUpdatedAt: LOADED, status: "deleted", reason: "스팸" });
    expect(res.status).toBe(200);
    expect(resolveReports).toHaveBeenCalledWith(fake.sb, expect.anything(), expect.objectContaining({ action: "delete" }));
  });
});

describe("재감사 13 — 게시글 상세 「고정 수정」 PATCH …/pin (공지 편집기와 같은 함수)", () => {
  function call(body: Record<string, unknown>) {
    return pinEdit(jsonRequest("https://x.test/api/admin/community/engine/posts/post-1/pin", "PATCH", body) as never, {
      params: Promise.resolve({ postId: "post-1" }),
    });
  }
  const pinned = { ...memberPost, pinned_at: "2026-12-01T00:00:00Z", pinned_until: null, pin_scope: "feed", pin_rank: 2 };

  it("권한 없음 403", async () => {
    gateOk = false;
    expect((await call({ scope: "topic", expectedUpdatedAt: LOADED })).status).toBe(403);
  });
  it("화면 버전과 다르면 409 stale — 고정 함수 안 부름", async () => {
    handler = (c) => (c.op === "select" ? { data: pinned, error: null } : { data: null, error: null });
    const res = await call({ scope: "topic", expectedUpdatedAt: "2026-11-30T00:00:00Z" });
    expect(res.status).toBe(409);
    expect(fake.rpcCalls).toHaveLength(0);
  });
  it("고정 안 된 글 400 not_pinned", async () => {
    handler = (c) => (c.op === "select" ? { data: memberPost, error: null } : { data: null, error: null });
    const res = await call({ scope: "topic", expectedUpdatedAt: LOADED });
    expect(((await res.json()) as { error: string }).error).toBe("not_pinned");
  });
  it("범위 한도 초과 409 pin_limit (저장 전 검증)", async () => {
    handler = (c) => (isPinCount(c) ? { data: null, error: null, count: 2 } : c.op === "select" ? { data: pinned, error: null } : { data: null, error: null });
    const res = await call({ scope: "topic", expectedUpdatedAt: LOADED });
    expect(res.status).toBe(409);
    expect(fake.rpcCalls).toHaveLength(0);
  });
  it("같은 범위 마감 변경 → 버전 확인 고정 함수 · 순서 유지", async () => {
    handler = (c) => (isPinCount(c) ? { data: null, error: null, count: 1 } : c.op === "select" ? { data: pinned, error: null } : { data: null, error: null });
    rpcHandler = () => ({ data: { ok: true, limit: 3, count: 2, updated_at: "2026-12-02T00:00:00Z" }, error: null });
    const res = await call({ scope: "feed", until: "2026-12-31T00:00:00.000Z", expectedUpdatedAt: LOADED });
    expect(res.status).toBe(200);
    expect(fake.rpcCalls[0]).toMatchObject({
      fn: "admin_set_community_post_pin_checked",
      args: { p_scope: "feed", p_until: "2026-12-31T00:00:00.000Z", p_rank: 2, p_expected_updated_at: LOADED },
    });
    expect(audit).toHaveBeenCalledWith(fake.sb, expect.anything(), expect.objectContaining({ action: "community_post.pin" }));
  });
});

describe("재감사 8 — 상세 수정 사진 표 맞추기 실패는 결과 경고", () => {
  it("community_post_images 쓰기 실패 → 200 + imageRowsWarning", async () => {
    const base = postHandler(memberPost);
    handler = (c) => (c.table === "community_post_images" && c.op === "insert" ? { data: null, error: { message: "x" } } : base(c));
    const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("b"), IMG("a")], reason: "순서" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { imageRowsWarning?: boolean }).imageRowsWarning).toBe(true);
  });
});

describe("재감사 7 — 본문 안 사진도 같은 검사·images 에 합침", () => {
  const TOPIC = { id: "topic-1", is_feed_sort: false, allow_question: true, feed_list_skin: "default" };
  const createHandler = (c: FakeCall): FakeResult => {
    if (c.table === "community_sections") return { data: { id: "sec-1", slug: "philife" }, error: null };
    if (c.table === "community_posts" && c.op === "insert") return { data: { id: "new-1", ...(c.values as object) }, error: null };
    return { data: null, error: null };
  };
  const create = (body: Record<string, unknown>) =>
    createPost(jsonRequest("https://x.test/api/admin/community/engine/posts/create", "POST", body) as never);

  it("글 쓰기: 본문 사진이 images 맨 앞에 합쳐지고 사진 행도 같은 순서", async () => {
    topicMeta = TOPIC;
    handler = createHandler;
    const res = await create({ title: "t", content: `첫 줄\n\n![](${IMG("body")})`, topicId: "topic-1", topicSlug: "free", images: [IMG("att")] });
    expect(res.status).toBe(201);
    const ins = fake.calls.find((c) => c.table === "community_posts" && c.op === "insert")!;
    expect((ins.values as { images: string[] }).images).toEqual([IMG("body"), IMG("att")]);
    const rowsIns = fake.calls.find((c) => c.table === "community_post_images" && c.op === "insert")!;
    expect((rowsIns.values as Array<{ image_url: string }>).map((r) => r.image_url)).toEqual([IMG("body"), IMG("att")]);
  });

  it("글 쓰기: 본문의 외부 사진 주소 → 400 image_not_allowed, 저장 안 함", async () => {
    topicMeta = TOPIC;
    handler = createHandler;
    const res = await create({ title: "t", content: "![](https://evil.example/x.png)", topicId: "topic-1", topicSlug: "free" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("image_not_allowed");
    expect(fake.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("상세 수정: 평문 본문에 외부 사진을 넣으면 400 image_not_allowed", async () => {
    handler = postHandler(memberPost);
    const res = await patchPost({ expectedUpdatedAt: LOADED, content: "본문\n\n![](https://evil.example/x.png)", reason: "정정" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("image_not_allowed");
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
  });

  it("호스트 검사: NEXT_PUBLIC_SUPABASE_URL 과 다른 호스트의 post-images 경로도 거절", async () => {
    const prev = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
    try {
      handler = postHandler(memberPost);
      const fake2 = "https://evil.example/storage/v1/object/public/post-images/admin-1/community/x.webp";
      const res = await patchPost({ expectedUpdatedAt: LOADED, images: [IMG("a"), IMG("b"), fake2], reason: "추가" });
      expect(((await res.json()) as { error: string }).error).toBe("image_not_allowed");
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prev;
    }
  });
});

describe("재감사 11 — 공지 고정 사유 기본값은 언어 무관 코드값", () => {
  it("사유 없이 공지+고정 작성 → 고정 함수 p_reason = notice_pin", async () => {
    topicMeta = { id: "topic-1", is_feed_sort: false, allow_question: true };
    handler = (c) => {
      if (c.table === "community_sections") return { data: { id: "sec-1", slug: "philife" }, error: null };
      if (c.table === "community_posts" && c.op === "insert") return { data: { id: "new-1", ...(c.values as object) }, error: null };
      return { data: null, error: null };
    };
    rpcHandler = () => ({ data: { ok: true, limit: 3, count: 1 }, error: null });
    const res = await noticeCreate(
      jsonRequest("https://x.test/api/admin/community/notices", "POST", { title: "t", content: "c", topicId: "topic-1", topicSlug: "free", pin: { scope: "feed" } }) as never
    );
    expect(res.status).toBe(201);
    expect(fake.rpcCalls[0]!.args.p_reason).toBe("notice_pin");
  });
});

describe("재감사 2 — 수정 이력에 사진·동네·질문 표시 칸 (마이그레이션 전엔 기존 칸으로)", () => {
  const get = () =>
    revisionsGet(new NextRequest("https://x.test/api/admin/community/engine/posts/post-1/revisions") as never, {
      params: Promise.resolve({ postId: "post-1" }),
    });
  it("칸이 있으면 images·location_id·region_label·is_question 을 읽고 fieldsReady=true", async () => {
    handler = (c) =>
      c.table === "community_post_revisions"
        ? { data: [{ id: "r1", editor_id: null, images: [IMG("a")], region_label: "Manila", is_question: true }], error: null }
        : { data: [], error: null };
    const res = await get();
    const j = (await res.json()) as { fieldsReady: boolean; revisions: Array<{ images: string[] }> };
    expect(j.fieldsReady).toBe(true);
    expect(j.revisions[0]!.images).toEqual([IMG("a")]);
    const sel = fake.calls.find((c) => c.table === "community_post_revisions")!;
    expect(sel.selectCols).toContain("images, location_id, region_label, is_question");
  });
  it("칸이 없으면(42703) 기존 칸으로 다시 읽고 fieldsReady=false", async () => {
    let n = 0;
    handler = (c) => {
      if (c.table !== "community_post_revisions") return { data: [], error: null };
      n += 1;
      return n === 1 ? { data: null, error: { code: "42703", message: "column community_post_revisions.images does not exist" } } : { data: [{ id: "r1" }], error: null };
    };
    const res = await get();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { fieldsReady: boolean }).fieldsReady).toBe(false);
    const sels = fake.calls.filter((c) => c.table === "community_post_revisions");
    expect(sels).toHaveLength(2);
    expect(sels[1]!.selectCols).not.toContain("images");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCommunitySupabase,
  filterValue,
  jsonRequest,
  type FakeCall,
  type FakeResult,
} from "./fake-community-supabase";

/**
 * 정보 공유 어드민 6단계 — 앱 연동 F1~F7 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-6 · 시안 §4-11).
 * 각 결함은 실패를 재현하는 동작 시험으로 확인한다(조건이 깨지면 시험 실패). 소스 문자열 확인은 「구조 확인」으로 따로 둔다.
 */

const revalidateTag = vi.fn();
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidateTag: (...a: unknown[]) => revalidateTag(...a),
  revalidatePath: (...a: unknown[]) => revalidatePath(...a),
  unstable_cache: (fn: unknown) => fn,
}));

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

const sharedOps = vi.fn<() => Promise<{ data: { value_json: unknown; updated_at: string | null } | null; error: null }>>();
const isRouteAdmin = vi.fn<() => Promise<boolean>>();
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: () => isRouteAdmin() }));

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const SEEN = "2026-12-03T01:00:00.000000+00:00";

beforeEach(() => {
  fake.calls.length = 0;
  audit.mockClear();
  revalidateTag.mockReset();
  revalidatePath.mockReset();
  handler = () => ({ data: null, error: null });
});

describe("F1 질문 허용 — 앱 글쓰기는 주제 스위치로만 질문 글 판정", () => {
  it("주제 해석이 allow_question 을 그대로 돌려준다 (slug 와 무관)", async () => {
    const { resolveTopicForNeighborhoodCategory } = await import("@/lib/neighborhood/resolve-topic-for-category");
    handler = (c) =>
      c.table === "community_topics"
        ? { data: { id: "t-q", slug: "question", is_feed_sort: false, allow_question: true }, error: null }
        : { data: null, error: null };
    expect(await resolveTopicForNeighborhoodCategory(fake.sb as never, "question", { sectionId: "s1" })).toEqual({
      topicId: "t-q",
      topicSlug: "question",
      allowQuestion: true,
    });
    // 데이터 정리 뒤(질문 허용 = slug question 만) 다른 주제는 꺼짐 → 질문 글 아님
    handler = (c) =>
      c.table === "community_topics"
        ? { data: { id: "t-f", slug: "free", is_feed_sort: false, allow_question: false }, error: null }
        : { data: null, error: null };
    expect((await resolveTopicForNeighborhoodCategory(fake.sb as never, "free", { sectionId: "s1" }))?.allowQuestion).toBe(false);
    // 칸이 비어 있으면(null) 꺼짐
    handler = (c) =>
      c.table === "community_topics"
        ? { data: { id: "t-n", slug: "news", is_feed_sort: false, allow_question: null }, error: null }
        : { data: null, error: null };
    expect((await resolveTopicForNeighborhoodCategory(fake.sb as never, "news", { sectionId: "s1" }))?.allowQuestion).toBe(false);
    const sel = fake.calls.find((c) => c.table === "community_topics");
    expect(sel?.selectCols).toContain("allow_question");
  });

  it("어드민 주제 추가: 질문 허용을 보내지 않으면 꺼짐으로 저장 (예전: 무조건 켜짐)", async () => {
    handler = (c) =>
      c.table === "community_topics" && c.op === "insert"
        ? { data: { id: "t-new", ...(c.values as object) }, error: null }
        : { data: null, error: null };
    const { POST } = await import("@/app/api/admin/community/topics/route");
    const res = await POST(
      jsonRequest("http://x/api/admin/community/topics", "POST", {
        section_id: "s1",
        name: "골프",
        name_en: "Golf",
        slug: "golf",
      }) as never
    );
    expect(res.status).toBe(200);
    const ins = fake.calls.find((c) => c.table === "community_topics" && c.op === "insert");
    expect((ins?.values as { allow_question?: boolean }).allow_question).toBe(false);
    const j = (await res.json()) as { app_cache?: string };
    expect(j.app_cache).toBe("cleared");
  });

  it("구조 확인: 글쓰기 API 는 slug 비교 없이 topicMeta.allowQuestion · 어드민 추가 폼 기본 꺼짐", () => {
    const route = read("app/api/community/neighborhood-posts/route.ts");
    expect(route).toContain("is_question: topicMeta.allowQuestion");
    expect(route).toContain("isQuestion: topicMeta.allowQuestion");
    expect(route).not.toMatch(/=== "question"/);
    const page = read("components/admin/community/AdminCommunityTopicsPage.tsx");
    expect(page).toContain("useState(false);\n  const [feedListSkin");
    expect(page).toContain("allow_question: allowQuestion");
    expect(page).toContain('data-info-share-topic-allow-question="edit"');
  });
});

describe("F2 「관심이웃만 보기」 — 설정 저장 409", () => {
  it("화면이 읽은 버전과 다르면 409 stale + 최신값 (쓰기 없음)", async () => {
    handler = (c) =>
      c.table === "admin_settings" && c.op === "select"
        ? { data: { value_json: { section_slug: "dongnae", show_neighbor_only_filter: false }, updated_at: "2026-12-03T02:00:00Z" }, error: null }
        : { data: null, error: null };
    const { PATCH } = await import("@/app/api/admin/community/philife-neighborhood-section/route");
    const res = await PATCH(
      jsonRequest("http://x", "PATCH", { show_neighbor_only_filter: true, expectedUpdatedAt: SEEN }) as never
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "stale", show_neighbor_only_filter: false });
    expect(fake.calls.some((c) => c.table === "admin_settings" && c.op === "update")).toBe(false);
  });

  it("같은 버전이면 조건부 UPDATE 로 저장 · 다른 설정(section_slug)은 유지 · 앱 캐시 비움", async () => {
    handler = (c) => {
      if (c.table === "admin_settings" && c.op === "select") {
        return { data: { value_json: { section_slug: "dongnae", show_neighbor_only_filter: true }, updated_at: SEEN }, error: null };
      }
      if (c.table === "admin_settings" && c.op === "update") return { data: [{ updated_at: "new" }], error: null };
      return { data: null, error: null };
    };
    const { PATCH } = await import("@/app/api/admin/community/philife-neighborhood-section/route");
    const res = await PATCH(
      jsonRequest("http://x", "PATCH", { show_neighbor_only_filter: false, expectedUpdatedAt: SEEN }) as never
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, show_neighbor_only_filter: false, app_cache: "cleared" });
    const upd = fake.calls.find((c) => c.table === "admin_settings" && c.op === "update");
    expect(filterValue(upd!, "eq", "updated_at")).toBe(SEEN);
    expect((upd!.values as { value_json: Record<string, unknown> }).value_json).toEqual({
      section_slug: "dongnae",
      show_neighbor_only_filter: false,
    });
    expect(revalidateTag).toHaveBeenCalledWith("admin-setting:philife_neighborhood_section", { expire: 0 });
  });

  it("경합으로 조건부 UPDATE 0행이면 409", async () => {
    handler = (c) => {
      if (c.table === "admin_settings" && c.op === "select") {
        return { data: { value_json: {}, updated_at: SEEN }, error: null };
      }
      if (c.table === "admin_settings" && c.op === "update") return { data: [], error: null };
      return { data: null, error: null };
    };
    const { PATCH } = await import("@/app/api/admin/community/philife-neighborhood-section/route");
    const res = await PATCH(
      jsonRequest("http://x", "PATCH", { show_neighbor_only_filter: false, expectedUpdatedAt: SEEN }) as never
    );
    expect(res.status).toBe(409);
  });

  it("구조 확인: 피드·글쓰기 설정 화면에 스위치가 있고 같은 「설정 저장」으로 보낸다", () => {
    const page = read("components/admin/community/AdminCommunityFeedSettingsPage.tsx");
    expect(page).toContain('data-info-share-neighbor-filter="1"');
    expect(page).toContain("show_neighbor_only_filter: neighbor.value, expectedUpdatedAt: neighbor.updatedAt");
  });
});

describe("F4 섹션 보호 — 앱 피드가 쓰는 섹션", () => {
  it("순수 판정: slug 변경·끄기·삭제는 막고, 이름·순서만 바꾸면 허용", async () => {
    const { sectionChangeBlockedByFeed } = await import("@/lib/community-feed/section-feed-dependency");
    const feed = ["dongnae", null];
    expect(sectionChangeBlockedByFeed({ currentSlug: "dongnae", feedSectionSlugs: feed, nextSlug: "dongnae2" })).toBe(true);
    expect(sectionChangeBlockedByFeed({ currentSlug: "dongnae", feedSectionSlugs: feed, nextActive: false })).toBe(true);
    expect(sectionChangeBlockedByFeed({ currentSlug: "dongnae", feedSectionSlugs: feed, deleting: true })).toBe(true);
    expect(sectionChangeBlockedByFeed({ currentSlug: "dongnae", feedSectionSlugs: feed, nextSlug: "dongnae", nextActive: true })).toBe(false);
    expect(sectionChangeBlockedByFeed({ currentSlug: "events", feedSectionSlugs: feed, nextActive: false })).toBe(false);
  });

  it("피드 섹션(설정 없음 = 기본 dongnae) 끄기 → 409 section_used_by_feed, 쓰기 없음", async () => {
    handler = (c) => {
      if (c.table === "community_sections" && c.op === "select") {
        return { data: { id: "s1", name: "동네", slug: "dongnae", sort_order: 0, is_active: true }, error: null };
      }
      return { data: null, error: null };
    };
    const { PATCH } = await import("@/app/api/admin/community/sections/[id]/route");
    const res = await PATCH(
      jsonRequest("http://x", "PATCH", { is_active: false, expectedUpdatedAt: SEEN }) as never,
      { params: Promise.resolve({ id: "s1" }) }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("section_used_by_feed");
    expect(fake.calls.some((c) => c.table === "community_sections" && c.op === "update")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("설정에 적힌 피드 섹션 slug 변경 → 409 · 삭제 → 409", async () => {
    handler = (c) => {
      if (c.table === "admin_settings") return { data: { value_json: { section_slug: "phlifee" } }, error: null };
      if (c.table === "community_sections" && c.op === "select") {
        return { data: { id: "s2", name: "필라이프", slug: "phlifee", sort_order: 0, is_active: true }, error: null };
      }
      if (c.table === "community_posts") return { data: null, error: null, count: 0 };
      return { data: null, error: null };
    };
    const { PATCH, DELETE } = await import("@/app/api/admin/community/sections/[id]/route");
    const res = await PATCH(jsonRequest("http://x", "PATCH", { slug: "philife" }) as never, {
      params: Promise.resolve({ id: "s2" }),
    });
    expect(res.status).toBe(409);
    const del = await DELETE(jsonRequest("http://x", "DELETE", {}) as never, { params: Promise.resolve({ id: "s2" }) });
    expect(del.status).toBe(409);
    expect(fake.calls.some((c) => c.table === "community_sections" && c.op === "delete")).toBe(false);
  });

  it("구조 확인: 섹션 화면이 사유 문구를 보인다", () => {
    expect(read("components/admin/community/AdminCommunitySectionsPage.tsx")).toContain(
      'case "section_used_by_feed":\n      return t("admin_info_share_p_err_section_used_by_feed");'
    );
  });
});

describe("F5 「전체」 탭 — 숨김·사용 중지 주제 글 거름", () => {
  it("숨김 slug − 보이는 slug, 주제 없는 글은 그대로", async () => {
    const { buildHiddenTopicSlugSet, isFeedRowInHiddenTopic } = await import("@/lib/neighborhood/feed-hidden-topic-filter");
    const set = buildHiddenTopicSlugSet(["Golf", "question", ""], [{ slug: "question" }, { slug: "free" }]);
    expect([...set]).toEqual(["golf"]);
    expect(isFeedRowInHiddenTopic({ topic_slug: "golf" }, set)).toBe(true);
    expect(isFeedRowInHiddenTopic({ topic_slug: "GOLF " }, set)).toBe(true);
    expect(isFeedRowInHiddenTopic({ topic_slug: "free" }, set)).toBe(false);
    expect(isFeedRowInHiddenTopic({ topic_slug: null }, set)).toBe(false);
    expect(isFeedRowInHiddenTopic({}, set)).toBe(false);
    expect(isFeedRowInHiddenTopic({ topic_slug: "golf" }, new Set())).toBe(false);
  });

  it("구조 확인: 피드 조회는 숨김 목록을 사전 조회와 병렬로 받고 「전체」일 때만 거른다 (추가 왕복 없음)", () => {
    const q = read("lib/neighborhood/queries.ts");
    expect(q).toMatch(/await Promise\.all\(\[\s*topicsPromise,\s*blockedP,\s*hiddenPostsP,\s*neighborP,\s*hiddenTopicSlugsP,\s*\]\)/);
    expect(q).toContain("mainFeedAllTabCandidate && !filterCat ? buildHiddenTopicSlugSet(hiddenTopicSlugs, topics) : new Set<string>()");
    expect(q.match(/isFeedRowInHiddenTopic\(r, hiddenTopicSet\)/g)?.length).toBe(2);
    const cache = read("lib/neighborhood/philife-feed-shared-config-cache.server.ts");
    expect(cache).toMatch(/philife-feed-hidden-topic-slugs:v1"\],\s*\{ revalidate: PHILIFE_FEED_TOPICS_REVALIDATE_SEC, tags: \[PHILIFE_FEED_TOPICS_CACHE_TAG\] \}/);
  });
});

describe("F6 앱 캐시 비우기 · 결과 배너", () => {
  it("모든 무효화가 끝나면 cleared — 주제·글 목록·글 상세·설정 키 태그와 /philife", async () => {
    const { clearInfoShareAppCaches } = await import("@/lib/community-feed/info-share-app-cache.server");
    expect(clearInfoShareAppCaches({ settingKeys: ["community_feed_ops"], feedOps: true })).toBe("cleared");
    const tags = revalidateTag.mock.calls.map((c) => c[0]);
    expect(tags).toEqual(
      expect.arrayContaining([
        "philife-feed-section-topics",
        "community-feed-page:all",
        "community-post-detail:all",
        "admin-setting:community_feed_ops",
      ])
    );
    expect(revalidatePath).toHaveBeenCalledWith("/philife", "page");
  });

  it("하나라도 실패하면 failed (배너는 경고)", async () => {
    revalidateTag.mockImplementation((tag: unknown) => {
      if (tag === "community-feed-page:all") throw new Error("outside request");
    });
    const { clearInfoShareAppCaches } = await import("@/lib/community-feed/info-share-app-cache.server");
    expect(clearInfoShareAppCaches()).toBe("failed");
  });

  it("배너: cleared 만 「앱 반영 완료」, 그 외는 경고", async () => {
    const { infoShareAppCacheBanner } = await import("@/lib/admin/community-admin/info-share-app-cache-banner");
    const { copyAdminInfoShareScopePMessages: P } = await import("@/lib/i18n/catalog/copy-admin-info-share-scope-p");
    const tr = (key: string, vars?: Record<string, string | number>) =>
      String((P.ko as Record<string, string>)[key] ?? key).replace("{base}", String(vars?.base ?? ""));
    expect(infoShareAppCacheBanner("저장했습니다", "cleared", tr as never)).toEqual({
      ok: true,
      message: "저장했습니다 · 앱 반영 (임시 저장본 비움 · 다른 서버는 최대 1분 안에 반영)",
    });
    expect(infoShareAppCacheBanner("저장했습니다", "failed", tr as never).tone).toBe("warning");
    expect(infoShareAppCacheBanner("저장했습니다", undefined, tr as never).tone).toBe("warning");
  });

  it("구조 확인: 주제 목록 API 엣지 캐시 없음 · 저장 API 들이 app_cache 를 돌려준다", () => {
    const opts = read("app/api/philife/neighborhood-topic-options/route.ts");
    expect(opts).toContain('const TOPIC_OPTIONS_CACHE_CONTROL = "private, no-cache";');
    for (const f of [
      "app/api/admin/community/topics/route.ts",
      "app/api/admin/community/topics/[id]/route.ts",
      "app/api/admin/community/sections/[id]/route.ts",
      "app/api/admin/community/philife-neighborhood-section/route.ts",
      "app/api/admin/community/settings/route.ts",
    ]) {
      expect(read(f), f).toContain("clearInfoShareAppCaches(");
    }
  });
});

describe("F7 새 글쓰기 편집기 — 어드민 스위치 + env 우선순위", () => {
  it("env off/on 이 우선, 그 외는 어드민 값, 없으면 admin", async () => {
    const { resolveEffectiveCommunityWriteEditorRollout: r } = await import("@/lib/philife/write-editor/write-editor-flag");
    expect(r("off", "on")).toBe("off");
    expect(r("on", "off")).toBe("on");
    expect(r(undefined, "on")).toBe("on");
    expect(r("admin", "off")).toBe("off");
    expect(r("", undefined)).toBe("admin");
    expect(r(undefined, "bogus")).toBe("admin");
  });

  it("운영 설정 병합: write_editor_rollout 정규화 (알 수 없는 값 = admin, 없으면 admin)", async () => {
    const { mergeCommunityFeedOps } = await import("@/lib/community-feed/community-ops-settings");
    expect(mergeCommunityFeedOps({}).write_editor_rollout).toBe("admin");
    expect(mergeCommunityFeedOps({ write_editor_rollout: "on" }).write_editor_rollout).toBe("on");
    expect(mergeCommunityFeedOps({ write_editor_rollout: "OFF" }).write_editor_rollout).toBe("off");
    expect(mergeCommunityFeedOps({ write_editor_rollout: "x" }).write_editor_rollout).toBe("admin");
    const { pickCommunityFeedOpsPatch } = await import("@/lib/admin/community-admin/community-settings-merge");
    expect(pickCommunityFeedOpsPatch({ write_editor_rollout: "on", expectedUpdatedAt: "t" })).toEqual({ write_editor_rollout: "on" });
  });
});

describe("F7 판정 API", () => {
  beforeEach(() => {
    vi.resetModules();
    isRouteAdmin.mockReset();
    sharedOps.mockReset();
    vi.doMock("@/lib/admin-settings/admin-setting-shared-cache.server", () => ({
      readAdminSettingShared: () => sharedOps(),
    }));
  });

  it("env 없음 + 어드민 on → 모두 새 편집기 (관리자 확인 안 함)", async () => {
    const prev = process.env.COMMUNITY_WYSIWYG_EDITOR;
    delete process.env.COMMUNITY_WYSIWYG_EDITOR;
    try {
      sharedOps.mockResolvedValue({ data: { value_json: { write_editor_rollout: "on" }, updated_at: null }, error: null });
      const { GET } = await import("@/app/api/philife/write-editor-mode/route");
      expect(await (await GET()).json()).toEqual({ ok: true, rollout: "on", canOptIn: false });
      expect(isRouteAdmin).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.COMMUNITY_WYSIWYG_EDITOR;
      else process.env.COMMUNITY_WYSIWYG_EDITOR = prev;
    }
  });

  it("env off = 비상 차단 — 어드민 on 이어도 off, 설정을 읽지 않는다", async () => {
    const prev = process.env.COMMUNITY_WYSIWYG_EDITOR;
    process.env.COMMUNITY_WYSIWYG_EDITOR = "off";
    try {
      sharedOps.mockResolvedValue({ data: { value_json: { write_editor_rollout: "on" }, updated_at: null }, error: null });
      const { GET } = await import("@/app/api/philife/write-editor-mode/route");
      expect(await (await GET()).json()).toEqual({ ok: true, rollout: "off", canOptIn: false });
      expect(sharedOps).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.COMMUNITY_WYSIWYG_EDITOR;
      else process.env.COMMUNITY_WYSIWYG_EDITOR = prev;
    }
  });
});

describe("재감사 2026-12-03 — 화면 구조 확인", () => {
  it("피드·글쓰기 설정: 두 설정을 각각 저장하고 일부 성공은 결과 안내 하나(n/m · 실패 사유 줄) 뒤 최신값 다시 불러오기", () => {
    const page = read("components/admin/community/AdminCommunityFeedSettingsPage.tsx");
    expect(page).toContain('tr("admin_info_share_p_partial_saved", {');
    // 어드민 감사 7단계 S5 (2026-12-04): 결과 배너 → 공용 토스트. 실패 사유 줄은 같은 안내에 덧붙인다.
    expect(page).toMatch(/notifyResult\([\s\S]*?admin_info_share_p_partial_saved[\s\S]*?failLines\s*\);[\s\S]*?await load\(\);/);
  });

  it("주제 목록: 「앱에 보임」「질문 허용」 줄 스위치 = L1 확인 · expectedUpdatedAt · 캐시 배너", () => {
    const page = read("components/admin/community/AdminCommunityTopicsPage.tsx");
    expect(page).toContain('onChange={(next) => void toggleField(topic, "is_visible", next)}');
    expect(page).toContain('onChange={(next) => void toggleField(topic, "allow_question", next)}');
    expect(page).toContain("body: JSON.stringify({ ...fullBody(topic), [field]: next, expectedUpdatedAt: topic.updated_at }),");
  });
});

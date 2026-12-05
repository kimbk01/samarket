import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMMUNITY_POST_ENTRY_ORIGIN_MAX,
  isSafeCommunityReturnHref,
  parseCommunityPostIdFromHref,
  peekCommunityPostEntryOrigin,
  resolveCommunityDetailBackHref,
  writeCommunityPostEntryOrigin,
} from "@/lib/community/community-post-entry-nav";
import {
  COMMUNITY_POST_OPEN_GUARD_MS,
  getCommunityPostSeedLayerState,
  openCommunityPost,
  resetCommunityPostSeedsForTest,
} from "@/lib/community/open-community-post";

const root = resolve(process.cwd());

function read(rel: string): string {
  return readFileSync(resolve(root, rel), "utf8");
}

describe("community post-entry navigation contracts", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    resetCommunityPostSeedsForTest();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
    vi.stubGlobal("window", {
      ...globalThis.window,
      matchMedia: (q: string) => ({
        matches: false,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
      location: { pathname: "/philife", search: "?category=question", origin: "https://samarket.local" },
    });
  });

  afterEach(() => {
    resetCommunityPostSeedsForTest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("canonical CardShell opens posts through the single openCommunityPost", () => {
    const layouts = read("components/community/feed-list-layouts.tsx");
    expect(layouts).toContain("openCommunityPost(");
    expect(layouts).toContain('data-community-nav="card-shell"');
    /** 0.14초 흐려짐 대기·누름 미리받기 삭제 (라운지 목록 카드 SSOT §6 10·11번 — N2·N3·C19·C20) */
    expect(layouts).not.toContain("beginCommunityPostEntryFromCard");
    expect(layouts).not.toContain("router.prefetch");
    expect(layouts).not.toContain("onTouchStart");
    expect(layouts).not.toContain("onPointerDown");
  });

  it("parseCommunityPostIdFromHref accepts post detail only", () => {
    expect(parseCommunityPostIdFromHref("/philife/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe(
      "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    );
    expect(parseCommunityPostIdFromHref("/philife/write")).toBeNull();
    expect(parseCommunityPostIdFromHref("/community-messenger/rooms/x")).toBeNull();
  });

  it("tap navigates immediately (no fade wait); rapid second tap does not navigate again", () => {
    vi.useFakeTimers();
    const push = vi.fn();
    const href = "/philife/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const first = openCommunityPost({ href, router: { push }, event: { button: 0 } });
    /** 대기 없이 바로 — 예전 140ms 뒤 이동 (N2) */
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(href, { scroll: false });
    const second = openCommunityPost({ href, router: { push }, event: { button: 0 } });
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(COMMUNITY_POST_OPEN_GUARD_MS + 5);
    openCommunityPost({ href, router: { push }, event: { button: 0 } });
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("modifier / middle click is left to the browser (new tab)", () => {
    const push = vi.fn();
    const href = "/philife/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    expect(openCommunityPost({ href, router: { push }, event: { button: 0, metaKey: true } })).toBe(false);
    expect(openCommunityPost({ href, router: { push }, event: { button: 1 } })).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });

  it("Community-origin detail back resolves to exact origin; direct falls back to /philife", () => {
    const postId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    writeCommunityPostEntryOrigin({
      postId,
      originHref: "/philife?category=question",
      scrollY: 420,
    });
    expect(resolveCommunityDetailBackHref({ postId })).toBe("/philife?category=question");
    expect(resolveCommunityDetailBackHref({ postId: "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee" })).toBe(
      "/philife"
    );
    store.clear();
    expect(resolveCommunityDetailBackHref({ postId })).toBe("/philife");
  });

  it("topic origin is preserved via origin href (not category rewrite)", () => {
    const postId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    writeCommunityPostEntryOrigin({
      postId,
      originHref: "/philife?nav=all&sort=popular",
      scrollY: 10,
    });
    expect(resolveCommunityDetailBackHref({ postId })).toBe("/philife?nav=all&sort=popular");
  });

  it("post → post: each post keeps its own origin (‹ ‹ = previous post → first screen)", () => {
    const a = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const b = "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee";
    writeCommunityPostEntryOrigin({ postId: a, originHref: "/home", scrollY: 0 });
    writeCommunityPostEntryOrigin({ postId: b, originHref: `/philife/${a}`, scrollY: 0 });
    expect(resolveCommunityDetailBackHref({ postId: b })).toBe(`/philife/${a}`);
    /** v1 은 칸 1개라 b 를 열면 a 의 기록이 지워져 a 의 ‹ 가 라운지로 갔다 (N10) */
    expect(resolveCommunityDetailBackHref({ postId: a })).toBe("/home");
  });

  it("origin store keeps at most COMMUNITY_POST_ENTRY_ORIGIN_MAX posts (oldest dropped)", () => {
    vi.useFakeTimers();
    const ids = Array.from({ length: COMMUNITY_POST_ENTRY_ORIGIN_MAX + 1 }, (_, i) =>
      `${String(i).padStart(8, "0")}-bbbb-cccc-dddd-eeeeeeeeeeee`
    );
    for (const id of ids) {
      writeCommunityPostEntryOrigin({ postId: id, originHref: "/home", scrollY: 0 });
      vi.advanceTimersByTime(1);
    }
    expect(peekCommunityPostEntryOrigin(ids[0]!)).toBeNull();
    expect(peekCommunityPostEntryOrigin(ids[ids.length - 1]!)?.originHref).toBe("/home");
  });

  it("return href = any in-app path except write / login / admin", () => {
    expect(isSafeCommunityReturnHref("/mypage/section/community/community-friends")).toBe(true);
    expect(isSafeCommunityReturnHref("/mypage/community-activity?tab=comments")).toBe(true);
    expect(isSafeCommunityReturnHref("/philife/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe(true);
    expect(isSafeCommunityReturnHref("/philife/write")).toBe(false);
    expect(isSafeCommunityReturnHref("/login")).toBe(false);
    expect(isSafeCommunityReturnHref("/admin/users")).toBe(false);
    expect(isSafeCommunityReturnHref("https://evil.example/philife")).toBe(false);
    expect(isSafeCommunityReturnHref("//evil.example/x")).toBe(false);
  });

  it("detail fade-in CSS remains; card source fade CSS is gone", () => {
    const css = read("lib/community/community-design-tokens.css");
    expect(css).toContain("community-post-detail-fade-in");
    expect(css).toContain("community-topic-panel-slide-in");
    expect(css).not.toContain("community-post-source-fade-out");
    const detail = read("components/community/CommunityDetail.tsx");
    expect(detail).toContain("community-post-detail-fade-in");
    expect(detail).toContain("resolveCommunityDetailBackHref");
    expect(detail).not.toContain("CommunityPostDetailClient");
  });

  it("feed/cache authority files are not rewritten for navigation", () => {
    const nav = read("lib/community/community-post-entry-nav.ts");
    expect(nav).not.toContain("clearAllPhilifeFeedPersistentCaches");
    expect(nav).not.toContain("writePhilifeFeedCache");
    /** 스크롤 SSOT (2026-11-03): 피드 위치 복원은 앱 공용 규칙 1개 — 도메인 자체 복원 없음 */
    expect(nav).not.toContain("tryRestoreCommunityFeedScroll");
    const feed = read("components/community/CommunityFeed.tsx");
    expect(feed).not.toContain("tryRestoreCommunityFeedScroll");
  });
});

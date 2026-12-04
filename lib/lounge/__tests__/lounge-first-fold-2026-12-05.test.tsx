// @vitest-environment jsdom
/**
 * LOUNGE 첫 화면 자리 — 전체 감사 2026-12-05 L1~L13 (Owner 「승인, 구현」).
 * 누른 순간부터 내용까지 같은 틀: 빈 화면·위아래 밀림·열 바뀜·색 바뀜 없이 회색 정지 블록만 내용으로 바뀐다.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommunityFeedSkeleton } from "@/components/community/CommunityFeedSkeleton";
import { MarketListPendingGrid } from "@/components/market/MarketListPendingGrid";
import { MoimHubFirstFold } from "@/components/community/LoungeHubFirstFold";
import { COMMUNITY_FEED_GRID_WRAP_CLASS, TRADE_FEED_LIST_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import {
  peekLoungeEventHeroSlot,
  peekMarketCategoryHasTopicRow,
  rememberLoungeEventHeroSlot,
  rememberMarketCategoryTopicRow,
} from "@/lib/lounge/lounge-first-fold-memory";
import {
  LOUNGE_SERVICE_SHOWING_MAX_MS,
  __resetLoungeServiceShowingForTest,
  beginLoungeServiceShowing,
  peekLoungeServiceShowing,
  resolveLoungeServiceShowingForPath,
} from "@/lib/lounge/lounge-service-showing";

const ROOT = process.cwd();
const src = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function html(node: React.ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(node);
  return host;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  __resetLoungeServiceShowingForTest();
  vi.useRealTimers();
});

describe("L3 정보 공유 피드 뼈대 = 실제 격자", () => {
  it("실제 목록 틀 클래스·칸 표시를 쓴다, 칸 수는 6의 배수", () => {
    const host = html(<CommunityFeedSkeleton rows={5} />);
    const ul = host.querySelector("ul[data-community-feed-skeleton]");
    expect(ul?.getAttribute("class")).toBe(COMMUNITY_FEED_GRID_WRAP_CLASS);
    expect(ul?.querySelectorAll("li[data-feed-grid-item]").length).toBe(6);
    expect(html(<CommunityFeedSkeleton rows={8} />).querySelectorAll("li[data-feed-grid-item]").length).toBe(12);
  });
});

describe("L5 마켓 격자 대기 = 열 수 × 2줄(CSS 만)", () => {
  it("12칸 · 기준점별 보임 클래스 · 실제 목록 틀", () => {
    const host = html(<MarketListPendingGrid />);
    const ul = host.querySelector("ul");
    expect(ul?.getAttribute("class")).toBe(TRADE_FEED_LIST_WRAP_CLASS);
    const cls = Array.from(host.querySelectorAll("li")).map((li) => li.getAttribute("class") ?? "");
    expect(cls.length).toBe(12);
    expect(cls.filter((c) => c === "").length).toBe(6);
    expect(cls.filter((c) => c === "hidden lg:block").length).toBe(2);
    expect(cls.filter((c) => c === "hidden xl:block").length).toBe(2);
    expect(cls.filter((c) => c === "hidden 2xl:block").length).toBe(2);
  });
});

describe("L8 모임 첫 화면 자리 = 모임 틀", () => {
  it("모임 바탕·열 클래스, 깜빡임 없음", () => {
    const markup = renderToStaticMarkup(<MoimHubFirstFold />);
    expect(markup).toContain("data-moim-hub-first-fold");
    expect(markup).not.toContain("animate-pulse");
  });
  it("모임 첫 화면만 로딩 경계(라우트 그룹 `(home)`) — 하위 화면은 예전 동작", () => {
    const s = src("app/(main)/moim/(home)/loading.tsx");
    expect(s).toContain('return <BottomNavHubSkeleton hub="moim" targetPath="/moim" />');
    expect(existsSync(join(process.cwd(), "app/(main)/moim/loading.tsx"))).toBe(false);
    expect(existsSync(join(process.cwd(), "app/(main)/moim/(home)/page.tsx"))).toBe(true);
  });
});

describe("L1·L11 깜빡임 제거", () => {
  it.each([
    "components/community/CommunityFeed.tsx",
    "components/community/CommunityFeedSkeleton.tsx",
    "components/community/LoungeHubFirstFold.tsx",
    "components/community/LoungeEventHeroSlotPlaceholder.tsx",
    "components/market/MarketListPendingGrid.tsx",
    "components/market/MarketTopicRowPlaceholder.tsx",
    "components/moim/MoimListSkeleton.tsx",
  ])("%s — animate-pulse 없음", (rel) => {
    expect(src(rel)).not.toContain("animate-pulse");
  });
  it("L7 카테고리 목록 대기 = 스피너 대신 같은 격자", () => {
    const s = src("components/post/PostListByCategory.tsx");
    expect(s).toContain('<MarketListPendingGrid marker="category-list-pending" />');
    expect(s).not.toContain("DibaySpinner");
  });
});

describe("L4·L6 기기 기억", () => {
  it("이벤트 배너 칸 — 있음/없음만 남긴다", () => {
    expect(peekLoungeEventHeroSlot("COMMUNITY_HOME")).toBe(false);
    rememberLoungeEventHeroSlot("COMMUNITY_HOME", true);
    expect(peekLoungeEventHeroSlot("COMMUNITY_HOME")).toBe(true);
    expect(peekLoungeEventHeroSlot("TRADE_HOME")).toBe(false);
    rememberLoungeEventHeroSlot("COMMUNITY_HOME", false);
    expect(peekLoungeEventHeroSlot("COMMUNITY_HOME")).toBe(false);
  });
  it("카테고리 칩 줄 — 키별 기억, 빈 키는 없음", () => {
    expect(peekMarketCategoryHasTopicRow("abc")).toBe(false);
    rememberMarketCategoryTopicRow(["abc", "id-1"], true);
    expect(peekMarketCategoryHasTopicRow("abc")).toBe(true);
    expect(peekMarketCategoryHasTopicRow("id-1")).toBe(true);
    expect(peekMarketCategoryHasTopicRow("")).toBe(false);
    rememberMarketCategoryTopicRow(["abc"], false);
    expect(peekMarketCategoryHasTopicRow("abc")).toBe(false);
  });
  it("저장 키 수 상한(80)", () => {
    rememberMarketCategoryTopicRow(
      Array.from({ length: 100 }, (_, i) => `c${i}`),
      true
    );
    const map = JSON.parse(localStorage.getItem("lounge_market_topic_row_v1") ?? "{}") as Record<string, number>;
    expect(Object.keys(map).length).toBe(80);
    expect(peekMarketCategoryHasTopicRow("c99")).toBe(true);
    expect(peekMarketCategoryHasTopicRow("c0")).toBe(false);
  });
});

describe("L9 라운지 메뉴 전환 목표", () => {
  it("누른 경로에 있는 동안만 유효, 경로가 바뀌면 무효", () => {
    beginLoungeServiceShowing({ href: "/market?category=abc", fromPath: "/philife" });
    const t = peekLoungeServiceShowing();
    expect(t).toMatchObject({ path: "/market", search: "category=abc", href: "/market?category=abc", fromPath: "/philife" });
    expect(resolveLoungeServiceShowingForPath(t, "/philife")).toBe(t);
    expect(resolveLoungeServiceShowingForPath(t, "/market")).toBeNull();
  });
  it("같은 경로로는 시작하지 않는다", () => {
    beginLoungeServiceShowing({ href: "/philife", fromPath: "/philife/" });
    expect(peekLoungeServiceShowing()).toBeNull();
  });
  it("8초 지나면 지운다(이동 실패 시 이전 화면 복귀)", () => {
    vi.useFakeTimers();
    beginLoungeServiceShowing({ href: "/moim", fromPath: "/philife" });
    const t = peekLoungeServiceShowing();
    expect(resolveLoungeServiceShowingForPath(t, "/philife", t!.at + LOUNGE_SERVICE_SHOWING_MAX_MS + 1)).toBeNull();
    vi.advanceTimersByTime(LOUNGE_SERVICE_SHOWING_MAX_MS + 1);
    expect(peekLoungeServiceShowing()).toBeNull();
  });
  it("goLoungeService 가 목표를 남긴다(슬라이드 방향 유지)", () => {
    const s = src("lib/lounge/lounge-service-nav.ts");
    expect(s).toContain("beginLoungeServiceShowing(");
    expect(s).toContain("setMainShellPushAxisIntent");
  });
});

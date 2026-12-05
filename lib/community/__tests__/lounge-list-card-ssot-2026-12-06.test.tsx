// @vitest-environment jsdom
/**
 * 라운지 목록 카드 SSOT · 목록 → 읽기 진입 (설계 `docs/audit/lounge-list-card-meta-ssot-2026-12-05.md` §6-4 · Owner 「구현 진행」 2026-12-06).
 * 각 시험은 예전 코드에서 실패하던 모양을 그대로 재현한다(주석에 예전 결과).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "@/lib/i18n/messages";

vi.mock("@domain/philife/paths", async () => await import("@/lib/philife/paths"));
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push, replace: vi.fn() }),
  usePathname: () => "/philife",
}));
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    prefetch: _p,
    ...rest
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
    [k: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    language: "ko",
    t: (k: string, vars?: Record<string, string | number>) => {
      let s = String(translate("ko", k as MessageKey) ?? k);
      for (const [key, v] of Object.entries(vars ?? {})) s = s.replace(`{${key}}`, String(v));
      return s;
    },
    safeT: (k: string) => translate("ko", k as MessageKey) || k,
    tt: (x: string) => x,
  }),
}));
vi.mock("@/lib/ui/use-shell-hydrated", () => ({ useShellHydrated: () => true }));

import { CommunityCard } from "@/components/community/CommunityCard";
import { CommunityPostDetailLoadingMark } from "@/components/community/CommunityPostDetailLoadingMark";
import {
  buildCommunityFeedCardViewModel,
  communityFeedCardTimeLabel,
  stripTitlePrefixFromSummary,
} from "@/lib/community/community-feed-card-model";
import { formatCommunityCount } from "@/lib/community/community-count-format";
import { formatRelativeTimeAgo } from "@/lib/i18n/format-relative-time";
import {
  COMMUNITY_POST_SEED_MAX,
  COMMUNITY_POST_SEED_TTL_MS,
  getCommunityPostSeedLayerState,
  isCommunityPostSeedArrival,
  isCommunityPostSeedLayerShowingPath,
  markCommunityPostDetailPainted,
  noteCommunityPostDetailLoadingMounted,
  openCommunityPost,
  peekCommunityPostSeed,
  rememberCommunityPostSeed,
  resetCommunityPostSeedsForTest,
} from "@/lib/community/open-community-post";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import {
  noteCommunityAppPathname,
  peekCommunityPostEntryOrigin,
  reconcileCommunityPostEntryOriginOnArrival,
  resetCommunityPostEntryArrivalForTest,
} from "@/lib/community/community-post-entry-nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");
const tKo = (k: string) => String(translate("ko", k as MessageKey) ?? k);

const POST_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const OTHER_POST_ID = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const base = {
  id: POST_ID,
  title: "Looking for a reliable aircon cleaning service near Caloocan, any recommendations?",
  summary: "We just moved in last month and the unit is dripping water.",
  content: "본문",
  author_name: "Maria Angelica Dela Cruz Santos",
  location_label: "Las Piñas City, Metro Manila",
  view_count: 43,
  comment_count: 5,
  like_count: 2,
  created_at: "2026-11-04T00:00:00Z",
  published_at: "2026-11-04T00:00:00Z",
  display_date: null,
  origin_kind: "member",
  images: [],
  category: "free",
  category_label: "자유게시판",
  category_name_en: "Free board",
  topic_color: null,
  feed_list_skin: "compact_media",
  is_question: false,
  is_notice: false,
  is_pinned: false,
} as unknown as NeighborhoodFeedPostDTO;
const post = (over: Partial<NeighborhoodFeedPostDTO> = {}) => ({ ...base, ...over }) as NeighborhoodFeedPostDTO;

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

beforeEach(() => {
  push.mockClear();
  resetCommunityPostSeedsForTest();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/philife");
});

afterEach(() => {
  resetCommunityPostSeedsForTest();
  vi.useRealTimers();
});

describe("목록 카드 배치 (§3)", () => {
  it("조회수는 숫자 묶음 안 — 긴 이름·지역이 가리는 글자 덩어리에 없다 (예전: 메타 <p truncate> 끝에 「조회 43」, C1·C2)", () => {
    const doc = parse(renderToStaticMarkup(<CommunityCard post={post()} />));
    const stats = doc.querySelector("[data-community-card-stats]");
    expect(stats).not.toBeNull();
    const kinds = Array.from(stats!.querySelectorAll("[data-community-stat]")).map((e) => e.getAttribute("data-community-stat"));
    expect(kinds).toEqual(["views", "likes", "comments"]);
    expect(stats!.textContent).toContain("43");
    /** 숫자 묶음은 줄지 않는다 */
    expect(stats!.className).toContain("shrink-0");
    /** 지역은 메타 줄이 아니라 배지 줄 오른쪽 끝 */
    const badges = doc.querySelector('[data-community-card-row="badges"]')!;
    expect(badges.querySelector("[data-community-card-region]")?.textContent).toContain("Las Piñas City");
    const meta = doc.querySelector('[data-community-card-row="meta"]')!;
    expect(meta.textContent).not.toContain("Las Piñas");
    /** 보조기기 이름 — 「조회 43」「공감 2」「댓글 5」 (C12) */
    const sr = Array.from(stats!.querySelectorAll(".sr-only")).map((e) => e.textContent);
    expect(sr).toEqual(["조회 43", "공감 2", "댓글 5"]);
  });

  it("제목 2줄 · 요약 1줄 (예전: 제목 truncate 1줄 · 요약 line-clamp-2, C4·C5)", () => {
    const doc = parse(renderToStaticMarkup(<CommunityCard post={post()} />));
    const h3 = doc.querySelector("h3")!;
    expect(h3.className).toContain("line-clamp-2");
    expect(h3.className).not.toMatch(/(^|\s)truncate(\s|$)/);
    const summary = h3.nextElementSibling as HTMLElement;
    expect(summary.className).toContain("line-clamp-1");
  });

  it("배지 줄은 배지·지역이 없어도 있다 (높이 같음 · v4)", () => {
    const doc = parse(
      renderToStaticMarkup(<CommunityCard post={post({ category_label: "", category: "", location_label: "" } as never)} />)
    );
    expect(doc.querySelector('[data-community-card-row="badges"]')).not.toBeNull();
    /** 메타 줄 높이 고정 18.5px — 카드 겉 165·173·181 = 광고 칸 (고정 없으면 18px → 164.5, 로컬 실측) */
    expect(doc.querySelector('[data-community-card-row="meta"]')!.className).toContain("h-[18.5px]");
  });

  it("해시태그 스킨은 요약 자리에 태그 1개 — 줄이 늘지 않는다 (예전: 요약 아래 태그 줄 추가, C16)", () => {
    const doc = parse(
      renderToStaticMarkup(
        <CommunityCard post={post({ feed_list_skin: "hashtags_below", summary: "맛집 추천 #카페 #디저트" } as never)} />
      )
    );
    const body = doc.querySelector('[data-community-card-row="body"]')!;
    expect(body.textContent).toContain("#카페");
    expect(body.querySelectorAll("p").length).toBe(0);
  });

  it("검색 카드 = 같은 카드: 공지·포인트 노출 배지가 나온다 (예전 검색 카드엔 없음, C9)", () => {
    const html = renderToStaticMarkup(<CommunityCard post={post({ is_notice: true })} isAd highlightQuery="aircon" />);
    expect(html).toContain('data-community-top-badge="notice"');
    expect(html).toContain("data-community-ad-badge");
    expect(read("components/search/global/GlobalSearchView.tsx")).toContain("<CommunityCard post={post} highlightQuery={activeQuery} />");
  });
});

describe("카드 값 (§3 값 출처)", () => {
  const opts = { t: tKo, language: "ko" as const, untitledLabel: "제목 없음", showTime: true };

  it("가져온 글 시간 = 게시일 (예전 검색 카드: created_at, C8)", () => {
    const imported = post({
      origin_kind: "imported",
      display_date: "2026-11-01T00:00:00Z",
      created_at: "2026-12-05T00:00:00Z",
      published_at: "2026-12-05T00:00:00Z",
    } as never);
    const now = new Date("2026-12-06T00:00:00Z");
    expect(communityFeedCardTimeLabel(imported, "ko", now)).toBe(formatRelativeTimeAgo("2026-11-01T00:00:00Z", "ko", { now }));
  });

  it("요약 반복 빼기는 낱말 경계에서만 (재감사 3번)", () => {
    expect(stripTitlePrefixFromSummary("오늘 날씨가 좋네요", "오늘 날씨")).toBe("오늘 날씨가 좋네요");
    expect(stripTitlePrefixFromSummary("맛집추천 부탁해요", "맛집")).toBe("맛집추천 부탁해요");
    expect(stripTitlePrefixFromSummary("Helpful tips", "Help")).toBe("Helpful tips");
    expect(stripTitlePrefixFromSummary("Help: tips here", "Help")).toBe("tips here");
  });

  it("요약이 제목으로 시작하면 그 부분을 뺀다 (운영 글 4개, C6)", () => {
    expect(stripTitlePrefixFromSummary("설 연휴 배달 휴무 안내 — 문 닫는 매장 목록", "설 연휴 배달 휴무 안내")).toBe("문 닫는 매장 목록");
    expect(stripTitlePrefixFromSummary("제목", "제목")).toBe("");
    expect(stripTitlePrefixFromSummary("다른 요약", "제목")).toBe("다른 요약");
    const vm = buildCommunityFeedCardViewModel(post({ title: "Room for rent", summary: "Room for rent near MRT" }), opts);
    expect(vm.summary).toBe("near MRT");
  });

  it("다른 해 글은 연도까지 (예전: 「12월 5일」만, C17)", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    const label = formatRelativeTimeAgo("2025-12-05T00:00:00Z", "ko", { yearWhenDifferent: true, now });
    expect(label).toContain("2025");
    expect(formatRelativeTimeAgo("2026-11-28T00:00:00Z", "ko", { yearWhenDifferent: true, now })).not.toContain("2026");
  });

  it("숫자 줄여 쓰기 — 9,999 까지 그대로, 1만부터 ko 「1.2만」 · en 「12K」 (C11)", () => {
    expect(formatCommunityCount(9999, "ko")).toBe("9999");
    expect(formatCommunityCount(12345, "ko")).toBe("1.2만");
    expect(formatCommunityCount(12000, "en")).toBe("12K");
    expect(formatCommunityCount(12345, "en")).toBe("12.3K");
    expect(formatCommunityCount(-3, "ko")).toBe("0");
  });

  it("중복 문구 키 삭제 · 조회 이름 키 추가 (C13)", () => {
    const cat = read("lib/i18n/catalog/community-ui.ts");
    expect(cat).not.toContain("community_stat_views_inline");
    expect(cat.match(/community_stat_views_title:/g)?.length).toBe(2);
  });
});

describe("글 열기 · 읽기 첫 화면 (§6-2)", () => {
  it("누르면 대기 없이 이동 + 같은 순간 첫 화면 층 (예전: 140ms 뒤 이동·서버 응답까지 멈춤, N1·N2)", () => {
    const html = `/philife/${POST_ID}`;
    openCommunityPost({ href: html, router: { push }, seed: { title: "제목" }, event: { button: 0 } });
    expect(push).toHaveBeenCalledWith(html, { scroll: false });
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
    expect(isCommunityPostSeedLayerShowingPath(html)).toBe(true);
    expect(isCommunityPostSeedArrival(POST_ID)).toBe(true);
    /** 실제 화면이 그려지면 같은 프레임에 걷힌다 */
    markCommunityPostDetailPainted(POST_ID);
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });

  it("목록 값이 없으면 첫 화면을 켜지 않는다 (알림·공유 링크와 같은 뼈대)", () => {
    openCommunityPost({ postId: POST_ID, router: { push } });
    expect(push).toHaveBeenCalledTimes(1);
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });

  it("로딩 뼈대가 내려가면(없는 글·오류) 첫 화면이 걷힌다 · 내렸다 바로 다시 올리면(StrictMode) 유지", async () => {
    openCommunityPost({ postId: POST_ID, router: { push }, seed: { title: "x" } });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    act(() => root.render(<CommunityPostDetailLoadingMark />));
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
    /** 같은 순간 내렸다 다시 올림(개발 모드 StrictMode) — 한 박자 뒤 다시 보므로 유지 */
    const cleanup = noteCommunityPostDetailLoadingMounted();
    cleanup();
    const again = noteCommunityPostDetailLoadingMounted();
    await Promise.resolve();
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
    again();
    act(() => root.render(<></>));
    await Promise.resolve();
    expect(getCommunityPostSeedLayerState()).toBeNull();
    act(() => root.unmount());
    host.remove();
  });

  it("앱 안 열기·뒤로가기가 아닌 도착(알림·공유 링크)이면 그 글의 옛 기록을 지운다 (재감사 5번 · CASE D)", () => {
    resetCommunityPostEntryArrivalForTest();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
    openCommunityPost({ postId: POST_ID, router: { push }, seed: { title: "x" } });
    expect(peekCommunityPostEntryOrigin(POST_ID)).not.toBeNull();
    /** 방금 연 글의 도착 — 유지(여러 번 불러도 같음) */
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    expect(peekCommunityPostEntryOrigin(POST_ID)).not.toBeNull();
    /** 1분 뒤 알림으로 같은 글 도착 — 옛 기록 삭제 → ‹ = 라운지 */
    vi.advanceTimersByTime(60_000);
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    expect(peekCommunityPostEntryOrigin(POST_ID)).toBeNull();
    /** 뒤로가기로 도착은 유지 */
    openCommunityPost({ postId: OTHER_POST_ID, router: { push }, seed: { title: "y" } });
    vi.advanceTimersByTime(60_000);
    window.dispatchEvent(new PopStateEvent("popstate"));
    reconcileCommunityPostEntryOriginOnArrival(OTHER_POST_ID);
    expect(peekCommunityPostEntryOrigin(OTHER_POST_ID)).not.toBeNull();
  });

  it("글 → 수정·로그인 → 그 글 복귀(router.replace)는 기록 유지, 홈을 거쳐 오면 삭제 (재감사 2차)", () => {
    resetCommunityPostEntryArrivalForTest();
    vi.useFakeTimers();
    openCommunityPost({ postId: POST_ID, router: { push }, seed: { title: "x" } });
    noteCommunityAppPathname(`/philife/${POST_ID}`);
    vi.advanceTimersByTime(60_000);
    /** 수정 화면 → 저장 → 같은 글 */
    noteCommunityAppPathname("/philife/write");
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    expect(peekCommunityPostEntryOrigin(POST_ID)).not.toBeNull();
    noteCommunityAppPathname(`/philife/${POST_ID}`);
    /** 로그인 왕복도 같음 */
    noteCommunityAppPathname("/login");
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    expect(peekCommunityPostEntryOrigin(POST_ID)).not.toBeNull();
    noteCommunityAppPathname(`/philife/${POST_ID}`);
    /** 홈으로 나간 뒤 알림으로 도착 — 삭제 */
    noteCommunityAppPathname("/home");
    reconcileCommunityPostEntryOriginOnArrival(POST_ID);
    expect(peekCommunityPostEntryOrigin(POST_ID)).toBeNull();
  });

  it("목록 값 보관은 최대 20개 · 5분", () => {
    vi.useFakeTimers();
    for (let i = 0; i <= COMMUNITY_POST_SEED_MAX; i += 1) rememberCommunityPostSeed(`p${i}`, { title: String(i) });
    expect(peekCommunityPostSeed("p0")).toBeNull();
    expect(peekCommunityPostSeed(`p${COMMUNITY_POST_SEED_MAX}`)?.title).toBe(String(COMMUNITY_POST_SEED_MAX));
    vi.advanceTimersByTime(COMMUNITY_POST_SEED_TTL_MS + 1);
    expect(peekCommunityPostSeed(`p${COMMUNITY_POST_SEED_MAX}`)).toBeNull();
  });

  it("홈 → 글 → ‹ = 홈 (예전: 기록 없이 router.push → 라운지, N7 운영 재현)", async () => {
    window.history.replaceState(null, "", "/home");
    openCommunityPost({ postId: POST_ID, router: { push } });
    const { resolveCommunityDetailBackHref } = await import("@/lib/community/community-post-entry-nav");
    expect(resolveCommunityDetailBackHref({ postId: POST_ID })).toBe("/home");
  });

  it("관심이웃 글 목록 → 글 → ‹ = 관심이웃 목록 (예전: 허용 목록에 없어 라운지, N8)", async () => {
    window.history.replaceState(null, "", "/mypage/section/community/community-friends");
    openCommunityPost({ postId: POST_ID, router: { push } });
    const { resolveCommunityDetailBackHref } = await import("@/lib/community/community-post-entry-nav");
    expect(resolveCommunityDetailBackHref({ postId: POST_ID })).toBe("/mypage/section/community/community-friends");
  });

  it("글 여는 곳은 모두 openCommunityPost 하나 (N7·N9·N10)", () => {
    for (const f of [
      "components/community/feed-list-layouts.tsx",
      "components/home-hub/v2/HomeV2Feed.tsx",
      "components/home-hub/HomePostsSection.tsx",
      "components/community/post-detail/CommunitySimilarPostsSection.tsx",
      "components/community/post-detail/CommunityInlineAdCard.tsx",
      "components/mypage/community/MypageCommunityPostsList.tsx",
      "components/mypage/community-activity/CommunityActivityHubView.tsx",
      "components/community/CommunityMyHubClient.tsx",
      "components/users/PublicUserProfileView.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toContain("openCommunityPost(");
      expect(src, f).not.toMatch(/router\.push\(philifeAppPaths\.post\(/);
    }
  });

  it("내 글 주제 이름 = 화면 언어 (예전: topic_name 한국어만)", () => {
    const src = read("components/mypage/community/MypageCommunityPostsList.tsx");
    expect(src).toContain("resolveCommunityTopicUILabel(language, p.topic_name, p.topic_name_en, p.topic_slug)");
    expect(src).not.toContain("{p.topic_name ? <span>{p.topic_name}</span> : null}");
  });

  it("셸에 첫 화면 층 1번 · 그 글로 도착하는 전환은 움직임 없음 (이중 움직임 막기, §6 15번)", () => {
    expect(read("components/layout/ConditionalAppShell.tsx").match(/<CommunityPostEntrySeedLayerLazy \/>/g)?.length).toBe(1);
    expect(read("components/route-transition/useRouteTransitionDirection.ts")).toContain(
      'isCommunityPostSeedLayerShowingPath(pathKey) ? "none" : nextKind'
    );
  });
});

describe("읽기 화면 요청 (§6-2 13·14번)", () => {
  it("알림 정리 중복 호출 삭제 · 읽음은 회원만 (예전: 회원 글 열기마다 clear 1번 + 비회원 401, N5·N6)", () => {
    const detail = read("components/community/CommunityDetail.tsx");
    expect(detail).not.toContain(`fetch("/api/me/notification-targets/clear"`);
    expect(detail).toMatch(/if \(!postId \|\| !viewerIsMember\) return;/);
    expect(detail).toContain('const viewerIsMember = membership.status === "member";');
    expect(detail).toContain("markCommunityPostDetailPainted(post.id)");
    /** 서버가 읽음 처리 안에서 정리한다 — 그 경로가 남아 있어야 정리가 빠지지 않는다 */
    expect(read("lib/notifications/pipeline/notify-read-service.ts")).toContain("clearTargetsAfterThreadReadBestEffort(sb, userId");
    expect(read("lib/notifications/notification-target-read-bridge.ts")).toMatch(/threadType === "community_post"[\s\S]{0,200}clearNotificationTarget/);
  });

  it("글 조회와 광고 여부를 동시에 (예전: 글 뒤 직렬, N4)", () => {
    const page = read("app/(main)/philife/[postId]/page.tsx");
    expect(page).toContain("await Promise.all([loadPhilifePostForRequest(seg), promotionLivePromise])");
  });
});

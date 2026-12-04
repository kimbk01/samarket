// @vitest-environment jsdom
/**
 * 하단 탭 진입 깜박임 3곳 · telRING 미리받기 (설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 판 2 ·
 * Owner 「승인, 구현」 2026-12-04). 실기 12-04 22:39 PHT (Xiaomi zxzx11, 운영 ca1d91a):
 * - DIPICK: 뼈대 → 빈 화면 0.3~0.5초 → 화면 → 배너가 아래를 밂
 * - telRING: 뼈대 → 머리줄만 있는 빈 목록 0.75초 → 목록 · 목록 열 때마다 방 24개 미리받기(23:07:39 PHT 운영 기록)
 * - 라운지(마켓): 사진 격자 뼈대 → 흰 스피너 1.2초 → 카드
 * 각 시험은 고치기 전 코드에서 실패한다(「구조 확인」 표시가 붙은 것은 소스 문자열 확인).
 */
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeStoredStoresHomeBoardHeight } from "@/lib/stores/stores-home-first-fold-memory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const queueCalls: string[] = [];
const snapshotCalls: string[] = [];
vi.mock("@/lib/community-messenger/room-prefetch-queue", () => ({
  enqueueRoomPrefetch: (id: string) => {
    queueCalls.push(id);
  },
}));
vi.mock("@/lib/community-messenger/room-snapshot-cache", () => ({
  prefetchCommunityMessengerRoomSnapshot: (id: string) => {
    snapshotCalls.push(id);
    return Promise.resolve();
  },
}));
vi.mock("@/lib/community-messenger/stores/messenger-realtime-store", () => ({
  primeMessengerRoomEntrySnapshot: () => {},
}));
vi.mock("@/lib/community-messenger/room/cm-room-route-chunk-warm", () => ({
  mapArmPrefetchSourceToChunkWarm: () => "x",
  warmCommunityMessengerRoomRouteChunks: () => {},
}));
vi.mock("@/components/community-messenger/CommunityMessengerRoomClient", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/notifications/Tier1NotificationAnchor", () => ({
  Tier1NotificationAnchor: () => <span data-testid="bell" />,
}));

import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";
import { StoresHomeBoardPlaceholder } from "@/components/layout/hub-skeleton-parts";
import { ChatListPendingRows } from "@/components/community-messenger/MessengerHubPendingParts";
import { MarketListPendingGrid } from "@/components/market/MarketListPendingGrid";
import { DibaySecondaryTabRowSkeleton } from "@/components/ui/DibaySecondaryTabRowSkeleton";
import { armMessengerRoomRoutePrefetch } from "@/lib/community-messenger/room/arm-messenger-room-route-prefetch";

const read = (p: string) => readFileSync(p, "utf8");

beforeEach(() => {
  queueCalls.length = 0;
  snapshotCalls.length = 0;
  window.localStorage.clear();
  /** 회원 기기(로그인 쿠키 있음) — 쿠키가 없으면 DIPICK 첫 화면 자리는 손님 카드다(재감사 측정 DIPICK) */
  document.cookie = "sb-test-auth-token=x; path=/";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("DIPICK — 하단 탭 뼈대와 화면 대기가 같은 칸, 빈 화면 없음", () => {
  it("하단 탭 뼈대 = 업종판 → 배너(실제 비율) → 매장 칸, 검색창 막대 없음", () => {
    const html = renderToStaticMarkup(<BottomNavHubSkeleton hub="delivery" targetPath="/stores" />);
    const board = html.indexOf("data-delivery-home-board-skeleton");
    const hero = html.indexOf('data-stores-home-hero="loading"');
    const feed = html.indexOf('data-stores-home-feed-pending-blank="true"');
    expect(board).toBeGreaterThan(-1);
    expect(hero).toBeGreaterThan(board);
    expect(feed).toBeGreaterThan(hero);
    expect(html).toContain("aspect-ratio:39 / 16");
    expect(html).toContain("max-w-[768px]");
    expect(html).not.toContain("h-11 w-full");
    expect(html).not.toContain("animate-pulse");
    // 하단 탭 뼈대에는 첫 그림 측정 표시를 달지 않는다(측정이 뼈대 시점으로 앞당겨지지 않게)
    expect(html).not.toContain('data-stores-perf="hero"');
  });

  it("업종판 자리 = 실제 판 규격(탭 줄·46px 아이콘 2줄·줄 간격 14·아래 8px 띠), 196px 고정 아님", () => {
    const html = renderToStaticMarkup(<StoresHomeBoardPlaceholder />);
    expect(html).not.toContain("h-[196px]");
    expect(html).toContain("pt-[14px]");
    expect(html).toContain("pb-[8px]");
    expect(html).toContain("gap-y-[14px]");
    expect(html).toContain("h-[16.25px]");
    expect(html).toContain("h-2 w-full bg-[#F3F5F7]");
    const real = read("components/stores/home/hub/DeliveryHomeMenuBoard.tsx");
    for (const cls of ["pt-[14px]", "pb-[8px]", "gap-y-[14px]", "py-[14px]", "h-[46px] w-[46px]", "text-[13px] leading-tight", "h-2 w-full bg-[#F3F5F7]"]) {
      expect(real).toContain(cls);
    }
  });

  it("이 기기가 마지막으로 그린 판 높이·배너 0개를 뼈대가 따른다", async () => {
    /** 지금 조건(폭 구간·언어·글자 배율) 키로 남긴 높이만 쓴다 — 남은 위험 설계 판 2 §2-E-4 */
    writeStoredStoresHomeBoardHeight(319);
    window.localStorage.setItem("samarket:stores-home-hero-count:v1", "0");
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => {
      root.render(<BottomNavHubSkeleton hub="delivery" targetPath="/stores" />);
    });
    expect(host.innerHTML).toContain("height: 319px");
    expect(host.innerHTML).not.toContain('data-stores-home-hero="loading"');
    await act(async () => root.unmount());
  });

  it("구조 확인 — 업종판은 그린 높이를 남기고, 판 자리는 그 높이로 그린다", () => {
    const src = read("components/stores/home/hub/DeliveryHomeMenuBoard.tsx");
    expect(src).toContain("writeStoredStoresHomeBoardHeight(el.getBoundingClientRect().height)");
    expect(src).toContain("return <StoresHomeBoardPlaceholder heightPx={storedBoardHeight} />;");
    expect((src.match(/<section ref=\{boardRef\}/g) ?? []).length).toBe(2);
  });

  it("이 기기가 마지막으로 받은 상태가 매장 모집 중이면 큰 모집 배너 자리", async () => {
    window.localStorage.setItem(
      "dibay:delivery-launch-state:v1",
      JSON.stringify({ mode: "recruiting", freeUntil: null, freePromoActive: false, fabEnabled: true, content: {} })
    );
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => {
      root.render(<BottomNavHubSkeleton hub="delivery" targetPath="/stores" />);
    });
    expect(host.innerHTML).toContain("data-stores-home-recruiting-placeholder");
    expect(host.innerHTML).toContain("data-delivery-recruiting-hero");
    expect(host.innerHTML).toContain('data-delivery-recruiting-dim="1"');
    expect(host.querySelector("[data-delivery-recruiting-dim] [data-delivery-home-board-skeleton]")).not.toBeNull();
    await act(async () => root.unmount());
  });

  it("구조 확인 — 화면 대기 세 칸이 같은 부품(흰 상자·140px 빈 상자·빈칸 제거)", () => {
    const board = read("components/stores/home/hub/DeliveryHomeMenuBoard.tsx");
    expect(board).toContain("return <StoresHomeBoardPlaceholder heightPx={storedBoardHeight} />;");
    expect(board).not.toContain('h-[196px] w-full bg-white" aria-busy');
    const hero = read("components/stores/home/hub/StoresHomeHeroBanner.tsx");
    expect(hero).toContain("return <StoresHomeHeroPlaceholder />;");
    expect(hero).not.toContain("min-h-[140px] max-h-[180px]");
    const hub = read("components/stores/home/hub/StoresHomeHub.tsx");
    expect(hub).toContain("<StoresHomeFeedCardsPlaceholder />");
    expect(hub).not.toContain("function StoresHomeFeedPendingBlank");
  });

  it("구조 확인 — 배달 오픈 상태는 그리기 전(layout effect)에 넣는다 · 모집 배너 자리가 한 틀 비던 원인", () => {
    const src = read("lib/delivery/launch/use-delivery-launch-state.ts");
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{\s*if \(!enabled\) return;\s*const peek = peekDeliveryLaunchState/);
  });
});

describe("DIPICK 업종판 — 5분 지난 캐시도 먼저 그린다", () => {
  it("만료 뒤: 만료 무관 읽기는 값, 「새 값만」 읽기는 null", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
    const body = { ok: true, categories: [{ id: "c1", slug: "food", name: "음식" }], topics: [] };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const api = await import("@/lib/stores/store-delivery-api-client");
    await api.fetchStoresTaxonomyDeduped({ language: "ko" });
    expect(api.peekStoresTaxonomyClientCache("ko")).not.toBeNull();
    vi.setSystemTime(new Date("2026-12-04T15:06:00Z"));
    expect(api.peekStoresTaxonomyClientCache("ko")).toBeNull();
    expect(api.isStoresTaxonomyClientCacheFresh("ko")).toBe(false);
    expect(api.peekStoresTaxonomyClientCacheAnyAge("ko")?.status).toBe(200);
    // 다시 받기가 실패해도 지난 성공 값은 남는다(먼저 그리는 값이 끊기지 않게)
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    await api.fetchStoresTaxonomyDeduped({ language: "ko" });
    expect(api.peekStoresTaxonomyClientCacheAnyAge("ko")?.status).toBe(200);
    expect(api.peekStoresTaxonomyClientCache("ko")).toBeNull();
    vi.unstubAllGlobals();
  });
  it("구조 확인 — 업종판 첫 그림은 만료 무관 읽기", () => {
    expect(read("components/stores/home/hub/DeliveryHomeMenuBoard.tsx")).toContain(
      "readStoresHomeTaxonomyFromClientCacheAnyAge(language)"
    );
  });
});

describe("라운지(마켓) — 흰 스피너 대신 같은 사진 격자", () => {
  it("하단 탭 뼈대와 목록 대기 격자가 같은 모양(카드 6장·같은 틀)", () => {
    const hub = renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath="/market" />);
    const list = renderToStaticMarkup(<MarketListPendingGrid marker="list-pending" />);
    const ulClass = (h: string) => /<ul class="([^"]+)"/.exec(h)?.[1];
    expect(ulClass(list)).toBe(ulClass(hub));
    expect((list.match(/<li/g) ?? []).length).toBe(12);
    expect((list.match(/<li>/g) ?? []).length).toBe(6);
  });
  it("구조 확인 — HomeProductList 대기는 격자 부품, 스피너 없음", () => {
    const src = read("components/home/HomeProductList.tsx");
    expect(src).toContain('<MarketListPendingGrid marker="list-pending" />');
    expect(src).not.toContain("NonSkeletonLoadingState");
    expect(src).not.toContain("<DibaySpinner");
  });
});

describe("telRING — 머리줄만 있는 빈 목록 없음", () => {
  it("목록 줄: 일반 72px·둥근 48px 사진, 거래 84px·주문 72px 네모 사진 (실제 줄과 같은 크기)", () => {
    const avatar = renderToStaticMarkup(<ChatListPendingRows count={2} />);
    expect(avatar).toContain("rounded-full");
    expect(avatar).toContain("h-[72px]");
    expect(avatar).toContain("h-12 w-12");
    const trade = renderToStaticMarkup(<ChatListPendingRows count={2} variant="trade" />);
    expect(trade).toContain('data-chat-list-pending-rows="square"');
    expect(trade).toContain("h-[84px]");
    expect(trade).not.toContain("rounded-full");
    expect(renderToStaticMarkup(<ChatListPendingRows count={1} variant="delivery" />)).toContain("h-[72px]");
    const css = read("app/messenger-presentation.css");
    expect(css).toMatch(/--cm-list-row-min-h: 72px;\s*--cm-list-row-max-h: 72px;\s*--cm-list-avatar: 48px;/);
  });
  it("하단 탭 뼈대 채팅 = 둥근 3칸 묶음 + 전체·거래·주문 + 같은 목록 줄 + 태블릿 목록 칸 폭 · 가짜 제목 줄 없음", () => {
    const html = renderToStaticMarkup(<BottomNavHubSkeleton hub="chat" targetPath="/community-messenger?section=chats&from=home" />);
    expect(html).toContain('data-chat-list-pending-rows="avatar"');
    expect(html).toContain("data-cm-section-tabs-placeholder");
    expect(html).toContain('data-chat-hub-pillar-row="all"');
    expect(html).not.toContain("data-dibay-tab-row-skeleton");
    expect(html).not.toContain("h-6 w-24");
    expect(html).toContain("min-[768px]:w-[clamp(360px,35vw,470px)]");
  });
  it("하단 탭 뼈대 채팅 머리 = 주소의 탭·필터와 같은 줄", () => {
    const shapeOf = (path: string) => {
      const html = renderToStaticMarkup(<BottomNavHubSkeleton hub="chat" targetPath={path} />);
      return [
        /data-chat-hub-section-tabs="(\w+)"/.exec(html)?.[1],
        /data-chat-hub-pillar-row="(\w+)"/.exec(html)?.[1],
      ].join("/");
    };
    expect(shapeOf("/community-messenger?section=chats")).toBe("all/all");
    expect(shapeOf("/community-messenger?section=chats&filter=unread")).toBe("all/none");
    expect(shapeOf("/community-messenger?section=chats&inbox=unread")).toBe("all/split");
    expect(shapeOf("/community-messenger?section=call_logs")).toBe("all/none");
    expect(shapeOf("/community-messenger?section=archive")).toBe("split/none");
    const friends = renderToStaticMarkup(<BottomNavHubSkeleton hub="chat" targetPath="/community-messenger?section=friends" />);
    expect(friends).toContain("data-cm-pending-friend-search");
  });
  it("구조 확인 — 화면 대기 목록 탭 줄 수 = 실제 화면 조건(휴대폰 보관함 0 · 대화+칩 전체+요약 2)", () => {
    const src = read("components/community-messenger/CommunityMessengerHomeListPane.tsx");
    expect(src).toContain('(props.mainSection === "archive" && !isSplitViewportForPending) ? 0');
    expect(src).toContain('inboxKindToChatListChip(props.chatInboxFilter, props.chatKindFilter) === "all"');
    expect(src).toContain('friendSearchRow={props.pendingSectionTabs === true && props.mainSection === "friends"}');
  });
  it("구조 확인 — 화면 대기 목록도 같은 머리 부품·태블릿 칸 폭·실제 줄 크기", () => {
    const src = read("components/community-messenger/CommunityMessengerHomeListPane.tsx");
    expect(src).toContain("{showCompactSkeleton ? (\n          <CommunityMessengerHomePendingList");
    expect(src).toContain("splitPane={props.splitLayoutMode !== \"list-only\"}");
    expect(src).toContain("${splitPane ? MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS : \"\"}");
    expect(src).toContain("<ChatHubListPanePending");
    expect(src).toContain('data-cm-home-skeleton="true"');
    expect(read("components/community-messenger/CommunityMessengerHome.tsx")).toContain(
      "pendingSectionTabs={listAwaitingCritical && !authRequired && !fromPhilifeHeaderStack && pillar == null}"
    );
    expect(src).not.toContain("{props.loading && !canRenderList ? <CommunityMessengerHomePendingBlank />");
  });
});

describe("telRING 미리받기 — 화면에 보인 줄은 줄 서기만, 묶음 28개 없음", () => {
  const router = { prefetch: vi.fn() };
  it("화면 들어옴: 줄에만 넣고 바로 받기·방 화면 미리받기 안 함", () => {
    router.prefetch.mockClear();
    armMessengerRoomRoutePrefetch({ roomId: "r1", href: "/community-messenger/rooms/r1", router, source: "intersection" });
    expect(queueCalls).toEqual(["r1"]);
    expect(snapshotCalls).toEqual([]);
    expect(router.prefetch).not.toHaveBeenCalled();
  });
  it("손가락이 닿은 방(누름·올림)은 지금처럼 바로 받음", () => {
    router.prefetch.mockClear();
    armMessengerRoomRoutePrefetch({ roomId: "r2", href: "/community-messenger/rooms/r2", router, source: "pointerdown" });
    armMessengerRoomRoutePrefetch({ roomId: "r3", href: "/community-messenger/rooms/r3", router, source: "pointerenter" });
    expect(snapshotCalls).toEqual(["r2", "r3"]);
    expect(router.prefetch).toHaveBeenCalledTimes(2);
  });
  it("구조 확인 — 목록 위 28개 묶음 넣기 제거", () => {
    expect(read("components/community-messenger/CommunityMessengerHome.tsx")).not.toContain("listPrefetchSeedSig");
    expect(read("lib/community-messenger/room-prefetch-queue.ts")).not.toContain("MESSENGER_HOME_LIST_PREFETCH_SEED_COUNT =");
  });
});

describe("상단 탭 줄 자리 — 깜빡임 없음", () => {
  it("막대에 animate-pulse 없음", () => {
    expect(renderToStaticMarkup(<DibaySecondaryTabRowSkeleton bordered />)).not.toContain("animate-pulse");
  });
});

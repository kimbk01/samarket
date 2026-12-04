// @vitest-environment jsdom
/**
 * 감사 `lounge-entry-full-audit` §3 2단계 — 마켓 화면 요청 정리.
 * B8 기기 목록 저장본 상한 · B1 상세 미리받기(일괄 제거·누름은 본문까지) · B3 판매 상태 확인 1번 · B5 마켓 진입 예열 2건 제거.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { HOME_POSTS_LOCAL_MAX_KEYS, primeHomePostsCache } from "@/lib/posts/getPostsForHome";

const PREFIX = "samarket:home-posts:local:v1:";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("B8 기기 목록 저장본 상한", () => {
  it(`조건을 여러 번 바꿔도 최근 ${HOME_POSTS_LOCAL_MAX_KEYS}개만 남는다 (고치기 전: 계속 쌓임)`, () => {
    const post = { id: "p1", title: "t" } as never;
    for (let i = 0; i < HOME_POSTS_LOCAL_MAX_KEYS + 4; i++) {
      primeHomePostsCache({ page: 1, sort: "latest", lguCityId: `lgu-${i}` } as never, {
        posts: [post],
        hasMore: false,
        favoriteMap: {},
      } as never);
    }
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
    expect(keys.length).toBe(HOME_POSTS_LOCAL_MAX_KEYS);
  });
});

describe("구조 확인", () => {
  const list = readFileSync("components/home/HomeProductList.tsx", "utf8");
  it("B1 홈 목록의 한가할 때 상세 일괄 미리받기 없음 · 카드 누름 미리받기는 본문까지", () => {
    expect(list).not.toMatch(/router\.prefetch\(`\/post\//);
    const card = readFileSync("components/post/PostCard.tsx", "utf8");
    expect(card).toContain('const POST_DETAIL_PREFETCH_FULL = { kind: "full" }');
    /** 2026-12-04 급증: 누름 미리받기는 `usePressIntentPrefetch` 1곳(누르고 있을 때만) */
    expect(card.match(/prefetchTradePostDetailFull\(router, detailHref\)/g)?.length).toBe(1);
  });
  it("B3 저장본 첫 그림은 조용한 새로 받기가 확인을 못 했을 때만 판매 상태를 따로 확인", () => {
    expect(list.match(/if \(!reconciled\) void reconcileVisibleRowsWithServer\(\);/g)?.length).toBe(2);
    expect(list).not.toContain("queueMicrotask(() => void reconcileVisibleRowsWithServer());\n      queueMicrotask(() => void refreshSilentRef.current?.());");
  });
  it("B5 마켓 진입 예열에서 거래 건수·거래 채팅 목록 제외", () => {
    const warm = readFileSync("lib/app/warm-main-shell-data.ts", "utf8");
    expect(warm).not.toContain("fetchTradeHistoryCounts(");
    expect(warm).not.toContain("warmTradeChatRoomsClient(");
  });
});

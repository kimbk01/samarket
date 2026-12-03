// @vitest-environment jsdom
/**
 * 피드 배너 광고 풀 — 당겨서 새로고침이 풀을 1회 다시 받는다 (2026-12-01 운영 Samsung: API 풀 2개인데 화면은 1개 ·
 * 풀 재조회 시각 = 광고 끝 시각이라 새로 켠 광고가 다시 열기 전까지 안 나옴).
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const resumeTasks: AppResumeTask[] = [];
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    resumeTasks.push(task);
    return () => {
      const i = resumeTasks.indexOf(task);
      if (i >= 0) resumeTasks.splice(i, 1);
    };
  },
}));

import { FEED_AD_RESHUFFLE_MIN_HIDDEN_MS,
  FEED_AD_POOL_RESUME_MIN_HIDDEN_MS, useFeedAdPool, type FeedAdPoolGate } from "@/lib/ads/use-feed-ad-pool";
import { getOrCreateFeedAdSessionId, renewFeedAdSessionId } from "@/lib/ads/feed-ad-session";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn();
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
const QUERY = "domain=trade&placement=TRADE_HOME&pool=1";
const resp = (ids: string[]) => ({
  ok: true,
  json: async () => ({ campaigns: ids.map((id) => ({ id })), validUntil: "2026-12-14T00:00:00Z" }),
});

const apiRef: { current: { pool: unknown[] | null; refresh: () => void } | null } = { current: null };
function Harness({ query, gate, onLongResume }: { query: string | null; gate?: FeedAdPoolGate; onLongResume?: () => void }) {
  const r = useFeedAdPool(query, gate, onLongResume ? { onLongResume } : undefined);
  useEffect(() => {
    apiRef.current = r;
  });
  return null;
}

function memoryGate(): FeedAdPoolGate & { loaded: Set<string> } {
  const loaded = new Set<string>();
  return { loaded, isFresh: (k) => loaded.has(k), markLoaded: (k) => void loaded.add(k), reset: () => loaded.clear() };
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  apiRef.current = null;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("useFeedAdPool", () => {
  it("처음 1회 받고 · 당겨서 새로고침(refresh) = 풀 요청 1회 추가 · 새 풀(새로 켠 광고 포함)로 바뀐다", async () => {
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    act(() => root.render(<Harness query={QUERY} />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(`/api/feed-ads/active?${QUERY}`);
    expect(apiRef.current!.pool).toEqual([{ id: "a" }]);

    fetchMock.mockResolvedValueOnce(resp(["a", "b"]));
    await act(async () => apiRef.current!.refresh());
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(apiRef.current!.pool).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("라운지(재진입 60초 기록): 같은 차례면 다시 받지 않지만 refresh 는 기록을 지우고 1회 받는다", async () => {
    const gate = memoryGate();
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    act(() => root.render(<Harness query="domain=community&placement=COMMUNITY_HOME&pool=1" gate={gate} />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 같은 조건 다시 그리기 — 다시 받지 않음
    act(() => root.render(<Harness query="domain=community&placement=COMMUNITY_HOME&pool=1" gate={gate} />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const reset = vi.spyOn(gate, "reset");
    fetchMock.mockResolvedValueOnce(resp(["a", "b"]));
    await act(async () => apiRef.current!.refresh());
    await flush();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(apiRef.current!.pool).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("복귀 작업 1개(60초 조건) — 30분 이상 숨김이면 다시 섞기 1회 + 풀 요청 1회(브라우저 캐시 건너뜀)", async () => {
    const onLongResume = vi.fn();
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    act(() => root.render(<Harness query={QUERY} onLongResume={onLongResume} />));
    await flush();
    expect(resumeTasks).toHaveLength(1);
    expect(resumeTasks[0]).toMatchObject({ lane: "background", auth: "none", minHiddenMs: FEED_AD_POOL_RESUME_MIN_HIDDEN_MS });
    expect(FEED_AD_RESHUFFLE_MIN_HIDDEN_MS).toBe(30 * 60 * 1000);
    expect(FEED_AD_POOL_RESUME_MIN_HIDDEN_MS).toBe(60 * 1000);

    fetchMock.mockResolvedValueOnce(resp(["a", "b"]));
    await act(async () => {
      await resumeTasks[0].run({ epoch: 1, hiddenMs: 31 * 60 * 1000, signal: new AbortController().signal, source: "t", session: "fresh", trigger: "resume" });
    });
    await flush();
    expect(onLongResume).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.cache).toBe("reload");
    expect(apiRef.current!.pool).toEqual([{ id: "a" }, { id: "b" }]);
    act(() => root.unmount());
    expect(resumeTasks).toHaveLength(0);
    root = createRoot(host);
  });

  it("광고 감사 2026-12-01: 2분 숨김 뒤 복귀 = 섞지 않고 풀만 다시 받는다(어드민에서 정지한 배너가 빠짐)", async () => {
    const onLongResume = vi.fn();
    fetchMock.mockResolvedValueOnce(resp(["a", "stopped"]));
    act(() => root.render(<Harness query={QUERY} onLongResume={onLongResume} />));
    await flush();
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    await act(async () => {
      await resumeTasks[0].run({ epoch: 1, hiddenMs: 2 * 60 * 1000, signal: new AbortController().signal, source: "t", session: "fresh", trigger: "resume" });
    });
    await flush();
    expect(onLongResume).not.toHaveBeenCalled();
    expect(apiRef.current!.pool).toEqual([{ id: "a" }]);
  });

  it("다시 섞기 콜백이 없어도 복귀 다시 받기는 등록한다", async () => {
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    act(() => root.render(<Harness query={QUERY} />));
    await flush();
    expect(resumeTasks).toHaveLength(1);
  });

  it("광고 감사 2026-12-01: 조건(탭)을 바꾸면 새 응답 전에는 직전 탭 풀을 주지 않는다", async () => {
    fetchMock.mockResolvedValueOnce(resp(["topic-only"]));
    act(() => root.render(<Harness query={QUERY} />));
    await flush();
    expect(apiRef.current!.pool).toEqual([{ id: "topic-only" }]);
    let release: (v: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (release = r)));
    act(() => root.render(<Harness query={`${QUERY}&topicSlug=other`} />));
    expect(apiRef.current!.pool).toBeNull();
    await act(async () => {
      release(resp(["all"]));
    });
    await flush();
    expect(apiRef.current!.pool).toEqual([{ id: "all" }]);
  });

  it("광고 끝 시각 다시 받기도 브라우저 HTTP 캐시를 건너뛴다(재감사)", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ campaigns: [{ id: "a" }], validUntil: new Date(Date.now() + 60_000).toISOString() }),
      });
      act(() => root.render(<Harness query={QUERY} />));
      await flush();
      fetchMock.mockResolvedValueOnce(resp([]));
      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.cache).toBe("reload");
    } finally {
      vi.useRealTimers();
    }
  });

  it("당겨서 새로고침은 브라우저 HTTP 캐시를 건너뛴다", async () => {
    fetchMock.mockResolvedValueOnce(resp(["a"]));
    act(() => root.render(<Harness query={QUERY} />));
    await flush();
    fetchMock.mockResolvedValueOnce(resp(["a", "new"]));
    act(() => apiRef.current!.refresh());
    await flush();
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.cache).toBe("reload");
    expect(apiRef.current!.pool).toEqual([{ id: "a" }, { id: "new" }]);
  });

  it("광고 자리 없음(query null) = 풀 비움 · 요청 없음", async () => {
    act(() => root.render(<Harness query={null} />));
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(apiRef.current!.pool).toBeNull();
  });

  it("섞기 씨앗: 당겨서 새로고침의 세션 id 새로 만들기 = 다른 씨앗", () => {
    const before = getOrCreateFeedAdSessionId("trade:home");
    renewFeedAdSessionId("trade:home");
    expect(getOrCreateFeedAdSessionId("trade:home")).not.toBe(before);
  });
});

describe("구조 확인 — 세 화면의 당겨서 새로고침이 같은 풀 훅의 refresh 를 부른다", () => {
  it("라운지 · 마켓 홈 · 마켓 카테고리", async () => {
    const { readFileSync } = await import("node:fs");
    const files = {
      "components/community/CommunityFeed.tsx": "onPhilifePullRefresh",
      "components/home/HomeProductList.tsx": "onPullRefresh",
      "components/post/PostListByCategory.tsx": "onPullRefresh",
    } as const;
    for (const [file, handler] of Object.entries(files)) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toContain("useFeedAdPool(");
      expect(src, file).not.toContain("/api/feed-ads/active?");
      const start = src.indexOf(`const ${handler} = useCallback(`);
      const body = src.slice(start, src.indexOf("}, [", start));
      expect(body, file).toContain("renewFeedAdSessionId(");
      expect(body, file).toContain("refreshFeedAdPool()");
      expect(src, file).toContain("onLongResume: () => {");
    }
  });
});

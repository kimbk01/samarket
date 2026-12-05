// @vitest-environment jsdom
/**
 * 홈 실패 규칙 — 설계 docs/audit/network-error-ui-ssot-audit-2026-12-05.md §7 16~19·20(홈) · 시안 §6③.
 * 16: 내용이 있으면 다시 받기(당겨서 새로고침) 실패에도 카드 유지 · 17: 마켓 칸 연결 복귀 자동 다시 읽기 ·
 * 18: 내용 없이 실패한 칸은 접고, 모든 칸 실패일 때만 실패 화면 1개 · 환율 실패 칸은 띠가 문제를 보이는 동안 숨김 ·
 * 19: 매장 「다시 시도」 연타에 요청 1번 · 20: 다시 시도 Promise 는 다시 읽기가 끝날 때 풀림.
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }));
const tasks: AppResumeTask[] = [];
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    if (task.id === "hub-data-epoch-resume") return () => {};
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/lib/startup/launch-push-destination-pending", () => ({ untilLaunchDestinationSettled: async () => {} }));
const tradesFetch = vi.fn();
vi.mock("@/lib/posts/getPostsForHome", () => ({ getPostsForHome: (...a: unknown[]) => tradesFetch(...a) }));
vi.mock("@/lib/trade/marketplace/client-location-fetch", () => ({
  marketplaceFeedLocationExtrasFromUrlOrSession: () => ({ locationAll: true }),
}));
const feedFetch = vi.fn();
vi.mock("@/lib/philife/fetch-neighborhood-feed-short-ttl", () => ({
  fetchNeighborhoodFeedShortTtl: (...a: unknown[]) => feedFetch(...a),
}));
const shelfLoad = vi.fn();
vi.mock("@/lib/home/home-stores-shelf-client", () => ({
  canStartHomeStoresShelfBeforeMembership: async () => true,
  forgetHomeStoresShelfFetchSingleFlight: () => {},
  loadHomeStoresShelfForPhase: (...a: unknown[]) => shelfLoad(...a),
}));
const rateFetch = vi.fn();
vi.mock("@/lib/exchange/fetchExchangeRates", () => ({ fetchExchangeRatesViaApp: () => rateFetch() }));

import { useHomeTrades } from "@/components/home-hub/HomeTradeRow";
import { useHomePosts } from "@/components/home-hub/HomePostsSection";
import { HomeStoresSection } from "@/components/home-hub/HomeStoresSection";
import { HomeV2Feed } from "@/components/home-hub/v2/HomeV2Feed";
import { HomeInfoStrip } from "@/components/home-hub/HomeInfoStrip";
import { HomeDiscoverFeed } from "@/components/home-hub/HomeDiscoverFeed";
import type { HomeRotationCtl } from "@/components/home-hub/use-home-rotation";
import { emptyHomeRotation } from "@/lib/home/home-rotation";
import { __resetNetworkHealthForTest, evaluateAfterDibayTrouble, noteDibayRequestHealthy } from "@/lib/net/network-health.client";
import type { HomeLayoutConfig } from "@/lib/home/home-layout-contract";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => Promise.resolve());
};
const reconnectCtx = (epoch = 1) => ({
  epoch,
  hiddenMs: null,
  signal: new AbortController().signal,
  source: "online",
  session: "fresh" as const,
  trigger: "reconnect" as const,
});
const resumeCtx = (epoch = 1) => ({ ...reconnectCtx(epoch), source: "visibility", trigger: "resume" as const });
/** 기기 끊김(하단 띠가 연결 문제를 보이는 상태) — `useNetworkNoticeProblem` 이 navigator.onLine 을 본다 */
const setDeviceOnline = (online: boolean) =>
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
const runAllTasks = async (ctx: ReturnType<typeof reconnectCtx> | ReturnType<typeof resumeCtx>) => {
  await act(async () => {
    for (const task of [...tasks]) await task.run(ctx as never);
  });
};
const rotAt = (seq: number): HomeRotationCtl => ({
  mode: "session",
  seq,
  session: emptyHomeRotation(),
  history: emptyHomeRotation(),
  commit: () => {},
});
const tradePost = (id: string) => ({
  id,
  title: id,
  status: "active",
  thumbnail_url: `https://x/${id}.jpg`,
  images: [],
  created_at: new Date().toISOString(),
  price: 100,
});
const feedOk = (ids: string[]) => ({ ok: true, json: async () => ({ posts: ids.map((id) => ({ id, title: id, is_notice: false })) }) });
const layout = {
  trades: { count: 6, sort: "latest", tradeCategoryId: null },
  posts: { count: 3, sort: "latest", topicSlug: null },
  stores: { showCount: 3, menusPerStore: 3 },
} as unknown as HomeLayoutConfig;

beforeEach(() => {
  setDeviceOnline(true);
  tasks.length = 0;
  __resetNetworkHealthForTest();
  tradesFetch.mockReset();
  feedFetch.mockReset();
  shelfLoad.mockReset();
  rateFetch.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("16·17 — 마켓 훅", () => {
  const api: { current: ReturnType<typeof useHomeTrades> | null } = { current: null };
  function TradesHarness({ seq }: { seq: number }) {
    const r = useHomeTrades({ config: layout.trades, rot: rotAt(seq), refreshSeq: seq });
    useEffect(() => {
      api.current = r;
    });
    return null;
  }

  it("보이던 상품이 있으면 새로고침 실패에도 상품 유지 · 실패 아님(띠만)", async () => {
    tradesFetch.mockResolvedValueOnce({ posts: [tradePost("a"), tradePost("b")], favoriteMap: {} });
    act(() => root.render(<TradesHarness seq={0} />));
    await flush();
    expect(api.current!.items).toHaveLength(2);
    tradesFetch.mockResolvedValueOnce({ failed: true, posts: [] });
    act(() => root.render(<TradesHarness seq={1} />));
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(api.current!.failed).toBe(false);
    expect(api.current!.items).toHaveLength(2);
    expect(tasks).toHaveLength(0);
  });

  it("내용 없이 실패 → 연결 복귀 작업 등록 · 실행하면 다시 받아 회복", async () => {
    tradesFetch.mockResolvedValueOnce({ failed: true, posts: [] });
    act(() => root.render(<TradesHarness seq={0} />));
    await flush();
    expect(api.current!.failed).toBe(true);
    expect(tasks.map((t) => t.id).some((id) => id.startsWith("retry-on-reconnect:home-trades:"))).toBe(true);
    tradesFetch.mockResolvedValueOnce({ posts: [tradePost("a")], favoriteMap: {} });
    await act(async () => {
      await tasks[0]!.run(reconnectCtx());
    });
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(api.current!.failed).toBe(false);
    expect(api.current!.items).toHaveLength(1);
    expect(tasks).toHaveLength(0);
  });
});

describe("16·20 — 정보 공유 글 훅", () => {
  const api: { current: ReturnType<typeof useHomePosts> | null } = { current: null };
  function PostsHarness({ refreshSeq }: { refreshSeq: number }) {
    const r = useHomePosts({ config: layout.posts, refreshSeq });
    useEffect(() => {
      api.current = r;
    });
    return null;
  }

  it("보이던 글이 있으면 당겨서 새로고침 실패에도 글 유지", async () => {
    feedFetch.mockResolvedValueOnce(feedOk(["p1", "p2"]));
    act(() => root.render(<PostsHarness refreshSeq={0} />));
    await flush();
    feedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    act(() => root.render(<PostsHarness refreshSeq={1} />));
    await flush();
    expect(feedFetch).toHaveBeenCalledTimes(2);
    expect(api.current!.failed).toBe(false);
    expect(api.current!.posts).toHaveLength(2);
  });

  it("다시 시도 Promise 는 다시 읽기가 끝난 뒤에 풀린다", async () => {
    feedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    act(() => root.render(<PostsHarness refreshSeq={0} />));
    await flush();
    let release!: (v: unknown) => void;
    feedFetch.mockReturnValueOnce(new Promise((r) => (release = r)));
    let done = false;
    act(() => {
      void api.current!.retry().then(() => {
        done = true;
      });
    });
    await flush();
    expect(done).toBe(false);
    release(feedOk(["p1"]));
    await flush();
    expect(done).toBe(true);
    expect(api.current!.posts).toHaveLength(1);
  });
});

describe("18 — 홈 v2 칸 접기 · 모든 칸 실패일 때만 실패 화면 1개", () => {
  const render = () =>
    act(() => root.render(<HomeV2Feed layout={layout} news={[]} rot={rotAt(0)} refreshSeq={0} showFeed />));

  it("두 칸 모두 내용 없이 실패 → 실패 화면 1개 · 칸 제목 없음 · 다시 시도 = 두 칸 같이", async () => {
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    render();
    await flush();
    expect(host.querySelectorAll('[data-testid="home-load-failure"]')).toHaveLength(1);
    expect(host.querySelector("[data-home-v2-trades]")).toBeNull();
    expect(host.querySelector("[data-home-v2-posts]")).toBeNull();
    const button = host.querySelector('[data-testid="home-load-failure"] button') as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(feedFetch).toHaveBeenCalledTimes(2);
  });

  it("한 칸만 실패 · 기기 끊김(띠가 문제를 보임) → 그 칸은 접히고 실패 화면 없음", async () => {
    setDeviceOnline(false);
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockResolvedValue(feedOk(["p1"]));
    render();
    await flush();
    expect(host.querySelector('[data-testid="home-load-failure"]')).toBeNull();
    expect(host.querySelector('[data-testid="home-trades-load-failure"]')).toBeNull();
    expect(host.querySelector("[data-home-v2-trades]")).toBeNull();
    expect(host.querySelector("[data-home-v2-post]")).not.toBeNull();
  });

  it("끊긴 동안 접힌 칸 — 연결이 돌아온 순간 실패 화면이 끼었다 빠지지 않는다(칸이 두 번 움직이지 않음 · 재감사)", async () => {
    setDeviceOnline(false);
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockResolvedValue(feedOk(["p1"]));
    render();
    await flush();
    expect(host.querySelector("[data-home-v2-trades-failure]")).toBeNull();
    setDeviceOnline(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
      noteDibayRequestHealthy(); // DIBAY 확인 요청 성공 = 판정 정상
    });
    expect(host.querySelector("[data-home-v2-trades-failure]")).toBeNull();
  });

  it("한 칸만 실패 · 연결 정상(서버 500 등) → 그 칸 자리에 작은 실패 화면 · 다시 시도 = 그 칸만 (재감사 낮음 5)", async () => {
    // 고치기 전: 띠도 안 뜨는데 마켓 칸이 안내 없이 통째로 사라짐
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockResolvedValue(feedOk(["p1"]));
    render();
    await flush();
    expect(host.querySelector('[data-testid="home-load-failure"]')).toBeNull();
    const box = host.querySelector('[data-home-v2-trades-failure] [data-testid="home-trades-load-failure"]');
    expect(box).not.toBeNull();
    expect(host.querySelector("[data-home-v2-post]")).not.toBeNull();
    await act(async () => {
      (box!.querySelector("button") as HTMLButtonElement).click();
    });
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(feedFetch).toHaveBeenCalledTimes(1);
  });

  it("칸 실패 화면이 떠 있을 때 앱 복귀(숨김 → 보임) 1번 = 마켓 요청 1번 (실패 화면이 자동 다시 읽기를 겹쳐 등록하지 않음)", async () => {
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockResolvedValue(feedOk(["p1"]));
    render();
    await flush();
    expect(host.querySelector('[data-testid="home-trades-load-failure"]')).not.toBeNull();
    expect(tasks).toHaveLength(1);
    await runAllTasks(resumeCtx());
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
  });
});

describe("18 — 홈 v1 피드: 동네 글·마켓·DIPICK", () => {
  const render = (isMember: boolean) =>
    act(() =>
      root.render(
        <HomeDiscoverFeed
          layout={layout}
          tradeCategories={[]}
          storeCategories={[]}
          isMember={isMember}
          membershipChecking={false}
          rot={rotAt(0)}
          refreshSeq={0}
        />
      )
    );

  it("세 칸 모두 내용 없이 실패 → 실패 화면 1개 · 칸 제목 없음 · 다시 시도 = 세 칸 같이", async () => {
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    shelfLoad.mockResolvedValue({ action: "apply", outcome: { kind: "error" } });
    render(true);
    await flush();
    expect(host.querySelectorAll('[data-testid="home-load-failure"]')).toHaveLength(1);
    expect(host.querySelector("[data-home-shelf]")).toBeNull();
    expect(host.querySelector("[data-home-stores]")).toBeNull();
    const button = host.querySelector('[data-testid="home-load-failure"] button') as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(feedFetch).toHaveBeenCalledTimes(2);
    expect(shelfLoad).toHaveBeenCalledTimes(2);
  });

  it("비회원(DIPICK 안내 카드) → 안내 카드는 데이터 칸이 아님: 글·마켓 둘 다 실패면 실패 화면 1개 + 안내 카드 유지 (재감사 결함 6)", async () => {
    // 고치기 전: 안내 카드를 실패 안 한 칸으로 세어 실패 화면 없이 빈 홈(안내 카드만)
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    feedFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    render(false);
    await flush();
    expect(host.querySelectorAll('[data-testid="home-load-failure"]')).toHaveLength(1);
    expect(host.querySelector("[data-home-shelf]")).toBeNull();
    expect(host.querySelector("[data-home-stores-gate]")).not.toBeNull();
    const button = host.querySelector('[data-testid="home-load-failure"] button') as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
    expect(feedFetch).toHaveBeenCalledTimes(2);
    expect(shelfLoad).not.toHaveBeenCalled();
  });

  it("비회원 · 한 칸만 실패 · 기기 끊김 → 그 칸만 접히고 실패 화면 없음", async () => {
    setDeviceOnline(false);
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    render(false);
    await flush();
    expect(host.querySelector('[data-testid="home-load-failure"]')).toBeNull();
    expect(host.querySelector('[data-testid="home-trades-load-failure"]')).toBeNull();
    expect(host.querySelector('[data-home-shelf="trade"]')).toBeNull();
    expect(host.querySelector("[data-home-stores-gate]")).not.toBeNull();
  });

  it("비회원 · 한 칸만 실패 · 연결 정상 → 그 칸 자리에 작은 실패 화면 · 홈 실패 화면 없음 (재감사 낮음 5)", async () => {
    tradesFetch.mockResolvedValue({ failed: true, posts: [] });
    render(false);
    await flush();
    expect(host.querySelector('[data-testid="home-load-failure"]')).toBeNull();
    expect(host.querySelector('[data-home-shelf-failure="trade"] [data-testid="home-trades-load-failure"]')).not.toBeNull();
    expect(host.querySelector('[data-home-shelf="trade"]')).toBeNull();
    expect(host.querySelector("[data-home-stores-gate]")).not.toBeNull();
    expect(tasks).toHaveLength(1);
    await runAllTasks(resumeCtx());
    await flush();
    expect(tradesFetch).toHaveBeenCalledTimes(2);
  });

  it("회원 · 매장 칸만 실패 · 연결 정상 → 매장 칸 자리에 작은 실패 화면 / 기기 끊김 → 접힘", async () => {
    tradesFetch.mockResolvedValue({ posts: [tradePost("a")], favoriteMap: {} });
    feedFetch.mockResolvedValue(feedOk(["p1"]));
    shelfLoad.mockResolvedValue({ action: "apply", outcome: { kind: "error" } });
    render(true);
    await flush();
    expect(host.querySelector('[data-home-stores-failure] [data-testid="home-stores-load-failure"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="home-load-failure"]')).toBeNull();
    act(() => setDeviceOnline(false));
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    await flush();
    expect(host.querySelector("[data-home-stores-failure]")).toBeNull();
    expect(host.querySelector("[data-home-stores]")).toBeNull();
  });
});

describe("18·19·20 — 매장 칸", () => {
  it("내용 없이 실패 · 접기 지시(띠가 문제·홈 실패 화면) → 칸째 접힘 + 다시 시도 함수 알림 · 연타해도 요청 1번 · Promise 는 끝난 뒤 풀림", async () => {
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "error" } });
    const seen: Array<(() => Promise<void>) | null> = [];
    act(() =>
      root.render(
        <HomeStoresSection
          config={{ showCount: 3, menusPerStore: 3 } as never}
          storeCategories={[]}
          isMember
          rot={rotAt(0)}
          refreshSeq={0}
          onFailureChange={(r) => seen.push(r)}
          collapseFailure
        />
      )
    );
    await flush();
    expect(host.innerHTML).toBe("");
    const retry = seen.at(-1);
    expect(typeof retry).toBe("function");
    let release!: (v: unknown) => void;
    shelfLoad.mockReturnValueOnce(new Promise((r) => (release = r)));
    let done = false;
    await act(async () => {
      void retry!().then(() => {
        done = true;
      });
    });
    expect(seen.at(-1)).toBeNull();
    // 대기 상태로 바뀌어 실패가 풀렸다 — 더 누를 실패 화면이 없고 연결 복귀 작업도 해제
    expect(tasks).toHaveLength(0);
    expect(host.querySelector('[data-home-stores][aria-busy="true"]')).not.toBeNull();
    await flush();
    expect(shelfLoad).toHaveBeenCalledTimes(2);
    expect(done).toBe(false);
    release({ action: "apply", outcome: { kind: "error" } });
    await flush();
    expect(done).toBe(true);
  });

  it("매장이 보이던 뒤 새로고침 실패 → 매장 그대로", async () => {
    const store = {
      id: "s1",
      slug: "s1",
      nameKo: "가게",
      status: "open",
      menus: [{ id: "m1", title: "메뉴", price: 100, discountPrice: null, imageUrl: null }],
      adLabel: false,
    };
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "ok", body: { viewer_gate: "ok", stores: [store] } } });
    const props = { config: { showCount: 3, menusPerStore: 3 } as never, storeCategories: [], isMember: true };
    act(() => root.render(<HomeStoresSection {...props} rot={rotAt(0)} refreshSeq={0} />));
    await flush();
    expect(host.querySelector('[data-home-store="s1"]')).not.toBeNull();
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "error" } });
    act(() => root.render(<HomeStoresSection {...props} rot={rotAt(1)} refreshSeq={1} />));
    await flush();
    expect(shelfLoad).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-home-store="s1"]')).not.toBeNull();
  });
});

describe("최종 감사 2026-12-06 결함 3 — 조건이 바뀐 뒤 실패면 예전 결과를 두지 않는다", () => {
  const store = {
    id: "s1",
    slug: "s1",
    nameKo: "가게",
    status: "open",
    menus: [{ id: "m1", title: "메뉴", price: 100, discountPrice: null, imageUrl: null }],
    adLabel: false,
  };
  it("비회원 「로그인 필요」 카드 → 로그인 → 회원 매장 받기 실패: 카드가 남지 않고 실패(칸 접힘·다시 시도 알림)", async () => {
    const seen: Array<(() => Promise<void>) | null> = [];
    const base = { config: { showCount: 3, menusPerStore: 3 } as never, storeCategories: [], onFailureChange: (r: (() => Promise<void>) | null) => seen.push(r) };
    act(() => root.render(<HomeStoresSection {...base} isMember={false} rot={rotAt(0)} refreshSeq={0} />));
    await flush();
    expect(host.querySelector('[data-home-stores-gate="login_required"]')).not.toBeNull();
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "error" } });
    act(() => root.render(<HomeStoresSection {...base} isMember rot={rotAt(0)} refreshSeq={0} />));
    await flush();
    expect(shelfLoad).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-home-stores-gate]")).toBeNull();
    // 연결 정상 실패 = 칸 자리에 작은 실패 화면(재감사 낮음 5) — 안내 카드는 남지 않는다
    expect(host.querySelector('[data-testid="home-stores-load-failure"]')).not.toBeNull();
    expect(typeof seen.at(-1)).toBe("function");
    expect(tasks).toHaveLength(1); // 연결 복귀 자동 다시 읽기 등록
  });
  it("구성이 바뀐 뒤 받기 실패: 예전 구성 매장이 남지 않는다 · 같은 구성 새로고침 실패는 그대로(위 시험)", async () => {
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "ok", body: { viewer_gate: "ok", stores: [store] } } });
    act(() => root.render(<HomeStoresSection config={{ showCount: 3, menusPerStore: 3 } as never} storeCategories={[]} isMember rot={rotAt(0)} refreshSeq={0} />));
    await flush();
    expect(host.querySelector('[data-home-store="s1"]')).not.toBeNull();
    shelfLoad.mockResolvedValueOnce({ action: "apply", outcome: { kind: "error" } });
    act(() => root.render(<HomeStoresSection config={{ showCount: 2, menusPerStore: 3 } as never} storeCategories={[]} isMember rot={rotAt(0)} refreshSeq={0} />));
    await flush();
    expect(shelfLoad).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-home-store="s1"]')).toBeNull();
  });
});

describe("18 — 환율 실패 칸은 상태 띠가 문제를 보이는 동안 숨김", () => {
  // 날씨 요청은 이 시험 대상이 아니다 — 응답 500 으로 고정(날씨 칸은 실패하면 원래 숨는다)
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const render = () =>
    act(() =>
      root.render(<HomeInfoStrip isMember={false} refreshSeq={0} rateCalcOpen={false} onRateCalcOpenChange={() => {}} />)
    );

  it("연결 정상이면 실패 칸 그대로", async () => {
    rateFetch.mockResolvedValue(null);
    render();
    await flush();
    expect(host.querySelector("[data-home-info-rate-failed]")).not.toBeNull();
  });

  it("띠가 문제(불안정)를 보이면 실패 칸 숨김", async () => {
    rateFetch.mockResolvedValue(null);
    let clock = 0;
    await evaluateAfterDibayTrouble({
      rawFetch: (async () => {
        clock = 9_000;
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
      checkUrl: () => "x",
      now: () => clock,
      stallMs: 8000,
    });
    render();
    await flush();
    expect(host.querySelector("[data-home-info-rate-failed]")).toBeNull();
  });
});

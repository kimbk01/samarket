// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 광고 감사 2026-12-01 이벤트 배너 (마스터 SSOT §3 캐러셀 · §4-4 만료):
 * 손으로 넘김 · 화면 밖이면 자동 넘김 멈춤 · 종료 시각에 다시 받기 · 당겨서 새로고침 다시 받기.
 */

const h = vi.hoisted(() => ({
  ioCallbacks: [] as ((e: { isIntersecting: boolean }[]) => void)[],
  resumeTasks: [] as { run: () => void }[],
}));

vi.mock("@/components/stores/advertising/DeliveryAdBanner", () => ({
  DeliveryAdBanner: (p: { campaignId: string }) => <div data-slide={p.campaignId} />,
}));
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (t: { run: () => void }) => {
    h.resumeTasks.push(t);
    return () => {
      h.resumeTasks = h.resumeTasks.filter((x) => x !== t);
    };
  },
}));
vi.mock("@/lib/platform-promotion-lifecycle/client-record-content-visit", () => ({
  recordPromotionContentVisitClient: () => {},
}));

import { EventPromotionHeroBanner } from "@/components/platform-events/EventPromotionHeroBanner";

const items = (ids: string[], endsAt: string | null = null) => ({
  ok: true,
  items: ids.map((id) => ({ distributionId: id, eventId: `e-${id}`, placement: "TRADE_HOME", domain: "trade", imageUrl: `https://x/${id}.png`, headline: id, href: `/events/e-${id}`, endsAt })),
  validUntil: endsAt,
});

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.ioCallbacks = [];
  h.resumeTasks = [];
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
      h.ioCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  };
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => {});
}
const shown = () => container.querySelector("[data-slide]")?.getAttribute("data-slide");
function touch(type: "touchstart" | "touchend", x: number) {
  const el = container.querySelector("[data-event-promotion-hero-banner]")!;
  const ev = new Event(type, { bubbles: true });
  Object.defineProperty(ev, "changedTouches", { value: [{ clientX: x }] });
  el.dispatchEvent(ev);
}

describe("이벤트 배너 넘김", () => {
  it("손으로 밀면(40px 이상) 다음·앞 장", async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => items(["a", "b", "c"]) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" />));
    await flush();
    expect(shown()).toBe("a");
    await act(async () => {
      touch("touchstart", 200);
      touch("touchend", 120);
    });
    expect(shown()).toBe("b");
    await act(async () => {
      touch("touchstart", 100);
      touch("touchend", 180);
    });
    expect(shown()).toBe("a");
  });

  it("화면 밖이면 자동 넘김이 멈추고, 돌아오면 다시 넘긴다", async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => items(["a", "b"]) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" />));
    await flush();
    await act(async () => {
      for (const cb of h.ioCallbacks) cb([{ isIntersecting: false }]);
    });
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(shown()).toBe("a");
    await act(async () => {
      for (const cb of h.ioCallbacks) cb([{ isIntersecting: true }]);
    });
    await act(async () => {
      vi.advanceTimersByTime(4100);
    });
    expect(shown()).toBe("b");
  });
});

describe("이벤트 배너 다시 받기", () => {
  it("종료 시각이 되면 다시 받아 끝난 배너를 걷는다", async () => {
    const endsAt = new Date(Date.now() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce({ json: async () => items(["a"], endsAt) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" />));
    await flush();
    expect(shown()).toBe("a");
    fetchMock.mockResolvedValueOnce({ json: async () => items([]) });
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shown()).toBeUndefined();
  });

  it("당겨서 새로고침 차례가 바뀌면 다시 받는다(브라우저 캐시 건너뜀) · 앱 복귀 작업 등록", async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => items(["a"]) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" refreshSignal={0} />));
    await flush();
    expect(h.resumeTasks).toHaveLength(1);
    fetchMock.mockResolvedValueOnce({ json: async () => items(["b"]) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" refreshSignal={1} />));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).cache).toBe("reload");
    expect(shown()).toBe("b");
  });

  it("앱 복귀 작업과 당김·섞기 차례가 한꺼번에 와도 요청은 1번(재감사)", async () => {
    fetchMock.mockResolvedValueOnce({ json: async () => items(["a"]) });
    act(() => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" refreshSignal={0} />));
    await flush();
    let release: (v: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (release = r)));
    await act(async () => {
      h.resumeTasks[0]!.run();
      root.render(<EventPromotionHeroBanner placement="TRADE_HOME" refreshSignal={1} />);
    });
    await act(async () => {
      release({ json: async () => items(["b"]) });
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shown()).toBe("b");
  });
});

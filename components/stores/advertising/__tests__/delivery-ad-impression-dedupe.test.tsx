// @vitest-environment jsdom
/**
 * 회전 배너 노출 중복 전송 방지 — 판(광고)이 바뀔 때마다 인스턴스가 새로 생겨도
 * 같은 (노출 토큰 · 시청 세션)은 탭 세션당 1번만 /api/stores/ads/impression 으로 보낸다.
 */
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetDeliveryAdImpressionDedupeForTests,
  useDeliveryAdImpressionObserver,
} from "@/components/stores/advertising/useDeliveryAdEvents";
import { DELIVERY_AD_IMPRESSION_VIEWABILITY } from "@/lib/stores/advertising/delivery-ad-event-contract";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type IoCallback = (entries: Array<Partial<IntersectionObserverEntry>>) => void;
const observers = new Set<IoCallback>();

class FakeIntersectionObserver {
  private cb: IoCallback;
  constructor(cb: IoCallback) {
    this.cb = cb;
  }
  observe() {
    observers.add(this.cb);
    // 붙자마자 화면에 완전히 보임
    this.cb([{ isIntersecting: true, intersectionRatio: 1 }]);
  }
  disconnect() {
    observers.delete(this.cb);
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}

function Slide(props: { token: string; seed: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDeliveryAdImpressionObserver(ref, { enabled: true, exposureToken: props.token, sessionSeed: props.seed });
  return <div ref={ref} />;
}

describe("delivery ad impression — one POST per exposure token per tab session", () => {
  let root: Root;
  let container: HTMLDivElement;
  const beacon = vi.fn((_url: string, _data?: BodyInit | null) => true);

  beforeEach(() => {
    vi.useFakeTimers();
    resetDeliveryAdImpressionDedupeForTests();
    beacon.mockClear();
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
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

  it("3 slides rotated 20 times (remount per slide like key=slide.id) → at most 3 POSTs", () => {
    const slides = ["tok-a", "tok-b", "tok-c"];
    for (let round = 0; round < 20; round += 1) {
      for (const token of slides) {
        act(() => {
          root.render(<Slide key={token} token={token} seed={`banner:${token}:${token.slice(0, 12)}`} />);
        });
        act(() => {
          vi.advanceTimersByTime(DELIVERY_AD_IMPRESSION_VIEWABILITY.minDwellMs + 50);
        });
      }
    }
    expect(beacon).toHaveBeenCalledTimes(3);
    const sentTokens = beacon.mock.calls.map((c) => c[0]);
    expect(sentTokens.every((p) => p === "/api/stores/ads/impression")).toBe(true);
  });

  it("a different viewer session for the same token is still counted once more", () => {
    act(() => {
      root.render(<Slide key="1" token="tok-a" seed="s1" />);
    });
    act(() => {
      vi.advanceTimersByTime(DELIVERY_AD_IMPRESSION_VIEWABILITY.minDwellMs + 50);
    });
    act(() => {
      root.render(<Slide key="2" token="tok-a" seed="s2" />);
    });
    act(() => {
      vi.advanceTimersByTime(DELIVERY_AD_IMPRESSION_VIEWABILITY.minDwellMs + 50);
    });
    expect(beacon).toHaveBeenCalledTimes(2);
  });
});

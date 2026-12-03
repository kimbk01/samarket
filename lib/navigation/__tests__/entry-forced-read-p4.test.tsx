// @vitest-environment jsdom
/**
 * 감사 2026-12-03 (`docs/audit/lounge-entry-full-audit-2026-12-03.md` §6 P4) — 마켓 첫 화면이 붙는 동안 배치를 강제로 읽던 나머지 6곳.
 * 실기 기록(23:59 PHT): 탭 여백 · 격자 열 수 · 목록 지표 카드 위치 · Next 이동 뒤 스크롤·포커스 · 셸 안전 영역(좌우) · 입력 안전 영역(아래).
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useFitSectionTabPadding } from "@/lib/ui/use-fit-section-tab-padding";
import { useGridColumnCount } from "@/lib/trade/marketplace/use-grid-column-count";
import { tradeFeedGridColumnsForViewport } from "@/lib/posts/trade-feed-layout-classes";
import { readCssSafeInlinePx, resetSafeAreaProbeCacheForTests } from "@/lib/device/dibay-window-class";
import { readCssSafeBottomPx } from "@/lib/ui/form-keyboard-viewport-contract";
import { goLoungeService } from "@/lib/lounge/lounge-service-nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type RoCb = (entries: unknown[]) => void;
const roInstances: { cb: RoCb; targets: Element[] }[] = [];
class FakeResizeObserver {
  cb: RoCb;
  targets: Element[] = [];
  constructor(cb: RoCb) {
    this.cb = cb;
    roInstances.push(this);
  }
  observe(el: Element) {
    this.targets.push(el);
  }
  disconnect() {}
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  roInstances.length = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  resetSafeAreaProbeCacheForTests();
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty("--dibay-safe-left");
});

describe("탭 여백 맞추기 — 화면을 붙이는 중에는 재지 않음", () => {
  function Track() {
    const ref = useRef<HTMLDivElement | null>(null);
    useFitSectionTabPadding(ref, []);
    return (
      <div ref={ref}>
        <button className="dibay-secondary-tab">a</button>
        <button className="dibay-secondary-tab">b</button>
      </div>
    );
  }
  it("붙이는 작업 안에서 getComputedStyle 없음 · 관찰 첫 알림(배치 뒤)에서 1번 (고치기 전: layout effect 에서 바로)", () => {
    const rangeProto = Range.prototype as unknown as { getBoundingClientRect?: () => DOMRect };
    const prevRange = rangeProto.getBoundingClientRect;
    rangeProto.getBoundingClientRect = () => ({ width: 10 }) as DOMRect;
    onTestFinished(() => {
      rangeProto.getBoundingClientRect = prevRange;
    });
    const gcs = vi.spyOn(window, "getComputedStyle");
    root = createRoot(host!);
    act(() => root!.render(<Track />));
    expect(gcs).not.toHaveBeenCalled();
    expect(roInstances.length).toBe(1);
    act(() => roInstances[0]!.cb([]));
    expect(gcs).toHaveBeenCalledTimes(1);
  });
});

describe("탭 여백 — 글꼴이 이미 읽혔으면 글꼴 준비 대기로 다시 재지 않음 (재감사)", () => {
  function Track2() {
    const ref = useRef<HTMLDivElement | null>(null);
    useFitSectionTabPadding(ref, []);
    return (
      <div ref={ref}>
        <button className="dibay-secondary-tab">a</button>
      </div>
    );
  }
  it("fonts.status = loaded 이면 ready 를 기다리지 않는다", async () => {
    const ready = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loaded", get ready() { return ready(); } } });
    const gcs = vi.spyOn(window, "getComputedStyle");
    root = createRoot(host!);
    act(() => root!.render(<Track2 />));
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    expect(gcs).not.toHaveBeenCalled();
    delete (document as unknown as { fonts?: unknown }).fonts;
  });
});

describe("격자 열 수 — 첫 값은 화면 폭, 실제 값은 관찰 알림에서", () => {
  function Grid({ onCount }: { onCount: (n: number) => void }) {
    const ref = useRef<HTMLUListElement | null>(null);
    const n = useGridColumnCount(ref, 2, tradeFeedGridColumnsForViewport);
    onCount(n);
    return <ul ref={ref} />;
  }
  it("태블릿 폭이면 첫 그림부터 3열 · 붙이는 중 getComputedStyle 없음 (고치기 전: 첫 그림 2열 → 강제 계산 뒤 3열)", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 40rem)", addEventListener() {}, removeEventListener() {} }));
    const gcs = vi.spyOn(window, "getComputedStyle");
    const counts: number[] = [];
    root = createRoot(host!);
    act(() => root!.render(<Grid onCount={(n) => counts.push(n)} />));
    expect(counts[0]).toBe(3);
    expect(gcs).not.toHaveBeenCalled();
  });
  it("실제 열 수가 화면 폭 값과 같으면 다시 그리지 않는다 (재감사: 폰에서 목록 1번 더 그리던 것)", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ gridTemplateColumns: "170px 170px" } as CSSStyleDeclaration);
    const counts: number[] = [];
    root = createRoot(host!);
    act(() => root!.render(<Grid onCount={(n) => counts.push(n)} />));
    const rendersBefore = counts.length;
    act(() => roInstances[roInstances.length - 1]!.cb([]));
    expect(counts.length).toBe(rendersBefore);
    expect(counts.at(-1)).toBe(2);
  });

  it("화면 폭 기준점은 상품 격자 클래스와 같다", () => {
    const src = readFileSync("lib/posts/trade-feed-layout-classes.ts", "utf8");
    expect(src).toContain("sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6");
    for (const [q, n] of [["(min-width: 96rem)", 6], ["(min-width: 80rem)", 5], ["(min-width: 64rem)", 4], ["(min-width: 40rem)", 3]] as const) {
      vi.stubGlobal("matchMedia", (x: string) => ({ matches: x === q }));
      expect(tradeFeedGridColumnsForViewport()).toBe(n);
    }
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(tradeFeedGridColumnsForViewport()).toBe(2);
  });
});

describe("안전 영역 재기 — 창 크기·방향·앱 값이 그대로면 저장 값", () => {
  it("같은 조건이면 시험 상자를 다시 재지 않는다 · 앱이 안전 영역 값을 바꾸거나 창 크기가 바뀌면 다시 잰다 (고치기 전: 화면 그릴 때마다)", () => {
    const gcs = vi.spyOn(window, "getComputedStyle");
    readCssSafeInlinePx("left");
    readCssSafeInlinePx("left");
    readCssSafeBottomPx();
    readCssSafeBottomPx();
    expect(gcs).toHaveBeenCalledTimes(2);
    document.documentElement.style.setProperty("--dibay-safe-left", "24px");
    // MutationObserver 알림(마이크로태스크) 뒤
    return Promise.resolve().then(() => {
      readCssSafeInlinePx("left");
      expect(gcs).toHaveBeenCalledTimes(3);
      window.dispatchEvent(new Event("resize"));
      readCssSafeBottomPx();
      expect(gcs).toHaveBeenCalledTimes(4);
    });
  });
});

describe("이동 뒤 Next 스크롤·포커스 맞추기 끔 (스크롤은 AppScrollMemory)", () => {
  it("라운지 메뉴 이동은 scroll:false (고치기 전: 기본값 → 붙인 직후 강제 배치·focus)", () => {
    const replace = vi.fn();
    goLoungeService({ replace }, "community", "moim", "/moim");
    expect(replace).toHaveBeenCalledWith("/moim", { scroll: false });
  });
  it("하단 탭 이동도 scroll:false · 목록 지표 카드 위치는 다음 프레임에 1번만", () => {
    expect(readFileSync("components/layout/BottomNav.tsx", "utf8")).toContain("opts.router.replace(href, { scroll: false })");
    const list = readFileSync("components/home/HomeProductList.tsx", "utf8");
    expect(list).toContain('if (isTradeListMetricRecorded("trade_list_initial_visible_card_count")) return;');
    expect(list).toContain("const raf = window.requestAnimationFrame(() => {\n      const links");
  });
});

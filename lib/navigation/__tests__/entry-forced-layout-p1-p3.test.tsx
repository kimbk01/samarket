// @vitest-environment jsdom
/**
 * 감사 2026-12-03 (`docs/audit/lounge-entry-full-audit-2026-12-03.md` §5) — 마켓 첫 화면 멈춤의 강제 계산 제거.
 * P1 스크롤 상자 찾기 `getComputedStyle` (0.10~0.13초) · 확정 직후 맨 위로 다시 쓰기 · P2 탭 줄 강제 배치(0.03~0.08초) ·
 * P3 운영에서 항상 켜진 진단 표시(0.026초).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Activity, act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  getStoreDetailAppScrollRoot,
  hubScrollBodyScrollsByClassContract,
} from "@/lib/ui/store-detail-scroll-root";
import {
  resetAppScrollMemoryForTests,
  scrollAppToTop,
  scrollAppToTopUnlessAppliedForKey,
} from "@/lib/navigation/app-scroll-memory";
import { useScrollSelectedTabIntoView } from "@/lib/ui/use-scroll-selected-tab-into-view";
import {
  captureCallerStack,
  pushMypageNetMarker,
  resetMypageNetMarkersEnabledForTests,
} from "@/lib/runtime/mypage-network-markers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountHubMain(extraClass = ""): HTMLElement {
  const main = document.createElement("main");
  main.setAttribute("data-main-hub-scroll-body", "");
  main.className = `main-hub-scroll-body ${extraClass}`.trim();
  document.body.appendChild(main);
  return main;
}

/** scrollTop 쓰기 횟수를 센다(쓰기 = 브라우저에서 강제 배치) */
function countScrollTopWrites(el: HTMLElement): { writes: number; value: number } {
  const box = { writes: 0, value: 0 };
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => box.value,
    set: (v: number) => {
      box.writes += 1;
      box.value = v;
    },
  });
  return box;
}

beforeEach(() => {
  document.body.innerHTML = "";
  resetAppScrollMemoryForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetMypageNetMarkersEnabledForTests(null);
});

describe("P1 — 스크롤 상자 찾기: 클래스 계약으로 판정, 스타일 계산 없음", () => {
  it("허브 본문은 getComputedStyle 없이 스크롤 상자로 정해진다 (고치기 전: 화면 이동마다 getComputedStyle)", () => {
    const main = mountHubMain();
    const spy = vi.spyOn(window, "getComputedStyle");
    expect(getStoreDetailAppScrollRoot()).toBe(main);
    expect(spy).not.toHaveBeenCalled();
  });

  it("계약: 기본 = 스크롤 · 메신저 목록 잠금 = 아님 · 인라인 overflow·방 호스트·계약 밖 = 판정 보류(예전 계산)", () => {
    expect(hubScrollBodyScrollsByClassContract(mountHubMain())).toBe(true);
    expect(hubScrollBodyScrollsByClassContract(mountHubMain("main-hub-scroll-body--child-scroll-lock"))).toBe(false);
    const inline = mountHubMain();
    inline.style.overflow = "hidden";
    expect(hubScrollBodyScrollsByClassContract(inline)).toBeNull();
    expect(hubScrollBodyScrollsByClassContract(mountHubMain("main-hub-scroll-body--room-host"))).toBeNull();
    const div = document.createElement("div");
    div.className = "main-hub-scroll-body";
    expect(hubScrollBodyScrollsByClassContract(div)).toBeNull();
  });

  it("누름 순간 같은 주소로 맨 위로 맞췄으면 확정 때 다시 쓰지 않는다 (고치기 전: 두 번 써서 확정 직후 강제 배치)", () => {
    const main = mountHubMain();
    const box = countScrollTopWrites(main);
    scrollAppToTop({ forKey: "/market?location=city&lgu=pasay" });
    expect(box.writes).toBe(1);
    scrollAppToTopUnlessAppliedForKey("/market?location=city&lgu=pasay");
    expect(box.writes).toBe(1);
    // 1회용 — 다음 확정은 다시 쓴다
    scrollAppToTopUnlessAppliedForKey("/market?location=city&lgu=pasay");
    expect(box.writes).toBe(2);
  });

  it("다른 주소이거나 그 사이 스크롤이 움직였으면 다시 맨 위로", () => {
    const main = mountHubMain();
    const box = countScrollTopWrites(main);
    scrollAppToTop({ forKey: "/market?location=all" });
    scrollAppToTopUnlessAppliedForKey("/home");
    expect(box.writes).toBe(2);

    scrollAppToTop({ forKey: "/market?location=all" });
    box.value = 240;
    main.dispatchEvent(new Event("scroll"));
    scrollAppToTopUnlessAppliedForKey("/market?location=all");
    expect(box.writes).toBe(4);
  });

  it("누름 때 맞춘 상자와 확정 뒤 스크롤 상자가 다르면(셸 모양이 바뀜) 건너뛰지 않는다 (재감사)", () => {
    const main = mountHubMain("main-hub-scroll-body--child-scroll-lock");
    const box = countScrollTopWrites(main);
    scrollAppToTop({ forKey: "/market?location=all" });
    // 누름 순간에는 잠긴 본문이라 셸 본문이 아닌 문서를 맞췄다 → 확정 뒤 잠금이 풀려 본문이 스크롤 상자
    main.classList.remove("main-hub-scroll-body--child-scroll-lock");
    const before = box.writes;
    scrollAppToTopUnlessAppliedForKey("/market?location=all");
    expect(box.writes).toBe(before + 1);
  });

  it("맨 위로 쓴 것 자체가 내는 스크롤 사건(위치 0)은 움직임으로 보지 않는다", () => {
    const main = mountHubMain();
    const box = countScrollTopWrites(main);
    scrollAppToTop({ forKey: "/market?location=all" });
    main.dispatchEvent(new Event("scroll"));
    scrollAppToTopUnlessAppliedForKey("/market?location=all");
    expect(box.writes).toBe(1);
  });
});

describe("P2 — 탭 줄 가운데 맞추기는 다음 그리기 프레임에서 잰다", () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
  });

  function Row({ selected }: { selected: number }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useScrollSelectedTabIntoView(ref);
    return createElement(
      "div",
      { ref, "data-track": "1" },
      [0, 1, 2].map((i) => createElement("button", { key: i, "aria-selected": i === selected ? "true" : "false" }, `t${i}`))
    );
  }

  it("화면을 붙이는 작업 중에는 배치를 읽지 않고, 프레임에서 1번 잰다 (고치기 전: 붙이는 중 scrollWidth·getBoundingClientRect)", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const widthReads = vi.fn(() => 300);
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: widthReads });
    const scrollTo = vi.fn();
    (HTMLElement.prototype as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Row, { selected: 1 })));
    expect(widthReads).not.toHaveBeenCalled();
    expect(frames.length).toBe(1);
    act(() => frames[0]!(0));
    expect(widthReads).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // 같은 선택으로 다시 그려져도 다시 재지 않음
    act(() => root!.render(createElement(Row, { selected: 1 })));
    expect(frames.length).toBe(1);
    // 선택이 바뀌면 다음 프레임에 1번
    act(() => root!.render(createElement(Row, { selected: 2 })));
    expect(frames.length).toBe(2);
    // 재기 전에 보관 화면으로 숨겨졌다가(같은 인스턴스) 같은 선택으로 다시 보이면 다시 맞춘다 (재감사)
    act(() => root!.render(createElement(Activity, { mode: "visible", children: createElement(Row, { selected: 1 }) })));
    const beforeHide = frames.length;
    act(() => root!.render(createElement(Activity, { mode: "hidden", children: createElement(Row, { selected: 1 }) })));
    act(() => root!.render(createElement(Activity, { mode: "visible", children: createElement(Row, { selected: 1 }) })));
    expect(frames.length).toBe(beforeHide + 1);
    delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo;
  });
});

describe("P3 — 진단 표시는 진단을 켤 때만", () => {
  it("꺼져 있으면(운영 기본) 로그·호출 위치 수집 없음 (고치기 전: 조회마다 console.info(JSON)·Error stack)", () => {
    resetMypageNetMarkersEnabledForTests(false);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    pushMypageNetMarker({ event: "address_defaults_cache_hit" });
    expect(info).not.toHaveBeenCalled();
    expect(captureCallerStack()).toBe("");
  });

  it("켜면 예전처럼 기록", () => {
    resetMypageNetMarkersEnabledForTests(true);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    pushMypageNetMarker({ event: "address_defaults_cache_hit" });
    expect(info).toHaveBeenCalledTimes(1);
    expect(captureCallerStack().length).toBeGreaterThan(0);
  });
});

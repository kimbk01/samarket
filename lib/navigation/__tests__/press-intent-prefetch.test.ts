// @vitest-environment jsdom
/**
 * Supabase 요청 급증 2026-12-04 — 목록 카드 상세 미리받기는 누르고 있는 카드 1장만.
 * 운영 12-03: `/post/[id]` 서버 실행 5,906번 vs 상세 문서 요청 57번 (보이는 카드 `<Link prefetch>` + 스크롤 손 댐 미리받기).
 */
import { readFileSync } from "node:fs";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRESS_INTENT_MOVE_PX,
  PRESS_INTENT_TOUCH_DELAY_MS,
  usePressIntentPrefetch,
  type PressIntentPrefetchHandlers,
} from "@/lib/navigation/press-intent-prefetch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box: { h: PressIntentPrefetchHandlers | null } = { h: null };
let root: Root;
function Probe({ run, enabled }: { run: () => void; enabled: boolean }) {
  const handlers = usePressIntentPrefetch(run, enabled);
  useLayoutEffect(() => {
    box.h = handlers;
  });
  return null;
}
const h = new Proxy({} as PressIntentPrefetchHandlers, {
  get: (_t, k: keyof PressIntentPrefetchHandlers) => box.h![k],
});
function mount(run: () => void, enabled = true) {
  act(() => root.render(createElement(Probe, { run, enabled })));
}
type Ev = Parameters<PressIntentPrefetchHandlers["onPointerDown"]>[0];
const ev = (pointerType: string, x = 10, y = 10) => ({ pointerType, clientX: x, clientY: y, button: 0 }) as unknown as Ev;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("누름 의도 미리받기", () => {
  it("손가락으로 움직이지 않고 누르고 있으면 1번 미리받기", () => {
    const run = vi.fn();
    mount(run);
    h.onPointerDown(ev("touch"));
    expect(run).not.toHaveBeenCalled();
    wait(PRESS_INTENT_TOUCH_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("스크롤(손가락 이동)이면 미리받기 없음", () => {
    const run = vi.fn();
    mount(run);
    h.onPointerDown(ev("touch", 10, 10));
    h.onPointerMove(ev("touch", 10, 10 + PRESS_INTENT_MOVE_PX + 1));
    wait(PRESS_INTENT_TOUCH_DELAY_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });

  it("브라우저가 스크롤로 가져가면(pointercancel) 미리받기 없음", () => {
    const run = vi.fn();
    mount(run);
    h.onPointerDown(ev("touch"));
    h.onPointerCancel();
    wait(PRESS_INTENT_TOUCH_DELAY_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });

  it("짧은 탭(먼저 손 뗌)은 미리받기 없음 — 이동이 1번 받는다", () => {
    const run = vi.fn();
    mount(run);
    h.onPointerDown(ev("touch"));
    h.onPointerUp();
    wait(PRESS_INTENT_TOUCH_DELAY_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });

  it("마우스는 누르는 순간 · 꺼져 있으면(판매완료·샘플) 없음", () => {
    const run = vi.fn();
    mount(run);
    h.onPointerDown(ev("mouse"));
    expect(run).toHaveBeenCalledTimes(1);
    mount(run, false);
    h.onPointerDown(ev("mouse"));
    h.onPointerDown(ev("touch"));
    wait(PRESS_INTENT_TOUCH_DELAY_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("구조 확인 — 보이는 카드 상세 미리받기 없음", () => {
  it("거래 카드 링크 prefetch={false} · 누름 미리받기는 훅 1곳", () => {
    const card = readFileSync("components/post/PostCard.tsx", "utf8");
    expect(card).toContain("prefetch={false}");
    expect(card).not.toContain("prefetch={!isSoldOrClosed && !showcase}");
    expect(card).not.toMatch(/onPointerEnter=\{\(\) => \{[\s\S]{0,200}prefetchTradePostDetailFull/);
    expect(card).toContain("usePressIntentPrefetch(");
  });
  it("라운지 카드 링크 prefetch={false}", () => {
    const feed = readFileSync("components/community/feed-list-layouts.tsx", "utf8");
    expect(feed).not.toMatch(/href=\{href\}\s*\n\s*prefetch\s*\n/);
    expect(feed).toContain("prefetch={false}");
  });
});

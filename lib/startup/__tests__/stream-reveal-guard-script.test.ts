// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STREAM_REVEAL_MAX_TICKS,
  STREAM_REVEAL_TICK_MS,
  buildStreamRevealGuardScript,
} from "@/lib/startup/stream-reveal-guard-script";

/**
 * 스트리밍 경계 공개 보장 S1 (`docs/marketing/seo-stream-reveal-design-2026-12-03.md`) — 실행 시험 + React 내부 이름 고정.
 */
const root = process.cwd();
type W = Record<string, unknown>;
const win = () => window as unknown as W;

function run() {
  new Function(buildStreamRevealGuardScript())();
}

describe("공개 보장 스크립트 (실행 시험)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delete win().$RB;
    delete win().$RV;
  });
  afterEach(() => vi.useRealTimers());

  it("대기열에 경계가 남아 있으면 React 의 $RV 를 1회 호출하고, 비운 뒤에는 다시 부르지 않는다", () => {
    const queue: unknown[] = ["B", "S"];
    const rv = vi.fn((a: unknown[]) => {
      a.length = 0;
    });
    win().$RB = queue;
    win().$RV = rv;
    run();
    vi.advanceTimersByTime(0);
    expect(rv).toHaveBeenCalledTimes(1);
    expect(rv).toHaveBeenCalledWith(queue);
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 5);
    expect(rv).toHaveBeenCalledTimes(1);
  });

  it("나중에 들어온 경계도 상한 시간 안이면 공개한다", () => {
    const queue: unknown[] = [];
    const rv = vi.fn((a: unknown[]) => {
      a.length = 0;
    });
    win().$RB = queue;
    win().$RV = rv;
    run();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 3);
    expect(rv).not.toHaveBeenCalled();
    queue.push("B", "S");
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS);
    expect(rv).toHaveBeenCalledTimes(1);
  });

  it("$RV 가 없거나(React 내부 이름 변경) 대기열이 비면 아무것도 하지 않는다", () => {
    win().$RB = ["B", "S"];
    run();
    expect(() => vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * STREAM_REVEAL_MAX_TICKS)).not.toThrow();
  });

  it(`정해진 횟수(${STREAM_REVEAL_MAX_TICKS}회)만 돌고 멈춘다`, () => {
    const rv = vi.fn();
    const queue: unknown[] = [];
    win().$RB = queue;
    win().$RV = rv;
    run();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * (STREAM_REVEAL_MAX_TICKS + 5));
    queue.push("B", "S");
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 10);
    expect(rv).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("React 내부 공개 런타임 고정 — Next·React 를 올릴 때 바뀌면 실패", () => {
  it("React 19.2 서버 런타임: $RB 대기열·$RV 공개 함수·첫 공개 = requestAnimationFrame", () => {
    const src = readFileSync(join(root, "node_modules/next/dist/compiled/react-dom/cjs/react-dom-server.edge.production.js"), "utf8");
    expect(src).toContain("$RB=[];$RV=function(a){");
    expect(src).toContain("requestAnimationFrame($RV.bind(null,$RB))");
  });

  it("루트 레이아웃 <head> 에 인라인으로 들어간다 (구조 확인)", () => {
    const layout = readFileSync(join(root, "app/layout.tsx"), "utf8");
    expect(layout).toContain("<script dangerouslySetInnerHTML={{ __html: STREAM_REVEAL_GUARD_SCRIPT }} />");
    expect(layout.indexOf("STREAM_REVEAL_GUARD_SCRIPT }}")).toBeLessThan(layout.indexOf("</head>"));
  });
});

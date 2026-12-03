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
 * 스트리밍 경계 공개 보장 S1 (`docs/marketing/seo-stream-reveal-design-2026-12-03.md`).
 * - 동작 시험(가짜 $RV): 반복·횟수·`$RT` 조건.
 * - 동작 시험(React 실제 인라인 런타임): Next 에 들어 있는 React 서버 코드의 공개 함수 문자열을 그대로 jsdom 에서 실행.
 * - 구조 확인: React 내부 이름·레이아웃 위치.
 */
const root = process.cwd();
const REACT_SERVER = "node_modules/next/dist/compiled/react-dom/cjs/react-dom-server.edge.production.js";
type W = Record<string, unknown>;
const win = () => window as unknown as W;

function runGuard() {
  new Function(buildStreamRevealGuardScript())();
}

/** React 서버 코드 안 `completeBoundaryScriptFunctionOnly` 문자열(= 브라우저로 나가는 $RB·$RV·$RC 정의)을 꺼낸다 */
function reactRevealRuntime(): string {
  const src = readFileSync(join(root, REACT_SERVER), "utf8");
  const head = "var completeBoundaryScriptFunctionOnly = stringToPrecomputedChunk(\n    '";
  const i = src.indexOf(head);
  if (i < 0) throw new Error("React 공개 런타임을 찾지 못함");
  const start = i + head.length;
  const end = src.indexOf("'\n  )", start);
  return new Function(`return '${src.slice(start, end)}';`)() as string;
}

function resetGlobals() {
  for (const k of ["$RB", "$RV", "$RC", "$RT"]) delete win()[k];
}

describe("공개 보장 스크립트 — 가짜 $RV (실행 시험)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetGlobals();
  });
  afterEach(() => vi.useRealTimers());

  it("프레임이 한 번도 안 돌았고($RT 없음) 대기가 있으면 $RV 1회, 비운 뒤에는 다시 부르지 않는다", () => {
    const queue: unknown[] = ["B", "S"];
    const rv = vi.fn((a: unknown[]) => {
      a.length = 0;
    });
    win().$RB = queue;
    win().$RV = rv;
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS);
    expect(rv).toHaveBeenCalledTimes(1);
    expect(rv).toHaveBeenCalledWith(queue);
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 5);
    expect(rv).toHaveBeenCalledTimes(1);
  });

  it("프레임이 이미 돌았으면($RT 숫자) React 의 묶음 대기를 앞지르지 않는다 — 호출 없음 (재감사 1)", () => {
    const rv = vi.fn();
    win().$RB = ["B", "S"];
    win().$RV = rv;
    win().$RT = 123;
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * STREAM_REVEAL_MAX_TICKS);
    expect(rv).not.toHaveBeenCalled();
  });

  it("나중에 들어온 경계도 상한 안이면 공개", () => {
    const queue: unknown[] = [];
    const rv = vi.fn((a: unknown[]) => {
      a.length = 0;
    });
    win().$RB = queue;
    win().$RV = rv;
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 3);
    expect(rv).not.toHaveBeenCalled();
    queue.push("B", "S");
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS);
    expect(rv).toHaveBeenCalledTimes(1);
  });

  it("$RV 가 없으면(React 내부 이름 변경) 호출할 것이 없고 오류도 없다", () => {
    win().$RB = ["B", "S"];
    runGuard();
    expect(() => vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * STREAM_REVEAL_MAX_TICKS)).not.toThrow();
    expect((win().$RB as unknown[]).length).toBe(2);
  });

  it(`정해진 횟수(${STREAM_REVEAL_MAX_TICKS}회)만 돌고 멈춘다`, () => {
    const rv = vi.fn();
    const queue: unknown[] = [];
    win().$RB = queue;
    win().$RV = rv;
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * (STREAM_REVEAL_MAX_TICKS + 5));
    queue.push("B", "S");
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS * 10);
    expect(rv).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("공개 보장 스크립트 — React 실제 인라인 런타임 (실행 시험)", () => {
  const raf = vi.fn(() => 0);
  beforeEach(() => {
    vi.useFakeTimers();
    resetGlobals();
    raf.mockClear();
    /** 구글 렌더 재현: 프레임 콜백이 실행되지 않는다 */
    win().requestAnimationFrame = raf;
    document.body.innerHTML =
      '<!--$?--><template id="B:0"></template><p id="fallback">loading</p><!--/$-->' +
      '<div hidden id="S:0"><h1 id="content">필리핀 교민 라운지</h1></div>';
  });
  afterEach(() => vi.useRealTimers());

  it("프레임 콜백이 안 돌면: React 만으로는 숨은 상자에 남고, 가드가 React 의 $RV 로 공개한다", () => {
    new Function(reactRevealRuntime())();
    (win().$RC as (a: string, b: string) => void)("B:0", "S:0");
    // React 단독: 첫 공개를 프레임 콜백으로 예약만 했다(구글 DOM 과 같은 상태)
    expect(raf).toHaveBeenCalledTimes(1);
    expect(document.getElementById("S:0")).not.toBeNull();
    expect(document.getElementById("content")?.closest("[hidden]")).not.toBeNull();
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS);
    expect(document.getElementById("S:0")).toBeNull();
    expect(document.getElementById("content")?.closest("[hidden]")).toBeNull();
    expect(document.getElementById("fallback")).toBeNull();
    expect(typeof win().$RT).toBe("number");
  });

  it("프레임이 이미 돈 문서($RT 있음): React 의 타이머 묶음 대기를 그대로 둔다 — 가드는 앞지르지 않는다", () => {
    new Function(reactRevealRuntime())();
    win().$RT = performance.now();
    (win().$RC as (a: string, b: string) => void)("B:0", "S:0");
    runGuard();
    vi.advanceTimersByTime(STREAM_REVEAL_TICK_MS);
    // React 의 대기(최소 300ms) 전에는 아직 숨김 — 가드가 당기지 않았다
    expect(document.getElementById("S:0")).not.toBeNull();
    vi.advanceTimersByTime(3000);
    expect(document.getElementById("S:0")).toBeNull();
  });
});

describe("React 내부 공개 런타임 고정 — Next·React 를 올릴 때 바뀌면 실패 (구조 확인)", () => {
  it("$RB 대기열·$RV 공개 함수·첫 공개 = requestAnimationFrame · $RT 는 첫 화면 프레임에서 · $RT 있으면 타이머 경로", () => {
    const src = readFileSync(join(root, REACT_SERVER), "utf8");
    expect(src).toContain("$RB=[];$RV=function(a){");
    expect(src).toContain("requestAnimationFrame($RV.bind(null,$RB))");
    expect(src).toContain("requestAnimationFrame(function(){$RT=performance.now()})");
    expect(src).toContain("setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)");
  });

  it("루트 레이아웃 <head> 에 인라인", () => {
    const layout = readFileSync(join(root, "app/layout.tsx"), "utf8");
    expect(layout).toContain("<script dangerouslySetInnerHTML={{ __html: STREAM_REVEAL_GUARD_SCRIPT }} />");
    expect(layout.indexOf("STREAM_REVEAL_GUARD_SCRIPT }}")).toBeLessThan(layout.indexOf("</head>"));
  });
});

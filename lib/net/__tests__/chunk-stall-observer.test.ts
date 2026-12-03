// @vitest-environment jsdom
/**
 * 조각 받기 멈춤 관찰 — 설계 docs/audit/idle-menu-freeze-design-2026-11-22.md §S1 (관찰만, 동작 무변경).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkUrlOf, startChunkStallObserver, type ChunkStallReport } from "@/lib/net/chunk-stall-observer.client";

let reports: ChunkStallReport[] = [];
let stop: () => void = () => {};
let now = 0;

function addScript(src: string): HTMLScriptElement {
  const s = document.createElement("script");
  s.src = src;
  document.head.appendChild(s);
  return s;
}
const flush = () => Promise.resolve();

beforeEach(() => {
  vi.useFakeTimers();
  reports = [];
  now = 1_000;
  stop = startChunkStallObserver(document.head, {
    thresholdMs: 8_000,
    now: () => now,
    currentPathname: () => "/philife",
    report: (r) => void reports.push(r),
  });
});
afterEach(() => {
  stop();
  document.head.innerHTML = "";
  vi.useRealTimers();
});

describe("조각 판정", () => {
  it("/_next/static/ 스크립트·스타일시트만", () => {
    const s = document.createElement("script");
    s.src = "https://x/_next/static/chunks/a.js";
    expect(chunkUrlOf(s)).not.toBeNull();
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = "https://x/_next/static/chunks/a.css";
    expect(chunkUrlOf(l)).not.toBeNull();
    const other = document.createElement("script");
    other.src = "https://cdn.example.com/x.js";
    expect(chunkUrlOf(other)).toBeNull();
    const pre = document.createElement("link");
    pre.rel = "preload";
    pre.href = "https://x/_next/static/chunks/a.js";
    expect(chunkUrlOf(pre)).toBeNull();
  });
});

describe("관찰", () => {
  it("8초 안에 끝난 조각은 기록 0", async () => {
    const s = addScript("/_next/static/chunks/fast.js");
    await flush();
    now += 2_000;
    vi.advanceTimersByTime(2_000);
    s.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(20_000);
    expect(reports).toEqual([]);
  });

  it("8초 넘긴 조각 — 끝났을 때 실제 기다린 시간으로 1건", async () => {
    const s = addScript("/_next/static/chunks/slow.js");
    await flush();
    vi.advanceTimersByTime(8_000);
    now += 27 * 60_000;
    s.dispatchEvent(new Event("error"));
    expect(reports).toEqual([{ waitedMs: 27 * 60_000, result: "error", target: "community" }]);
  });

  it("끝나기 전에 문서가 사라지면(pagehide) pending 으로 1건 · 문서당 1건", async () => {
    addScript("/_next/static/chunks/a.js");
    addScript("/_next/static/chunks/b.js");
    await flush();
    vi.advanceTimersByTime(8_000);
    now += 9_000;
    window.dispatchEvent(new Event("pagehide"));
    expect(reports).toEqual([{ waitedMs: 9_000, result: "pending", target: "community" }]);
  });

  it("head 밖(body)에 붙은 요소는 보지 않는다", async () => {
    const s = document.createElement("script");
    s.src = "/_next/static/chunks/body.js";
    document.body.appendChild(s);
    await flush();
    vi.advanceTimersByTime(10_000);
    s.dispatchEvent(new Event("error"));
    expect(reports).toEqual([]);
    s.remove();
  });
});

describe("S4 멈춤 처리 — 보인 시간 15초 (설계 resume-network-recovery-2026-12-03 §5-2 D4)", () => {
  let limits: { waitedMs: number; target: string }[] = [];
  let hidden = false;
  let visCb: (() => void) | null = null;
  let stop2: () => void = () => {};
  let handled = true;
  beforeEach(() => {
    stop(); // 위 관찰기 중지
    limits = [];
    hidden = false;
    handled = true;
    stop2 = startChunkStallObserver(document.head, {
      thresholdMs: 8_000,
      now: () => now,
      currentPathname: () => "/market",
      report: (r) => void reports.push(r),
      limitMs: 15_000,
      onLimit: (r) => {
        limits.push(r);
        return handled;
      },
      isHidden: () => hidden,
      subscribeVisibility: (cb) => {
        visCb = cb;
        return () => {
          visCb = null;
        };
      },
    });
  });
  afterEach(() => stop2());

  it("보이는 채로 15초 멈추면 처리 1회 · 그 뒤 끝나도 기록 중복 없음", async () => {
    const s = addScript("/_next/static/chunks/stuck.js");
    await flush();
    now += 15_000;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(limits).toHaveLength(1);
    expect(limits[0]!.waitedMs).toBe(15_000);
    s.dispatchEvent(new Event("load"));
    expect(reports).toHaveLength(0);
  });
  it("15초 전에 끝나면 처리 없음", async () => {
    const s = addScript("/_next/static/chunks/slow.js");
    await flush();
    await vi.advanceTimersByTimeAsync(14_000);
    s.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(limits).toHaveLength(0);
  });
  it("숨겨진 시간은 세지 않는다 — 1시간 잠들어도 보인 시간이 15초가 돼야 처리", async () => {
    addScript("/_next/static/chunks/sleep.js");
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    now += 5_000;
    hidden = true;
    visCb!();
    now += 3_600_000;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(limits).toHaveLength(0);
    hidden = false;
    visCb!();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(limits).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(limits).toHaveLength(1);
  });
  it("처리 못 함(통화·이미 새로고침한 빌드)이면 끝났을 때 관찰 기록은 그대로 보낸다", async () => {
    handled = false;
    const s = addScript("/_next/static/chunks/stuck2.js");
    await flush();
    now += 20_000;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(limits).toHaveLength(1);
    s.dispatchEvent(new Event("load"));
    expect(reports).toHaveLength(1);
  });
  it("처리는 문서당 1회", async () => {
    addScript("/_next/static/chunks/a1.js");
    addScript("/_next/static/chunks/a2.js");
    await flush();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(limits).toHaveLength(1);
  });
});

describe("재감사 F9 — 받기 전에 빠진 조각은 멈춤이 아니다", () => {
  it("문서에서 빠진 조각은 15초가 지나도 새로고침 처리 없음", async () => {
    stop();
    const limits: unknown[] = [];
    const s2 = startChunkStallObserver(document.head, {
      thresholdMs: 8_000,
      now: () => now,
      currentPathname: () => "/market",
      report: (r) => void reports.push(r),
      limitMs: 15_000,
      onLimit: (r) => {
        limits.push(r);
        return true;
      },
      isHidden: () => false,
      subscribeVisibility: () => () => {},
    });
    const s = addScript("/_next/static/chunks/removed.js");
    await flush();
    s.remove();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(limits).toHaveLength(0);
    s2();
  });
});

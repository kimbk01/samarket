import { describe, expect, it, vi } from "vitest";
import { createAdminBellRealtimeThrottle } from "@/lib/admin/admin-bell-realtime-throttle";

/** 가짜 시계·타이머. `late` 면 시간이 지나도 타이머를 직접 `fireDue()` 할 때까지 돌리지 않는다(숨긴 탭 지연 흉내). */
function setup(opts: { slow?: boolean; fail?: "throw" | "reject"; late?: boolean } = {}) {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextId = 1;
  const pendingRuns: Array<() => void> = [];
  const runAt: number[] = [];
  const run = vi.fn(() => {
    runAt.push(t);
    if (opts.fail === "throw") throw new Error("x");
    if (opts.fail === "reject") return Promise.reject(new Error("x"));
    if (!opts.slow) return undefined;
    return new Promise<void>((r) => {
      pendingRuns.push(r);
    });
  });
  const th = createAdminBellRealtimeThrottle({
    run,
    minGapMs: 5_000,
    now: () => t,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((x) => x.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const fireDue = () => {
    for (const x of [...timers].sort((a, b) => a.at - b.at)) {
      if (x.at <= t && timers.includes(x)) {
        timers.splice(timers.indexOf(x), 1);
        x.fn();
      }
    }
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = opts.late ? undefined : [...timers].sort((a, b) => a.at - b.at).find((x) => x.at <= end);
      if (!next) break;
      t = Math.max(t, next.at);
      fireDue();
    }
    t = end;
  };
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  const finishRun = async () => {
    pendingRuns.shift()?.();
    await flush();
  };
  return { th, run, runAt, advance, timers, finishRun, flush, fireDue };
}

describe("종 새로 읽기 조정기 — 실시간 신호", () => {
  it("첫 신호 = 바로 1번", () => {
    const { th, run } = setup();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("5초 안 신호 여러 개 = 간격 끝에 1번만 · 두 번째 신호를 놓치지 않음", () => {
    const { th, runAt, advance } = setup();
    th.trigger();
    advance(1_000);
    th.trigger();
    advance(1_000);
    th.trigger();
    th.trigger();
    advance(2_999);
    expect(runAt).toEqual([0]);
    advance(1);
    expect(runAt).toEqual([0, 5_000]);
    advance(20_000);
    expect(runAt).toEqual([0, 5_000]);
  });

  it("0.5초마다 30초 동안 신호 = 5초에 최대 1번", () => {
    const { th, runAt, advance } = setup();
    for (let i = 0; i < 60; i += 1) {
      th.trigger();
      advance(500);
    }
    advance(10_000);
    for (let i = 1; i < runAt.length; i += 1) expect(runAt[i] - runAt[i - 1]).toBeGreaterThanOrEqual(5_000);
    expect(runAt.length).toBe(7); // 0,5,10,15,20,25,30
  });

  it("5초 지난 뒤 신호 = 바로", () => {
    const { th, runAt, advance } = setup();
    th.trigger();
    advance(6_000);
    th.trigger();
    expect(runAt).toEqual([0, 6_000]);
  });
});

describe("종 새로 읽기 조정기 — 동시 1개 · 느린 응답", () => {
  it("진행 중 신호 = 합치지 않고 끝난 뒤 간격에 맞춰 1번 (진행 중 읽기는 신호 전에 시작)", async () => {
    const { th, run, runAt, advance, finishRun } = setup({ slow: true });
    th.trigger();
    advance(1_000);
    th.trigger();
    advance(6_000);
    expect(run).toHaveBeenCalledTimes(1);
    await finishRun();
    expect(runAt).toEqual([0, 7_000]);
    await finishRun();
  });

  it("진행 중 신호가 많아도 끝난 뒤 1번으로 합친다", async () => {
    const { th, run, advance, finishRun } = setup({ slow: true });
    th.trigger();
    for (let i = 0; i < 10; i += 1) {
      advance(1_000);
      th.trigger();
    }
    await finishRun();
    expect(run).toHaveBeenCalledTimes(2);
    await finishRun();
    advance(30_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("읽기가 예외·거부로 끝나도 진행 중 상태가 풀린다", async () => {
    for (const fail of ["throw", "reject"] as const) {
      const { th, run, advance, flush } = setup({ fail });
      th.trigger();
      await flush();
      advance(6_000);
      th.trigger();
      await flush();
      expect(run).toHaveBeenCalledTimes(2);
    }
  });
});

describe("종 새로 읽기 조정기 — 이 창의 처리 직후", () => {
  it("처리 = 간격 안이어도 바로 · 읽기가 끝나면 풀린다", async () => {
    const { th, runAt, advance, finishRun } = setup({ slow: true });
    th.trigger();
    await finishRun();
    advance(1_000);
    let resolved = false;
    void th.action().then(() => {
      resolved = true;
    });
    expect(runAt).toEqual([0, 1_000]);
    expect(resolved).toBe(false);
    await finishRun();
    expect(resolved).toBe(true);
  });

  it("진행 중에 처리 = 끝난 직후 바로 1번 (진행 중 응답에 합치지 않음)", async () => {
    const { th, runAt, advance, finishRun } = setup({ slow: true });
    th.trigger();
    advance(300);
    const p = th.action();
    expect(runAt).toEqual([0]);
    advance(700);
    await finishRun();
    expect(runAt).toEqual([0, 1_000]);
    await finishRun();
    await p;
  });

  it("흔한 경우: 처리(바로 1번) 뒤 같은 처리로 온 실시간 신호 = 간격 끝 1번 (최대 1번 더 · 5초 안에는 없음)", () => {
    const { th, runAt, advance } = setup();
    void th.action();
    advance(500);
    th.trigger();
    advance(4_000);
    expect(runAt).toEqual([0]);
    advance(500);
    expect(runAt).toEqual([0, 5_000]);
    advance(30_000);
    expect(runAt).toEqual([0, 5_000]);
  });

  it("처리 읽기가 느린 동안 온 다른 변경 신호 = 그 읽기 끝난 뒤 간격에 맞춰 반영 (놓치지 않음)", async () => {
    const { th, runAt, advance, finishRun } = setup({ slow: true });
    void th.action();
    advance(300);
    th.trigger();
    advance(1_700);
    await finishRun();
    expect(runAt).toEqual([0]);
    advance(3_000);
    expect(runAt).toEqual([0, 5_000]);
    await finishRun();
  });

  it("처리 연타 = 동시 1개 · 진행 중 연타는 끝난 뒤 1번으로 합친다", async () => {
    const { th, run, finishRun } = setup({ slow: true });
    const a = th.action();
    const b = th.action();
    const c = th.action();
    expect(run).toHaveBeenCalledTimes(1);
    await finishRun();
    expect(run).toHaveBeenCalledTimes(2);
    await finishRun();
    await Promise.all([a, b, c]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("종 새로 읽기 조정기 — 타이머 지연 · 정리", () => {
  it("끝 읽기 타이머가 늦게 돌아도 간격을 다시 확인 · 바로 읽을 때 예약을 지운다 (5초 안 2번 없음)", () => {
    const { th, runAt, advance, fireDue, timers } = setup({ late: true });
    th.trigger();
    advance(1_000);
    th.trigger();
    expect(timers).toHaveLength(1);
    advance(6_000);
    th.trigger();
    expect(runAt).toEqual([0, 7_000]);
    expect(timers).toHaveLength(0);
    advance(1_000);
    th.trigger();
    advance(1_000);
    fireDue();
    expect(runAt).toEqual([0, 7_000]);
    advance(10_000);
    fireDue();
    expect(runAt).toEqual([0, 7_000, 19_000]);
  });

  it("정리 뒤 = 읽기 없음 · 기다리던 처리는 풀림 · resume 뒤 다시 사용", async () => {
    const { th, run, advance, timers, finishRun } = setup({ slow: true });
    th.trigger();
    const p = th.action();
    advance(1_000);
    th.dispose();
    expect(timers).toHaveLength(0);
    await p;
    await finishRun();
    advance(30_000);
    th.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    th.resume();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(2);
    await finishRun();
  });
});

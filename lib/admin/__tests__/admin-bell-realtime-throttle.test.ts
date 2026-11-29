import { describe, expect, it, vi } from "vitest";
import { createAdminBellRealtimeThrottle } from "@/lib/admin/admin-bell-realtime-throttle";

function setup(opts: { slow?: boolean } = {}) {
  let t = 0;
  const pendingRuns: Array<() => void> = [];
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextId = 1;
  const run = vi.fn(() =>
    opts.slow
      ? new Promise<void>((r) => {
          pendingRuns.push(r);
        })
      : undefined
  );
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
  const advance = (ms: number) => {
    t += ms;
    for (const x of [...timers].sort((a, b) => a.at - b.at)) {
      if (x.at <= t) {
        timers.splice(timers.indexOf(x), 1);
        x.fn();
      }
    }
  };
  /** 진행 중 읽기 하나 끝내기 */
  const finishRun = async () => {
    pendingRuns.shift()?.();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  return { th, run, advance, timers, finishRun };
}

describe("종 실시간 새로 읽기 간격 제한", () => {
  it("첫 신호 = 바로 1번", () => {
    const { th, run } = setup();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("5초 안 신호 여러 개 = 끝에 1번만 (상한: 5초에 1번) · 두 번째 신호를 놓치지 않음", () => {
    const { th, run, advance } = setup();
    th.trigger(); // t=0 바로
    advance(1_000);
    th.trigger(); // t=1s 새 건 — main 은 5초 캐시 응답으로 놓쳤음
    advance(1_000);
    th.trigger();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    advance(2_999); // t=4.999s
    expect(run).toHaveBeenCalledTimes(1);
    advance(1); // t=5s 끝 읽기
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("신호가 계속 와도 5초에 최대 1번", () => {
    const { th, run, advance } = setup();
    for (let i = 0; i < 60; i += 1) {
      th.trigger();
      advance(500); // 0.5초마다 신호 30초 동안
    }
    advance(5_000);
    // 30초 + 끝 → 0,5,10,15,20,25,30 = 7번 이하
    expect(run.mock.calls.length).toBeLessThanOrEqual(7);
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(6);
  });

  it("5초 지난 뒤 신호 = 바로", () => {
    const { th, run, advance } = setup();
    th.trigger();
    advance(6_000);
    th.trigger();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("dispose = 예약된 끝 읽기 취소 (화면 정리 뒤 호출 없음)", () => {
    const { th, run, advance, timers } = setup();
    th.trigger();
    advance(1_000);
    th.trigger();
    th.dispose();
    expect(timers).toHaveLength(0);
    advance(10_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("느린 응답: 끝 읽기 때 앞 읽기가 진행 중이면 합치지 않고, 끝난 뒤 1번 더 (간격 안 신호를 놓치지 않음)", async () => {
    const { th, run, advance, finishRun } = setup({ slow: true });
    th.trigger(); // t=0 읽기 시작 (응답 느림)
    advance(1_000);
    th.trigger(); // t=1s 새 건
    advance(4_000); // t=5s 끝 읽기 차례 — 앞 읽기 아직 진행 중
    expect(run).toHaveBeenCalledTimes(1);
    advance(3_000); // t=8s 앞 읽기 끝
    await finishRun();
    expect(run).toHaveBeenCalledTimes(2); // 신호 뒤에 시작한 새 읽기
    await finishRun();
  });

  it("느린 응답이어도 간격 상한은 지킨다 — 진행 중 신호는 끝난 뒤 1번으로 합친다", async () => {
    const { th, run, advance, finishRun } = setup({ slow: true });
    th.trigger();
    for (let i = 0; i < 10; i += 1) {
      advance(1_000);
      th.trigger();
    }
    expect(run).toHaveBeenCalledTimes(1);
    await finishRun();
    expect(run).toHaveBeenCalledTimes(2);
    await finishRun();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("이 창의 처리 직후 읽기가 신호 뒤에 시작했으면 끝 읽기를 건너뛴다 (같은 변경 중복 읽기 없음)", () => {
    const { th, run, advance } = setup();
    th.trigger(); // t=0
    advance(300);
    th.trigger(); // t=0.3s 처리로 온 실시간 신호
    advance(500);
    th.noteExternalRead(); // t=0.8s 처리 직후 「한 번 더」 읽기
    advance(10_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("처리 직후 읽기보다 늦게 온 신호는 끝 읽기로 반영한다", () => {
    const { th, run, advance } = setup();
    th.trigger();
    advance(800);
    th.noteExternalRead();
    advance(700);
    th.trigger(); // t=1.5s 다른 변경
    advance(10_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("dispose 뒤 resume = 다시 쓸 수 있다 (StrictMode 정리→재실행)", () => {
    const { th, run, advance } = setup();
    th.dispose();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(0);
    th.resume();
    th.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    advance(1);
  });
});

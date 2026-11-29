import { describe, expect, it, vi } from "vitest";
import { createAdminBellRealtimeThrottle } from "@/lib/admin/admin-bell-realtime-throttle";

function setup() {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextId = 1;
  const run = vi.fn();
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
  return { th, run, advance, timers };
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
});

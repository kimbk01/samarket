// @vitest-environment jsdom
/**
 * 실패 화면 자동 다시 읽기 — 설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §5-2 D3.
 * 기기 재현(12-03 11:02~11:05): 네트워크가 돌아와도 실패 화면은 「다시 시도」를 누르기 전까지 그대로였다.
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks: AppResumeTask[] = [];
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    // 허브 데이터 복귀 표시(설계 app-resume-nav-flicker 2-4)는 이 시험의 대상이 아니다.
    if (task.id === "hub-data-epoch-resume") return () => {};
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/lib/startup/launch-push-destination-pending", () => ({ untilLaunchDestinationSettled: async () => {} }));
const feedFetch = vi.fn();
vi.mock("@/lib/philife/fetch-neighborhood-feed-short-ttl", () => ({
  fetchNeighborhoodFeedShortTtl: (...a: unknown[]) => feedFetch(...a),
}));

import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import { __resetConnectivityRestoredForTest, dispatchConnectivityRestored } from "@/lib/net/connectivity-restored-event";
import { useHomePosts } from "@/components/home-hub/HomePostsSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};
const ctx = (trigger: "resume" | "reconnect", epoch = 1) => ({
  epoch,
  hiddenMs: null,
  signal: new AbortController().signal,
  source: trigger === "reconnect" ? "online" : "v",
  session: "fresh" as const,
  trigger,
});

beforeEach(() => {
  tasks.length = 0;
  __resetConnectivityRestoredForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  feedFetch.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function HookHarness({ active, retry }: { active: boolean; retry: () => void }) {
  useRetryOnReconnect("t", active, retry);
  return null;
}

describe("useRetryOnReconnect", () => {
  it("오류일 때만 등록(resume·reconnect) · 풀리면 해제 · 성공 화면은 0", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={false} retry={retry} />));
    expect(tasks).toHaveLength(0);
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.triggers).toEqual(["resume", "reconnect"]);
    expect(tasks[0]!.auth).toBe("none");
    await tasks[0]!.run(ctx("reconnect"));
    expect(retry).toHaveBeenCalledTimes(1);
    act(() => root.render(<HookHarness active={false} retry={retry} />));
    expect(tasks).toHaveLength(0);
  });
  it("가장 최근 retry 를 부른다", async () => {
    const a = vi.fn();
    const b = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={a} />));
    act(() => root.render(<HookHarness active={true} retry={b} />));
    await tasks[0]!.run(ctx("resume"));
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe("홈 정보공유 글 — 실패 뒤 연결 복귀 신호로 스스로 회복 (손대지 않음)", () => {
  const api: { current: ReturnType<typeof useHomePosts> | null } = { current: null };
  function PostsHarness() {
    const r = useHomePosts({ config: { sort: "popular", count: 4 } as never, refreshSeq: 0 });
    useEffect(() => {
      api.current = r;
    });
    return null;
  }
  it("오프라인 실패 → 오류 · 연결 복귀 작업 실행 → 다시 받아 오류 해제", async () => {
    feedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    act(() => root.render(<PostsHarness />));
    await flush();
    expect(api.current!.failed).toBe(true);
    expect(tasks).toHaveLength(1);
    feedFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [{ id: "p1", is_notice: false }] }) });
    await act(async () => {
      await tasks[0]!.run(ctx("reconnect"));
    });
    await flush();
    expect(api.current!.failed).toBe(false);
    expect(api.current!.posts).toHaveLength(1);
    expect(tasks).toHaveLength(0);
  });
  it("재감사 N1 실제 흐름: 다시 시도도 실패 → 다시 등록돼도 연결 복귀 신호 반복에 요청 안 늘어남 · 앱 복귀엔 1회", async () => {
    feedFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    act(() => root.render(<PostsHarness />));
    await flush();
    expect(feedFetch).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await tasks[0]!.run(ctx("reconnect"));
      });
      await flush();
    }
    expect(api.current!.failed).toBe(true);
    expect(feedFetch).toHaveBeenCalledTimes(2); // 처음 + 연결 복귀 1회
    await act(async () => {
      await tasks[0]!.run(ctx("resume", 2)); // 앱 복귀 = 새 순번
    });
    await flush();
    expect(feedFetch).toHaveBeenCalledTimes(3);
  });
});

describe("재감사 보완 — 순환·겹침 방지", () => {
  it("연결 복귀로는 오류 1번당 1회 — 신호가 반복돼도 다시 시도 1번 (F1 순환 차단)", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("reconnect"));
    await tasks[0]!.run(ctx("reconnect"));
    await tasks[0]!.run(ctx("reconnect"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("앱 복귀는 매번 1회 허용하고, 새 복귀 순번에서 연결 복귀 1회 권한을 다시 준다", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("reconnect", 1));
    await tasks[0]!.run(ctx("resume", 2));
    await tasks[0]!.run(ctx("resume", 3));
    await tasks[0]!.run(ctx("reconnect", 4));
    await tasks[0]!.run(ctx("reconnect", 4));
    expect(retry).toHaveBeenCalledTimes(4);
  });
  it("감사 2차 §7-9: 같은 순번에서 앱 복귀·연결 복귀가 5초 안에 겹치면 그 자리에서는 1번만 읽는다(어느 쪽이 먼저든)", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("resume", 2));
    await tasks[0]!.run(ctx("reconnect", 2));
    await tasks[0]!.run(ctx("reconnect", 3));
    await tasks[0]!.run(ctx("resume", 3));
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it("최종 감사 결함 1 ①: 앱 복귀 다시 읽기가 실패한 채 5초 안에 연결이 돌아오면 — 창이 끝날 때 1번 더 읽는다", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 2)); // 끊긴 채 복귀 — 곧 실패(화면은 여전히 실패)
      vi.advanceTimersByTime(2_000);
      await tasks[0]!.run(ctx("reconnect", 2)); // 2초 뒤 연결 복귀 — 겹침 창 안
      expect(retry).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(3_000)); // 창 끝 — 여전히 실패
      expect(retry).toHaveBeenCalledTimes(2);
      await tasks[0]!.run(ctx("reconnect", 2)); // 같은 순번 연결 복귀는 1회
      act(() => vi.advanceTimersByTime(10_000));
      expect(retry).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("최종 감사 결함 1 ①: 앞 다시 읽기가 성공해 오류가 풀리면 미룬 연결 복귀는 취소 — 두 번 읽지 않는다", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 2));
      await tasks[0]!.run(ctx("reconnect", 2));
      act(() => root.render(<HookHarness active={false} retry={retry} />)); // 성공 — 해제
      act(() => vi.advanceTimersByTime(10_000));
      expect(retry).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("최종 감사 결함 1 ②: 다시 읽기 중(작업 빠짐)에 연결이 돌아오고 그 다시 읽기가 실패하면 — 다시 등록될 때 1번 읽는다", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 2)); // 다시 읽기 시작
      act(() => root.render(<HookHarness active={false} retry={retry} />)); // 다시 읽는 중 = 오류 해제(작업 빠짐)
      vi.advanceTimersByTime(1_000);
      dispatchConnectivityRestored("health_ok"); // 받을 작업이 없는 사이 연결 복귀
      act(() => root.render(<HookHarness active={true} retry={retry} />)); // 끊긴 채 보낸 다시 읽기가 실패 — 다시 등록
      act(() => vi.advanceTimersByTime(0));
      expect(retry).toHaveBeenCalledTimes(2);
      // 또 실패해도 같은 순번에서 따라잡기는 더 없음(순환 없음) · 진짜 연결 복귀 1회 권한은 남는다(재감사 B)
      act(() => root.render(<HookHarness active={false} retry={retry} />));
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      act(() => vi.advanceTimersByTime(10_000));
      expect(retry).toHaveBeenCalledTimes(2);
      await tasks[0]!.run(ctx("reconnect", 2));
      expect(retry).toHaveBeenCalledTimes(3);
      await tasks[0]!.run(ctx("reconnect", 2));
      expect(retry).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it("최종 감사 결함 1 ②: 다시 읽기 앞에 온 연결 복귀는 놓친 신호가 아니다", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      dispatchConnectivityRestored("health_ok");
      vi.advanceTimersByTime(1_000);
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 2));
      act(() => root.render(<HookHarness active={false} retry={retry} />));
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      act(() => vi.advanceTimersByTime(10_000));
      expect(retry).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("재감사 B: 정상인 동안 온 오래된 연결 신호로 따라잡기가 헛돌아도, 진짜 연결 복귀 때는 다시 읽는다", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 3)); // 복귀 다시 읽기 성공
      act(() => root.render(<HookHarness active={false} retry={retry} />));
      vi.advanceTimersByTime(10_000);
      dispatchConnectivityRestored("online_verified"); // 정상인 동안 온 신호(와이파이 전환 등)
      vi.advanceTimersByTime(10_000);
      act(() => root.render(<HookHarness active={true} retry={retry} />)); // 새로 끊겨 실패
      act(() => vi.advanceTimersByTime(0)); // 따라잡기 1번(끊긴 채라 실패)
      expect(retry).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(10_000);
      await tasks[0]!.run(ctx("reconnect", 3)); // 진짜 연결 복귀
      expect(retry).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it("재감사 D: 앱 복귀 다시 읽기가 진행 중일 때 온 연결 복귀 — 끝났는데 여전히 실패면 1번 더", async () => {
    let release!: () => void;
    const retry = vi.fn(() => new Promise<void>((r) => (release = r)));
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    const running = tasks[0]!.run(ctx("resume", 4));
    await Promise.resolve();
    expect(retry).toHaveBeenCalledTimes(1);
    dispatchConnectivityRestored("health_ok"); // 조정자는 실행 중이라 작업에 넘기지 않는다
    const second = vi.fn(async () => {});
    retry.mockImplementation(second as never);
    release(); // 끊긴 채 보낸 다시 읽기 실패로 끝남 — 화면은 여전히 실패(등록 유지)
    await running;
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it("재감사 D: 진행 중 신호가 없었으면 끝난 뒤 더 읽지 않는다", async () => {
    const retry = vi.fn(async () => {});
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("resume", 5));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("재감사 결함 1: 끊긴 채 복귀해 앱 복귀 다시 읽기가 실패 → 화면을 보는 중 연결이 돌아오면(5초 뒤) 다시 읽는다", async () => {
    const retry = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    try {
      act(() => root.render(<HookHarness active={true} retry={retry} />));
      await tasks[0]!.run(ctx("resume", 2)); // 아직 끊김 — 실패
      now.mockReturnValue(100_000 + 20_000); // 20초 뒤 연결 복귀
      await tasks[0]!.run(ctx("reconnect", 2));
      expect(retry).toHaveBeenCalledTimes(2);
      await tasks[0]!.run(ctx("reconnect", 2)); // 같은 순번 연결 복귀는 1회
      expect(retry).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });
  it("재감사 3차: 정상인 동안 앱 복귀가 있었으면(작업 미등록) 다음 끊김에서도 연결 복귀 1회 허용", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("reconnect", 1)); // 보이는 구간 A 에서 사용
    act(() => root.render(<HookHarness active={false} retry={retry} />)); // 회복 — 정상인 채로 복귀 여러 번(순번 2~4)
    act(() => root.render(<HookHarness active={true} retry={retry} />)); // 구간 B(순번 5)에서 또 끊김
    await tasks[0]!.run(ctx("reconnect", 5));
    await tasks[0]!.run(ctx("reconnect", 5));
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it("다시 시도가 오류를 잠깐 풀었다 다시 실패해도(실제 흐름) 같은 보이는 구간에서 연결 복귀 재시도 없음 (재감사 N1)", async () => {
    const retry = vi.fn();
    act(() => root.render(<HookHarness active={true} retry={retry} />));
    await tasks[0]!.run(ctx("reconnect"));
    act(() => root.render(<HookHarness active={false} retry={retry} />)); // 다시 시도 시작 = 오류 해제
    act(() => root.render(<HookHarness active={true} retry={retry} />)); // 또 실패
    await tasks[0]!.run(ctx("reconnect"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("같은 화면 두 개는 서로 다른 작업 ID (F12)", () => {
    function Two() {
      useRetryOnReconnect("same", true, () => {});
      useRetryOnReconnect("same", true, () => {});
      return null;
    }
    act(() => root.render(<Two />));
    expect(tasks).toHaveLength(2);
    expect(tasks[0]!.id).not.toBe(tasks[1]!.id);
  });
  it("triggers 지정 — 연결 복귀 전용", () => {
    act(() => root.render(<HookHarnessTriggers />));
    expect(tasks[0]!.triggers).toEqual(["reconnect"]);
  });
});

function HookHarnessTriggers() {
  useRetryOnReconnect("r", true, () => {}, ["reconnect"]);
  return null;
}

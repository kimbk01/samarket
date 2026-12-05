// @vitest-environment jsdom
/**
 * 최종 감사 2026-12-06 결함 4 — 표준 실패 화면은 연결이 돌아오거나 앱이 다시 보이면 「다시 시도」를 1번 스스로 부른다.
 * 화면이 같은 다시 읽기를 이미 등록했으면 끈다(두 번 부르지 않음). 다시 읽기마다 실패 화면이 다시 그려져도
 * 같은 순번 연결 복귀는 1번(재감사 F1·N1 순환 차단 유지).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks: AppResumeTask[] = [];
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k };
  return { useI18n: () => value };
});

import { LOAD_FAILURE_RECONNECT_ONLY, LoadFailureState } from "@/components/net/LoadFailureState";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import { __resetConnectivityRestoredForTest } from "@/lib/net/connectivity-restored-event";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const ctx = (trigger: "resume" | "reconnect", epoch: number) => ({
  epoch,
  hiddenMs: null,
  signal: new AbortController().signal,
  source: trigger === "reconnect" ? "health_ok" : "v",
  session: "fresh" as const,
  trigger,
});

beforeEach(() => {
  tasks.length = 0;
  __resetConnectivityRestoredForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("표준 실패 화면 자동 다시 읽기", () => {
  it("다시 시도가 있으면 연결 복귀·앱 복귀 작업을 등록하고, 실행하면 그 함수를 부른다", async () => {
    const retry = vi.fn();
    act(() => root.render(<LoadFailureState onRetry={retry} testId="t-a" />));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.triggers).toEqual(["resume", "reconnect"]);
    await tasks[0]!.run(ctx("reconnect", 1));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("화면이 이미 등록한 경우(autoRetryOnReconnect=false)·접근 불가(forbidden)·다시 시도 없음은 등록하지 않는다", () => {
    act(() =>
      root.render(
        <>
          <LoadFailureState onRetry={() => {}} testId="t-b" autoRetryOnReconnect={false} />
          <LoadFailureState onRetry={() => {}} testId="t-c" reason="forbidden" />
          <LoadFailureState testId="t-d" />
        </>
      )
    );
    expect(tasks).toHaveLength(0);
  });
  it("다시 읽기마다 실패 화면이 사라졌다 다시 그려져도 같은 순번 연결 복귀는 1번 — 신호 반복에 요청이 늘지 않는다", async () => {
    const retry = vi.fn();
    act(() => root.render(<LoadFailureState onRetry={retry} testId="t-e" />));
    await tasks[0]!.run(ctx("reconnect", 7));
    for (let i = 0; i < 3; i += 1) {
      act(() => root.render(<div />)); // 다시 읽는 중 — 실패 화면 사라짐
      act(() => root.render(<LoadFailureState onRetry={retry} testId="t-e" />)); // 또 실패
      await tasks[0]!.run(ctx("reconnect", 7));
    }
    expect(retry).toHaveBeenCalledTimes(1);
    await tasks[0]!.run(ctx("resume", 8)); // 앱 복귀 = 새 순번
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it("재감사 2차 낮음: 화면을 떠났다 같은 복귀 구간에 다시 들어와 또 실패해도 연결 복귀 자동 다시 읽기는 막히지 않는다", async () => {
    const retry = vi.fn();
    const start = window.location.pathname;
    act(() => root.render(<LoadFailureState onRetry={retry} testId="t-nav" />));
    await tasks[0]!.run(ctx("reconnect", 21));
    expect(retry).toHaveBeenCalledTimes(1);
    window.history.pushState({}, "", "/other-screen"); // 다른 화면으로 이동
    act(() => root.render(<div />));
    window.history.pushState({}, "", start); // 같은 화면으로 돌아옴
    act(() => root.render(<LoadFailureState onRetry={retry} testId="t-nav" />)); // 또 실패
    await tasks[0]!.run(ctx("reconnect", 21));
    expect(retry).toHaveBeenCalledTimes(2);
  });
  it("재감사 2차 낮음: 자동 다시 읽기와 무관하게(5초 뒤 직접 다시 시도 등) 내려갔다 다시 실패하면 새 기록", async () => {
    vi.useFakeTimers();
    try {
      const retry = vi.fn();
      act(() => root.render(<LoadFailureState onRetry={retry} testId="t-manual" />));
      await tasks[0]!.run(ctx("reconnect", 22));
      vi.advanceTimersByTime(6_000);
      act(() => root.render(<div />)); // 직접 「다시 시도」 → 불러오는 중
      act(() => root.render(<LoadFailureState onRetry={retry} testId="t-manual" />)); // 또 실패
      await tasks[0]!.run(ctx("reconnect", 22));
      expect(retry).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("재감사 C: 같은 이름 실패 화면이 동시에 두 개면 서로 막지 않는다 — 연결 복귀·앱 복귀 둘 다 각각 1번", async () => {
    const a = vi.fn();
    const b = vi.fn();
    act(() =>
      root.render(
        <>
          <LoadFailureState onRetry={a} testId="t-same" />
          <LoadFailureState onRetry={b} testId="t-same" />
        </>
      )
    );
    expect(tasks).toHaveLength(2);
    for (const task of [...tasks]) await task.run(ctx("reconnect", 11));
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1]);
    for (const task of [...tasks]) await task.run(ctx("resume", 12));
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([2, 2]);
  });
  it("재감사 2차: 앱 복귀 때 스스로 다시 읽는 화면(주문 목록·상세)은 연결 복귀만 — 앱 복귀 1번에 요청 2번 없음", () => {
    act(() => root.render(<LoadFailureState onRetry={vi.fn()} autoRetryTriggers={LOAD_FAILURE_RECONNECT_ONLY} testId="t-orders" />));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.triggers).toEqual(["reconnect"]);
    act(() =>
      root.render(
        <MyStateView kind="error" error={{ onRetry: vi.fn(), autoRetryTriggers: LOAD_FAILURE_RECONNECT_ONLY }} />
      )
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.triggers).toEqual(["reconnect"]);
  });
  it("내정보 공통 상태 화면(MyStateView) 오류도 같은 자동 다시 읽기", async () => {
    const retry = vi.fn();
    act(() => root.render(<MyStateView kind="error" error={{ onRetry: retry }} />));
    expect(tasks).toHaveLength(1);
    await tasks[0]!.run(ctx("reconnect", 1));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

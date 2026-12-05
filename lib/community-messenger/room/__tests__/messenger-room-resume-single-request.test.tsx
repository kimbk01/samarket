// @vitest-environment jsdom
/**
 * 재감사 낮음 13 (c) — 메신저 방 타임라인 첫 읽기 실패 화면이 떠 있을 때 앱 복귀(숨김 → 보임) 1번에 요청 1번.
 * 실패 화면(`LoadFailureState` → `retryTimelineLoad`)과 화면 복귀 따라잡기(`after=`·최신 창·조용한 refresh)가
 * 같은 복귀에 둘 다 나가던 것 — 실패 화면 쪽을 남기고, 실패 화면이 떠 있는 동안은 따라잡기를 건너뛴다.
 * 성공 상태(실패 화면 없음)의 따라잡기는 그대로(메신저 방 메시지 계약).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks = vi.hoisted(() => [] as AppResumeTask[]);
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));

import { LoadFailureState } from "@/components/net/LoadFailureState";
import { useMessengerRoomVisibilityBusCatchup } from "@/lib/community-messenger/room/use-messenger-room-visibility-bus-catchup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });

const catchUp = vi.fn(async () => false);
const latest = vi.fn(async () => false);
const refresh = vi.fn(async () => {});
const retryTimelineLoad = vi.fn();

function Harness({ failed }: { failed: boolean }) {
  useMessengerRoomVisibilityBusCatchup({
    roomId: "r1",
    streamRoomId: "r1",
    catchUpNewerMessages: catchUp,
    reconcileLatestMessages: latest,
    refresh,
    timelineFailureShown: failed,
  });
  return failed ? <LoadFailureState onRetry={retryTimelineLoad} testId="messenger-room-timeline-load-failure" /> : <p data-ok="" />;
}

let host: HTMLDivElement;
let root: Root;

/** 숨김 → 5초 → 보임. 조정자는 보임 때 등록된 작업을 앱 복귀 신호로 1번 부른다(여기서는 직접 실행). */
async function hideThenShow() {
  visibility = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(5_000);
  visibility = "visible";
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    for (const task of [...tasks]) {
      await task.run({
        epoch: 1,
        hiddenMs: 5_000,
        signal: new AbortController().signal,
        source: "visibility_visible",
        session: "fresh",
        trigger: "resume",
      } as never);
    }
  });
  await act(async () => {
    vi.advanceTimersByTime(2_000);
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
  visibility = "visible";
  tasks.length = 0;
  catchUp.mockClear();
  latest.mockClear();
  refresh.mockClear();
  retryTimelineLoad.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("메신저 방 앱 복귀 1번 = 요청 1번", () => {
  it("첫 읽기 실패 화면이 떠 있으면: 실패 화면 다시 읽기 1번 · 따라잡기(after=·최신 창·조용한 refresh) 0번", async () => {
    // 고치기 전: 따라잡기도 같이 나가 요청 2갈래(after=/latest + 실패 화면 다시 읽기)
    act(() => root.render(<Harness failed />));
    await hideThenShow();
    expect(retryTimelineLoad).toHaveBeenCalledTimes(1);
    expect(catchUp).not.toHaveBeenCalled();
    expect(latest).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("성공 상태(실패 화면 없음)는 따라잡기 그대로 1번", async () => {
    act(() => root.render(<Harness failed={false} />));
    await hideThenShow();
    expect(retryTimelineLoad).not.toHaveBeenCalled();
    expect(catchUp).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(1);
  });
});

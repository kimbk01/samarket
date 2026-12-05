// @vitest-environment jsdom
/**
 * 최종 감사 2026-12-06 낮음 9 — 연결 문제 감지(띠·실패 화면·환율 칸 3벌)와 「다시 시도」 누름 처리(2벌)를 하나로 합친 훅.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveNetworkNoticeProblem, useNetworkNoticeProblem } from "@/lib/net/use-network-notice-problem";
import { useRetryPending } from "@/components/net/use-retry-pending";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("연결 문제 상태 단일 정의", () => {
  it("판정이 정상이어도 기기 끊김이면 끊김 · 판정 문제는 그대로", () => {
    expect(resolveNetworkNoticeProblem("ok", true)).toBeNull();
    expect(resolveNetworkNoticeProblem("ok", false)).toBe("device_offline");
    expect(resolveNetworkNoticeProblem("dibay_unreachable", true)).toBe("dibay_unreachable");
  });
  it("기기 끊김·복귀 이벤트를 따라 바뀐다", () => {
    const seen: (string | null)[] = [];
    function Probe() {
      seen.push(useNetworkNoticeProblem());
      return null;
    }
    act(() => root.render(<Probe />));
    expect(seen.at(-1)).toBeNull();
    act(() => window.dispatchEvent(new Event("offline")));
    expect(seen.at(-1)).toBe("device_offline");
    act(() => window.dispatchEvent(new Event("online")));
    expect(seen.at(-1)).toBeNull();
  });
});

describe("「다시 시도」 누름 처리 단일 정의", () => {
  it("Promise 가 끝날 때까지 누르는 중 · 그동안 다시 눌러도 1번 · 끝나면 풀림", async () => {
    let release!: () => void;
    const onRetry = vi.fn(() => new Promise<void>((r) => (release = r)));
    let api!: ReturnType<typeof useRetryPending>;
    const expose = (v: ReturnType<typeof useRetryPending>) => {
      api = v;
    };
    function Probe({ onValue }: { onValue: typeof expose }) {
      onValue(useRetryPending(onRetry));
      return null;
    }
    act(() => root.render(<Probe onValue={expose} />));
    act(() => api.handleRetry());
    expect(api.retrying).toBe(true);
    act(() => api.handleRetry());
    expect(onRetry).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(api.retrying).toBe(false);
  });
  it("다시 시도가 던져도 누르는 중이 풀린다 · 화면이 사라진 뒤 끝나도 오류 없음", async () => {
    let api!: ReturnType<typeof useRetryPending>;
    const expose = (v: ReturnType<typeof useRetryPending>) => {
      api = v;
    };
    function Probe({ fn, onValue = expose }: { fn: () => unknown; onValue?: typeof expose }) {
      onValue(useRetryPending(fn));
      return null;
    }
    act(() =>
      root.render(
        <Probe
          fn={() => {
            throw new Error("x");
          }}
        />
      )
    );
    await act(async () => {
      api.handleRetry();
      await Promise.resolve();
    });
    expect(api.retrying).toBe(false);
    let release!: () => void;
    act(() => root.render(<Probe fn={() => new Promise<void>((r) => (release = r))} />));
    act(() => api.handleRetry());
    act(() => root.render(<div />));
    await act(async () => {
      release();
      await Promise.resolve();
    });
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k };
  return { useI18n: () => value };
});
const noteNotice = vi.fn();
vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryNetworkNotice: (...a: unknown[]) => noteNotice(...a) }));

import { NetworkStatusBar, NETWORK_STATUS_BAR_RESTORED_MS } from "@/components/net/NetworkStatusBar";
import { LoadFailureState, resolveLoadFailureCopy } from "@/components/net/LoadFailureState";
import {
  __resetNetworkHealthForTest,
  evaluateAfterDibayTrouble,
  noteDibayRequestHealthy,
} from "@/lib/net/network-health.client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  __resetNetworkHealthForTest();
  noteNotice.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function makeUnstable() {
  let clock = 0;
  await evaluateAfterDibayTrouble({
    rawFetch: (async () => {
      clock = 9_000;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch,
    checkUrl: () => "x",
    now: () => clock,
    stallMs: 8000,
  });
}

describe("하단 상태 띠 — 시안 대로 상태별 문구·색 · 복귀 2초", () => {
  it("정상이면 아무것도 그리지 않는다", () => {
    act(() => root.render(<NetworkStatusBar />));
    expect(host.querySelector(".network-status-bar")).toBeNull();
  });

  it("불안정 → 주황 띠 「인터넷 연결 불안정」 · 누르기 막는 버튼 없음 · 떠 있는 버튼 올림 값", async () => {
    act(() => root.render(<NetworkStatusBar />));
    await act(async () => {
      await makeUnstable();
    });
    const bar = host.querySelector(".network-status-bar");
    expect(bar?.getAttribute("data-tone")).toBe("device_unstable");
    expect(bar?.textContent).toBe("net_bar_unstable");
    expect(bar?.querySelector("button")).toBeNull();
    expect(document.documentElement.getAttribute("data-network-notice")).toBe("device_unstable");
    expect(noteNotice).toHaveBeenCalledWith("device_unstable", "network");
  });

  it("문제 → 정상: 초록 「다시 연결됨」 2초 뒤 사라짐", async () => {
    vi.useFakeTimers();
    act(() => root.render(<NetworkStatusBar />));
    await act(async () => {
      await makeUnstable();
    });
    act(() => noteDibayRequestHealthy());
    expect(host.querySelector(".network-status-bar")?.getAttribute("data-tone")).toBe("restored");
    expect(host.querySelector(".network-status-bar")?.textContent).toBe("net_bar_restored");
    act(() => {
      vi.advanceTimersByTime(NETWORK_STATUS_BAR_RESTORED_MS);
    });
    expect(host.querySelector(".network-status-bar")).toBeNull();
    expect(document.documentElement.hasAttribute("data-network-notice")).toBe(false);
  });
});

describe("실패 화면 — 판정별 문구 하나 · 다시 시도 중 스피너·중복 누름 막음", () => {
  it("문구 선택", () => {
    expect(resolveLoadFailureCopy("device_offline").title).toBe("load_fail_offline_title");
    expect(resolveLoadFailureCopy("device_unstable").title).toBe("load_fail_unstable_title");
    expect(resolveLoadFailureCopy("dibay_unreachable").title).toBe("load_fail_dibay_title");
    expect(resolveLoadFailureCopy("ok").title).toBe("load_fail_generic_title"); // 서버가 응답했는데 실패 — 연결 문구 아님
    expect(resolveLoadFailureCopy("device_offline", "forbidden").body).toBe("load_fail_forbidden_body");
  });

  it("다시 시도 → 끝날 때까지 스피너 · 두 번 눌러도 1번만", async () => {
    let finish!: () => void;
    const onRetry = vi.fn(() => new Promise<void>((r) => (finish = r)));
    act(() => root.render(<LoadFailureState onRetry={onRetry} />));
    const btn = host.querySelector("button")!;
    expect(btn.textContent).toBe("common_retry");
    act(() => btn.click());
    act(() => btn.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("load_fail_retrying");
    await act(async () => {
      finish();
    });
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("common_retry");
  });
});

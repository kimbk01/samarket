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
// 표준 실패 화면의 자동 다시 읽기 등록(결함 4)은 load-failure-auto-retry.test 가 본다 — 여기서는 조정자를 비운다
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({ registerAppResumeTask: () => () => {} }));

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
    // 기록은 판정 쪽이 정상 복귀 때 구간당 1번 — 띠가 그리거나 다시 마운트해도 보내지 않는다(감사 2차 §7-14)
    expect(noteNotice).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<NetworkStatusBar />));
    expect(noteNotice).not.toHaveBeenCalled();
    act(() => noteDibayRequestHealthy());
    expect(noteNotice).toHaveBeenCalledTimes(1);
    expect(noteNotice.mock.calls[0]!.slice(0, 2)).toEqual(["device_unstable", "network"]);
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

describe("최종 감사 2026-12-06 낮음 16 — 정상으로 바뀌는 순간 띠가 사라졌다 다시 나오지 않는다", () => {
  it("문제 → 다시 연결됨: 띠가 한 번도 빠지지 않고 · html 표시도 한 번도 빠지지 않는다(내용 32px 튐 없음)", async () => {
    vi.useFakeTimers();
    act(() => root.render(<NetworkStatusBar />));
    await act(async () => {
      await makeUnstable();
    });
    expect(host.querySelector(".network-status-bar")).not.toBeNull();
    let barGone = 0;
    const countBar = (records: MutationRecord[]) => {
      for (const r of records) {
        r.removedNodes.forEach((n) => {
          if (n instanceof HTMLElement && n.classList.contains("network-status-bar")) barGone += 1;
        });
      }
    };
    const domObserver = new MutationObserver(countBar);
    domObserver.observe(host, { childList: true, subtree: true });
    const removeAttr = vi.spyOn(document.documentElement, "removeAttribute");
    act(() => noteDibayRequestHealthy());
    countBar(domObserver.takeRecords());
    domObserver.disconnect();
    const noticeGone = removeAttr.mock.calls.filter(([name]) => name === "data-network-notice").length;
    removeAttr.mockRestore();
    expect(host.querySelector(".network-status-bar")?.getAttribute("data-tone")).toBe("restored");
    expect([barGone, noticeGone]).toEqual([0, 0]);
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

describe("재감사 결함 4 — 서버가 알려 준 뜻 있는 이유는 연결이 정상일 때 설명 줄로", () => {
  it("연결 정상 + detail → 설명 줄 = detail (고치기 전: 버려짐)", () => {
    act(() => root.render(<LoadFailureState onRetry={() => undefined} detail="로그인이 필요해요" />));
    const d = host.querySelector("[data-load-failure-detail]");
    expect(d?.textContent).toBe("로그인이 필요해요");
  });
  it("연결 문제(불안정)면 detail 대신 연결 문구", async () => {
    act(() => root.render(<LoadFailureState onRetry={() => undefined} detail="로그인이 필요해요" />));
    await act(async () => {
      await makeUnstable();
    });
    expect(host.querySelector("[data-load-failure-detail]")).toBeNull();
    expect(host.textContent).toContain("load_fail_later_body");
  });
});

describe("재감사 결함 5 — 하단 탭 없는 화면도 띠는 안전 영역 바로 위(헤더를 가리지 않음 · 설계 §5-2) · 구조 확인", () => {
  it("기본 규칙이 위쪽 알약이 아니라 아래 전체 폭", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/app-bottom-nav.css`, "utf8");
    const base = css.slice(css.indexOf(".network-status-bar {"), css.indexOf("}", css.indexOf(".network-status-bar {")));
    // 기기 안전 영역 값 그대로 — 탭 없는 화면은 띠가 뜨는 동안 `--safe-bottom` 에 띠 높이를 더하므로(결함 2) 그 값을 쓰면 띠도 같이 올라간다
    expect(base).toContain("bottom: var(--safe-bottom-device, 0px);");
    expect(base).toContain("left: 0;");
    expect(base).not.toContain("--safe-top");
    expect(base).not.toContain("translateX");
  });
});

describe("실기 FAIL 2026-12-05 22:24 — 옆 메뉴 화면도 띠 높이만큼 떠 있는 버튼을 올린다 · 구조 확인", () => {
  it("올림 값 규칙이 옆 메뉴를 빼지 않는다(키보드 열림만 뺀다)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/app-bottom-nav.css`, "utf8");
    const at = css.indexOf("--network-status-bar-h: 32px;");
    const rule = css.slice(css.lastIndexOf("html[data-network-notice]", at), at);
    expect(rule).toContain(":not([data-shell-bottom-nav-keyboard-hidden])");
    expect(rule).not.toContain("side-rail");
  });
});

describe("최종 감사 2026-12-06 결함 2 — 하단 탭 없는 화면: 띠가 뜨는 동안 안전 영역 값에 띠 높이 · 구조 확인", () => {
  it("탭 없는 화면·키보드 닫힘에서만 --safe-bottom 에 32px 을 더하고, 키보드 열림이면 띠를 숨긴다", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/app-bottom-nav.css`, "utf8");
    const head = 'html[data-network-notice]:not([data-shell-bottom-nav]):not([data-kb-open="true"]) {';
    const at = css.indexOf(head);
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf("}", at))).toContain(
      "--safe-bottom: calc(var(--safe-bottom-device, 0px) + 32px);"
    );
    const kb = 'html[data-network-notice]:not([data-shell-bottom-nav])[data-kb-open="true"] .network-status-bar {';
    const kat = css.indexOf(kb);
    expect(kat).toBeGreaterThan(-1);
    expect(css.slice(kat, css.indexOf("}", kat))).toContain("visibility: hidden;");
  });
  it("토스트는 --safe-bottom 하나만 — 띠 높이를 두 번 더하지 않는다", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/dibay-overlay.css`, "utf8");
    expect(css).not.toContain("html[data-network-notice]:not([data-shell-bottom-nav]) .dibay-toast-stack");
    const at = css.indexOf("html:not([data-shell-bottom-nav]) .dibay-toast-stack {");
    expect(css.slice(at, css.indexOf("}", at))).toContain("bottom: calc(var(--safe-bottom) + 1rem);");
  });
  it("구조 확인 · 낮음 14: 시트·팝업 안에서는 띠 높이를 빼고 기기 안전 영역만 (띠보다 위에 그려지므로 시트 아래 32px 빈 칸 없음)", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/app/dibay-overlay.css`, "utf8");
    const head = 'html[data-network-notice]:not([data-shell-bottom-nav]):not([data-kb-open="true"]) .dibay-overlay-root {';
    const at = css.indexOf(head);
    expect(at).toBeGreaterThan(-1);
    const block = css.slice(at, css.indexOf("}", at));
    expect(block).toContain("--safe-bottom: var(--safe-bottom-device, 0px);");
    expect(block).toContain("--kb-safe-bottom: var(--safe-bottom-device, 0px);");
    // 시트(1300)가 띠(1250)보다 위 — 띠 자리를 비울 필요가 없다는 전제
    const nav = readFileSync(`${process.cwd()}/lib/main-menu/bottom-nav-config.ts`, "utf8");
    expect(nav).toContain('export const MAIN_BOTTOM_NAV_SHEET_Z_CLASS = "z-[1300]";');
    const bar = readFileSync(`${process.cwd()}/app/app-bottom-nav.css`, "utf8");
    const barAt = bar.indexOf(".network-status-bar {");
    expect(bar.slice(barAt, bar.indexOf("}", barAt))).toContain("z-index: 1250;");
  });
});

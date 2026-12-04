/**
 * @vitest-environment jsdom
 */
/**
 * 파일 고르기 창 표시 — 실제 문서 이벤트 연결 (설계 app-entry-reaudit-2026-12-04 9절 · 재감사).
 * 코드로 여는 숨은 파일 입력(input.click())도 click 이 생기고, 고르기(change)·취소(cancel) 때 풀린다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readSafeReloadStateNow,
  resetWebVersionResumeCheckForTests,
  runWebVersionResumeCheck,
  startWebVersionResumeCheck,
  waitForWebVersionResumeDecision,
  WEB_VERSION_CHECK_MIN_HIDDEN_MS,
} from "@/lib/startup/web-version-resume.client";

vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryUpdateReload: vi.fn(), noteEntryUpdateSkip: vi.fn() }));
vi.mock("@/lib/call/own-live-call", () => ({ readOwnLiveCall: () => null }));

const noopDeps = {
  now: () => Date.now(),
  localSha: () => null,
  fetchRemoteSha: async () => null,
  reload: () => {},
  readState: readSafeReloadStateNow,
};

let input: HTMLInputElement;

beforeEach(() => {
  resetWebVersionResumeCheckForTests();
  input = document.createElement("input");
  input.type = "file";
  input.style.display = "none";
  document.body.appendChild(input);
});

afterEach(() => {
  input.remove();
});

describe("파일 고르기 창", () => {
  it("숨은 파일 입력을 코드로 누르면 열림, 고르면 닫힘", () => {
    startWebVersionResumeCheck(noopDeps);
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(false);
    input.click();
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(true);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(false);
  });

  it("취소(cancel, 거품 없음)도 닫힘", () => {
    startWebVersionResumeCheck(noopDeps);
    input.click();
    input.dispatchEvent(new Event("cancel"));
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(false);
  });

  it("주소의 ? 뒤 값도 판정 입력에 들어간다", () => {
    window.history.replaceState(null, "", "/community-messenger?section=pick");
    expect(readSafeReloadStateNow().search).toBe("?section=pick");
    window.history.replaceState(null, "", "/");
  });
});

describe("복귀 조정자 대기 — 새 배포 판정 먼저 (재감사 10-4 7번 · H3)", () => {
  it("확인 중이면 결과(새로고침 아님)가 날 때까지 기다린다", async () => {
    let release: (v: string | null) => void = () => {};
    const remote = new Promise<string | null>((r) => (release = r));
    const reload = vi.fn();
    void runWebVersionResumeCheck(WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1, {
      now: () => 5_000_000,
      localSha: () => "aaaaaaa",
      fetchRemoteSha: () => remote,
      reload,
      readState: () => ({ pathname: "/philife", visible: true, liveCall: false, editing: false, modalOpen: false }),
    });
    let waited = false;
    void waitForWebVersionResumeDecision(new AbortController().signal, 10_000).then(() => (waited = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(waited).toBe(false);
    release("aaaaaaa"); // 같은 배포 = 새로고침 없음 → 풀림
    await vi.waitFor(() => expect(waited).toBe(true));
    expect(reload).not.toHaveBeenCalled();
  });

  it("확인이 없으면 바로 · 상한이 지나면 더 기다리지 않는다", async () => {
    let first = false;
    void waitForWebVersionResumeDecision(new AbortController().signal).then(() => (first = true));
    await vi.waitFor(() => expect(first).toBe(true));
    void runWebVersionResumeCheck(WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1, {
      now: () => 9_000_000,
      localSha: () => "aaaaaaa",
      fetchRemoteSha: () => new Promise<string | null>(() => {}),
      reload: () => {},
      readState: () => ({ pathname: "/philife", visible: true, liveCall: false, editing: false, modalOpen: false }),
    });
    let capped = false;
    void waitForWebVersionResumeDecision(new AbortController().signal, 30).then(() => (capped = true));
    await vi.waitFor(() => expect(capped).toBe(true));
  });

  it("결과가 「새로고침」이면 상한이 지나도 풀지 않는다(문서가 내려가며 숨김으로 중단) — 1단계 독립 재감사 4", async () => {
    void runWebVersionResumeCheck(WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1, {
      now: () => 20_000_000,
      localSha: () => "aaaaaaa",
      fetchRemoteSha: async () => "bbbbbbb",
      reload: () => {},
      readState: () => ({ pathname: "/philife", visible: true, liveCall: false, editing: false, modalOpen: false }),
    });
    const ctrl = new AbortController();
    let waited = false;
    void waitForWebVersionResumeDecision(ctrl.signal, 30).then(() => (waited = true));
    await new Promise((r) => setTimeout(r, 80));
    expect(waited).toBe(false);
    ctrl.abort();
    await vi.waitFor(() => expect(waited).toBe(true));
  });
});


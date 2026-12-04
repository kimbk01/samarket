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
  startWebVersionResumeCheck,
} from "@/lib/startup/web-version-resume.client";

vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryUpdateReload: vi.fn() }));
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

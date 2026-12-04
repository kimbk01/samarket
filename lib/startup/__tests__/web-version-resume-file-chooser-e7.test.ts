/**
 * @vitest-environment jsdom
 */
/**
 * E7 — 파일 고르기 표시는 다음 복귀 1번에만 쓰고 지운다 (설계 app-entry-reaudit-2026-12-04 10-4 6번).
 * 문서 처리기가 남지 않게 이 시험만 별도 파일(시작은 문서당 1번).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  readSafeReloadStateNow,
  resetWebVersionResumeCheckForTests,
  startWebVersionResumeCheck,
  WEB_VERSION_CHECK_MIN_HIDDEN_MS,
} from "@/lib/startup/web-version-resume.client";

vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryUpdateReload: vi.fn(), noteEntryUpdateSkip: vi.fn() }));
vi.mock("@/lib/call/own-live-call", () => ({ readOwnLiveCall: () => null }));

let input: HTMLInputElement;
beforeEach(() => {
  resetWebVersionResumeCheckForTests();
  input = document.createElement("input");
  input.type = "file";
  input.style.display = "none";
  document.body.appendChild(input);
});

describe("E7 — 취소 신호 없는 WebView 에서 파일 고르기 표시가 남지 않음 (재감사 10-4 6번)", () => {
  let vis: DocumentVisibilityState = "visible";
  let clock = 1_000_000;
  beforeEach(() => {
    vis = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
  });
  const setVis = (v: DocumentVisibilityState) => {
    vis = v;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("고르기 창 때문에 숨겨졌다 돌아오면 그 복귀만 막고 표시는 지운다 — 다음 복귀는 정상 판정", async () => {
    const reload = vi.fn();
    const noteSkip = vi.fn();
    startWebVersionResumeCheck({
      now: () => clock,
      localSha: () => "aaaaaaa",
      fetchRemoteSha: async () => "bbbbbbb",
      reload,
      readState: () => ({ ...readSafeReloadStateNow(), pathname: "/philife", search: "", visible: vis === "visible" }),
      noteSkip,
    });
    input.click();
    setVis("hidden");
    clock += WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1;
    setVis("visible");
    // 취소·고르기 신호 없음 — 이 복귀 동안은 보호(조각 실패 새로고침도 같은 값을 읽음), 다음 숨김 때 지움
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(true);
    await vi.waitFor(() => expect(noteSkip).toHaveBeenCalledWith("file_chooser", WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1));
    expect(reload).not.toHaveBeenCalled();
    setVis("hidden");
    expect(readSafeReloadStateNow().fileChooserOpen).toBe(false);
    clock += 2 * (WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1);
    setVis("visible");
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

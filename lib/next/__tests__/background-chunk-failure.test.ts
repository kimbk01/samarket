// @vitest-environment jsdom
/**
 * 화면 밖 조각 실패 — 설계 app-entry-reaudit-2026-12-04 설계 2 (#867 보완).
 * 고치기 전: 전역 처리기가 바로(또는 연결 복귀 순간) 전체 새로고침 → 보던 화면이 통째로 다시 열림(실기 2026-12-04 11:35).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetBackgroundChunkFailureForTest,
  isBackgroundChunkReloadPending,
  noteBackgroundChunkLoadFailure,
} from "@/lib/next/background-chunk-failure.client";
import { CONNECTIVITY_RESTORED_EVENT } from "@/lib/net/connectivity-restored-event";

let vis: DocumentVisibilityState = "visible";
let offline = false;
let pathname = "/market";
let listener: (() => void) | null = null;
const reload = vi.fn();

const state = () => ({ pathname, visible: vis === "visible", liveCall: false, editing: false, modalOpen: false, navigating: false });

function setup() {
  __resetBackgroundChunkFailureForTest({
    isOffline: () => offline,
    readState: state,
    reload,
    visibility: () => vis,
    addVisibilityListener: (l) => {
      listener = l;
    },
  });
}
const hide = () => {
  vis = "hidden";
  listener?.();
};
const show = () => {
  vis = "visible";
  listener?.();
};

beforeEach(() => {
  vis = "visible";
  offline = false;
  pathname = "/market";
  listener = null;
  reload.mockReset();
  setup();
});

describe("화면 밖 조각 실패", () => {
  it("실패 순간 새로고침 0 · 연결 복귀 신호에도 0", () => {
    offline = true;
    noteBackgroundChunkLoadFailure();
    offline = false;
    window.dispatchEvent(new CustomEvent(CONNECTIVITY_RESTORED_EVENT, { detail: { source: "test" } }));
    expect(reload).not.toHaveBeenCalled();
    expect(isBackgroundChunkReloadPending()).toBe(true);
  });

  it("다음 숨김→복귀 때 허브 화면이면 1번", () => {
    noteBackgroundChunkLoadFailure();
    noteBackgroundChunkLoadFailure();
    hide();
    expect(reload).not.toHaveBeenCalled();
    show();
    expect(reload).toHaveBeenCalledTimes(1);
    hide();
    show();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("복귀 때 인터넷 없음·허브 아님이면 미루고 다음 복귀에 다시 본다", () => {
    noteBackgroundChunkLoadFailure();
    offline = true;
    hide();
    show();
    expect(reload).not.toHaveBeenCalled();
    offline = false;
    pathname = "/post/abc";
    hide();
    show();
    expect(reload).not.toHaveBeenCalled();
    pathname = "/market";
    hide();
    show();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("숨긴 적 없이 보임 신호만 오면 아무것도 안 함", () => {
    noteBackgroundChunkLoadFailure();
    show();
    expect(reload).not.toHaveBeenCalled();
  });
});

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
let reachable = true;
let inputAt: number | null = null;
const reload = vi.fn();

const state = () => ({ pathname, visible: vis === "visible", liveCall: false, editing: false, modalOpen: false, navigating: false });

function setup() {
  __resetBackgroundChunkFailureForTest({
    isOffline: () => offline,
    confirmReachable: async () => reachable,
    lastInputAt: () => inputAt,
    now: () => 1_000,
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
  reachable = true;
  inputAt = null;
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

  it("인터넷 없을 때 실패 → 다음 숨김→복귀 때 허브 화면이면 1번", async () => {
    offline = true;
    noteBackgroundChunkLoadFailure();
    noteBackgroundChunkLoadFailure();
    offline = false;
    hide();
    expect(reload).not.toHaveBeenCalled();
    show();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    hide();
    show();
    await Promise.resolve();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("복귀 때 인터넷 없음·허브 아님이면 미루고 다음 복귀에 다시 본다", async () => {
    pathname = "/post/abc";
    noteBackgroundChunkLoadFailure();
    expect(reload).not.toHaveBeenCalled();
    offline = true;
    pathname = "/market";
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
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("숨긴 적 없이 보임 신호만 오면 아무것도 안 함", () => {
    offline = true;
    noteBackgroundChunkLoadFailure();
    offline = false;
    show();
    expect(reload).not.toHaveBeenCalled();
  });

  it("E4(재감사 10-4 5번): 인터넷이 있고 지금 허브 화면이면 다음 복귀까지 미루지 않고 확인 1건 뒤 바로 1번", async () => {
    noteBackgroundChunkLoadFailure();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(isBackgroundChunkReloadPending()).toBe(false);
  });

  it("확인 요청이 실패하면(와이파이만 붙고 인터넷 없음) 새로고침하지 않고 다음 복귀에 다시 — 1단계 독립 재감사 3", async () => {
    reachable = false;
    noteBackgroundChunkLoadFailure();
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).not.toHaveBeenCalled();
    expect(isBackgroundChunkReloadPending()).toBe(true);
    reachable = true;
    hide();
    show();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("E4: 인터넷이 있어도 지금 안전하지 않으면(허브 아님·화면 안 보임) 미룬다", () => {
    pathname = "/chats/room-1";
    noteBackgroundChunkLoadFailure();
    expect(reload).not.toHaveBeenCalled();
    pathname = "/market";
    vis = "hidden";
    noteBackgroundChunkLoadFailure();
    expect(reload).not.toHaveBeenCalled();
    expect(isBackgroundChunkReloadPending()).toBe(true);
  });

  it("확인을 기다리는 동안 누르거나 끌었으면 새로고침하지 않고 다음 복귀에 — 2차 재감사 A", async () => {
    inputAt = 1_000;
    noteBackgroundChunkLoadFailure();
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).not.toHaveBeenCalled();
    expect(isBackgroundChunkReloadPending()).toBe(true);
  });
});

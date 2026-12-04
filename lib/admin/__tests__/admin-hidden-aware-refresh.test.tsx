// @vitest-environment jsdom
/**
 * 재감사 v2 §5-4 — 실시간 변경 → 상세 다시 받기를 「숨김 중 건너뛰고 다시 보일 때 1번」으로 하는 공통 훅.
 * 예전 메신저 방 상세는 숨긴 탭에서도 2초마다 상세(요청당 약 16회 조회)를 다시 받았다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useHiddenAwareRefreshTrigger } from "@/lib/admin/use-hidden-aware-refresh";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let trigger: (() => void) | null = null;
let visibility: DocumentVisibilityState = "visible";

function setVisibility(v: DocumentVisibilityState) {
  visibility = v;
  document.dispatchEvent(new Event("visibilitychange"));
}

function Probe(props: { run: () => void; onTrigger: (t: () => void) => void }) {
  const t = useHiddenAwareRefreshTrigger(props.run, 2000);
  const { onTrigger } = props;
  useEffect(() => onTrigger(t), [onTrigger, t]);
  return null;
}

async function mount(run: () => void) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<Probe run={run} onTrigger={(t) => (trigger = t)} />);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  trigger = null;
  vi.useRealTimers();
});

describe("useHiddenAwareRefreshTrigger", () => {
  it("보이는 동안: 2초 안 여러 신호는 1번으로 묶는다", async () => {
    const run = vi.fn();
    await mount(run);
    trigger!();
    trigger!();
    trigger!();
    vi.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("숨김 중: 신호가 여러 번 와도 0번, 다시 보이면 정확히 1번", async () => {
    const run = vi.fn();
    await mount(run);
    setVisibility("hidden");
    for (let i = 0; i < 10; i += 1) {
      trigger!();
      vi.advanceTimersByTime(2000);
    }
    expect(run).toHaveBeenCalledTimes(0);
    setVisibility("visible");
    expect(run).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    setVisibility("visible");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("숨김 중 신호가 없었으면 다시 보여도 받지 않는다", async () => {
    const run = vi.fn();
    await mount(run);
    setVisibility("hidden");
    setVisibility("visible");
    expect(run).toHaveBeenCalledTimes(0);
  });

  it("언마운트 뒤에는 대기 중 타이머·보임 이벤트로 실행하지 않는다", async () => {
    const run = vi.fn();
    await mount(run);
    trigger!();
    setVisibility("hidden");
    await act(async () => root?.unmount());
    root = null;
    vi.advanceTimersByTime(5000);
    setVisibility("visible");
    expect(run).toHaveBeenCalledTimes(0);
  });
});

describe("§5-4 화면 배선", () => {
  it("메신저 방 상세는 공통 훅으로 실시간 갱신을 묶는다(직접 setTimeout 금지)", () => {
    const src = readFileSync(
      path.join(process.cwd(), "components/admin/community-messenger/AdminCommunityMessengerDetailPage.tsx"),
      "utf8"
    );
    expect(src).toContain("useHiddenAwareRefreshTrigger");
    expect(src).not.toMatch(/refreshTimeoutRef/);
  });
});

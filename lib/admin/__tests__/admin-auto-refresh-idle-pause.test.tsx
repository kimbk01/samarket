// @vitest-environment jsdom
/**
 * 2026-11-29 대시보드 자동 갱신 호출 비용 설계 C — 입력 없이 10분이면 자동 갱신 쉼(선택 옵션, 대시보드만).
 * 설계: docs/audit/supabase-request-surge-2026-11-18/admin-dashboard-autorefresh-cost-design-2026-11-29.md §3 C
 * 예전 훅은 입력과 상관없이 켜 둔 동안 계속 돌았다 → 「10분 뒤 0번」 시험이 실패한다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAdminAutoRefresh } from "@/lib/admin/use-admin-auto-refresh";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let idleSeen: boolean[] = [];

function Probe(props: { run: () => void; idlePauseMs?: number }) {
  const { idle } = useAdminAutoRefresh(props.run, { intervalMs: 60_000, idlePauseMs: props.idlePauseMs });
  idleSeen.push(idle);
  return null;
}

async function mount(run: () => void, idlePauseMs?: number) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<Probe run={run} idlePauseMs={idlePauseMs} />);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  idleSeen = [];
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  vi.useRealTimers();
});

const TEN_MIN = 10 * 60_000;

describe("자동 갱신 — 입력 없음 쉼", () => {
  it("입력 없이 10분 → 그 뒤로 실행 0번 · idle 표시", async () => {
    const run = vi.fn();
    await mount(run, TEN_MIN);
    await advance(TEN_MIN - 1);
    const before = run.mock.calls.length;
    expect(before).toBe(9);
    await advance(60 * 60_000);
    expect(run.mock.calls.length).toBe(before);
    expect(idleSeen.at(-1)).toBe(true);
  });

  it("쉬는 중 입력 → 바로 1번 + 그때부터 60초 주기 · idle 해제", async () => {
    const run = vi.fn();
    await mount(run, TEN_MIN);
    await advance(TEN_MIN + 60_000);
    const n = run.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    await advance(0);
    expect(run.mock.calls.length).toBe(n + 1);
    expect(idleSeen.at(-1)).toBe(false);
    await advance(59_999);
    expect(run.mock.calls.length).toBe(n + 1);
    await advance(1);
    expect(run.mock.calls.length).toBe(n + 2);
  });

  it("입력이 계속 오면 쉬지 않는다", async () => {
    const run = vi.fn();
    await mount(run, TEN_MIN);
    for (let i = 0; i < 20; i++) {
      await advance(60_000);
      window.dispatchEvent(new MouseEvent("mousemove", { screenX: i, screenY: 0 }));
    }
    expect(run.mock.calls.length).toBe(20);
    expect(idleSeen.at(-1)).toBe(false);
  });

  it("커서가 같은 자리에 있는 mousemove(화면이 바뀌어 브라우저가 보내는 것)는 입력이 아니다", async () => {
    const run = vi.fn();
    await mount(run, TEN_MIN);
    window.dispatchEvent(new MouseEvent("mousemove", { screenX: 5, screenY: 5 }));
    for (let i = 0; i < 30; i++) {
      await advance(60_000);
      window.dispatchEvent(new MouseEvent("mousemove", { screenX: 5, screenY: 5 }));
    }
    expect(idleSeen.at(-1)).toBe(true);
    expect(run.mock.calls.length).toBe(9);
  });

  it("쉬는 중 창 다시 보임 → 바로 1번", async () => {
    const run = vi.fn();
    await mount(run, TEN_MIN);
    await advance(TEN_MIN + 60_000);
    const n = run.mock.calls.length;
    await act(async () => setHidden(true));
    await act(async () => setHidden(false));
    await advance(0);
    expect(run.mock.calls.length).toBe(n + 1);
  });

  it("옵션을 안 켠 화면(다른 관리자 화면 4곳)은 예전 그대로 계속 돈다", async () => {
    const run = vi.fn();
    await mount(run);
    await advance(30 * 60_000);
    expect(run.mock.calls.length).toBe(30);
    expect(idleSeen.every((v) => v === false)).toBe(true);
  });
});

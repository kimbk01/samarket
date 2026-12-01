// @vitest-environment jsdom
/**
 * 대시보드 자동 갱신 5분 + 종 숫자 변화 때 바로 (2026-12-01 · scaling-audit 정정 순서 ④).
 * 아래 준비는 admin-dashboard-auto-refresh.test.tsx 와 같다.
 * 원래 설명: 관리자 자동 갱신 정책 — 대시보드 주기 갱신은 핵심 지표만 · 탭 숨김 시 중단 · 겹침 없음 · 수동 새로고침은 전부(fresh).
 * 실제 컴포넌트(AdminDashboardView) + 가짜 API · 주기 타이머와 시계만 가짜(응답 본문 읽기는 실제 타이머).
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminDashboardView,
  adminDashboardBellFingerprint,
  ADMIN_DASHBOARD_REFRESH_MS as INTERVAL,
} from "@/components/admin/dashboard/AdminDashboardPage";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(""),
}));


type BellState = {
  queueLoadState: "loading" | "ok" | "error";
  queueCategories: { key: string; count: number | null; status: string }[];
};
let bellState: BellState = { queueLoadState: "loading", queueCategories: [] };
vi.mock("@/components/admin/store-points/admin-store-point-pending-context", () => ({
  useAdminStorePointPendingCount: () => bellState,
}));

let visibility: DocumentVisibilityState = "visible";
let release: (() => void) | null = null;
let hold = false;

const fetchMock = vi.fn(async (url: string) => {
  void url;
  if (hold) await new Promise<void>((r) => (release = r));
  return new Response(
    JSON.stringify({
      ok: true,
      tab: "overview",
      generatedAt: new Date().toISOString(),
      todayPht: "2026-10-20",
      period: { id: "today", fromDay: "2026-10-20", toDay: "2026-10-20" },
      band: [],
      metrics: [],
    }),
    { status: 200 }
  );
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  visibility = "visible";
  hold = false;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetchMock.mockClear();
});

/** 가짜 시계를 ms 만큼 진행 + 응답 처리(실제 매크로태스크) */
async function wait(ms: number) {
  await act(async () => await vi.advanceTimersByTimeAsync(ms));
  for (let i = 0; i < 6; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
}
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));
const parts = (u: string) => new URL(u, "http://x").searchParams.get("parts");

describe("대시보드 자동 갱신 — 5분 + 종 숫자 변화", () => {
  it("주기는 5분(예전 1분)", () => {
    expect(INTERVAL).toBe(300_000);
  });

  it("종 지문: 숫자·상태가 바뀔 때만 달라지고, 아직 못 읽었거나 오류면 null", () => {
    const a = adminDashboardBellFingerprint({ queueLoadState: "ok", queueCategories: [{ key: "reports", count: 2, status: "ok" }] });
    const b = adminDashboardBellFingerprint({ queueLoadState: "ok", queueCategories: [{ key: "reports", count: 3, status: "ok" }] });
    expect(a).not.toBe(b);
    expect(adminDashboardBellFingerprint({ queueLoadState: "ok", queueCategories: [{ key: "reports", count: 2, status: "ok" }] })).toBe(a);
    expect(adminDashboardBellFingerprint({ queueLoadState: "loading", queueCategories: [] })).toBeNull();
    expect(adminDashboardBellFingerprint({ queueLoadState: "error", queueCategories: [] })).toBeNull();
  });

  it("1분 동안 자동 조회 없음 · 종 숫자가 바뀌면 다시 읽음 · 60초 안 두 번째 변화는 버리지 않고 간격 뒤에 반영", async () => {
    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 1, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    expect(urls()).toHaveLength(1);
    await wait(61_000);
    expect(urls()).toHaveLength(1);

    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 2, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    expect(urls()).toHaveLength(2);
    expect(parts(urls()[1]!)).toBe("band,metrics,pending");

    // 60초 안 두 번째 변화 — 바로 읽지 않음
    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 3, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    expect(urls()).toHaveLength(2);
    // 간격이 지난 뒤 다시 판정(창 보임 신호) — 버려지지 않고 1번 반영
    await wait(61_000);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await wait(5);
    expect(urls()).toHaveLength(3);
    expect(parts(urls()[2]!)).toBe("band,metrics,pending");
  });

  it("창이 숨겨진 동안의 변화는 다시 보일 때 반영한다", async () => {
    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 1, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    visibility = "hidden";
    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 5, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(61_000);
    const before = urls().length;
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await wait(5);
    const after = urls().slice(before);
    expect(after.some((u) => parts(u) === "band,metrics,pending")).toBe(true);
  });

  it("종이 진입 조회 뒤 처음 도착하면 기준으로만 쓴다(추가 조회 없음)", async () => {
    bellState = { queueLoadState: "loading", queueCategories: [] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    bellState = { queueLoadState: "ok", queueCategories: [{ key: "reports", count: 4, status: "ok" }] };
    await act(async () => root.render(<AdminDashboardView />));
    await wait(5);
    expect(urls()).toHaveLength(1);
  });
});

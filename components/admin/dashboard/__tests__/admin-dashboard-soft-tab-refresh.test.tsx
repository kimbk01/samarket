// @vitest-environment jsdom
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import type React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboardView } from "@/components/admin/dashboard/AdminDashboardPage";

let search = "";
const replace = vi.fn((href: string) => {
  const q = href.includes("?") ? href.split("?")[1] ?? "" : "";
  search = q;
});

/** 이 시험은 조회 동작만 본다 — 링크는 단순 a 로 (응답 모양이 짧아 href 가 빈 링크가 생김) */
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href?: unknown; children?: React.ReactNode } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"} {...(rest as object)}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(search),
}));

const defaultFetch = async (url: string, _init?: RequestInit) => {
  const u = new URL(String(url), "http://x");
  const tab = u.searchParams.get("tab") ?? "overview";
  return new Response(
    JSON.stringify({
      ok: true,
      tab,
      denied: true,
      generatedAt: new Date().toISOString(),
      todayPht: "2026-10-20",
      period: { id: "today", fromDay: "2026-10-20", toDay: "2026-10-20" },
      band: [],
      metrics: [],
      shortcuts: [],
      pending: { items: [], total: 0, complete: true },
      trend: null,
      recent: { groups: [] },
      notices: { items: [] },
    }),
    { status: 200 }
  );
};
const fetchMock = vi.fn(defaultFetch);

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  search = "";
  replace.mockClear();
  fetchMock.mockClear();
  fetchMock.mockImplementation(defaultFetch);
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
});

async function flush() {
  for (let i = 0; i < 8; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
}

const partsOf = (u: string) => new URL(u, "http://x").searchParams.get("parts");

describe("대시보드 soft tab · fresh 1비행", () => {
  it("첫 진입 = 전체 1번 · 다른 탭 첫 진입 = 전체 · 받은 탭으로 돌아오면 띠·지표·처리 대기만", async () => {
    const view = () => <AdminDashboardView />;
    await act(async () => root.render(view()));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(partsOf(String(fetchMock.mock.calls[0][0]))).toBe("band,metrics,trend,pending,recent,notices");

    search = "tab=finance";
    await act(async () => root.render(view()));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(partsOf(String(fetchMock.mock.calls[1][0]))).toBe("band,metrics,trend,pending,recent,notices");

    search = "";
    await act(async () => root.render(view()));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(partsOf(String(fetchMock.mock.calls[2][0]))).toBe("band,metrics,pending");
    expect(String(fetchMock.mock.calls[2][0])).not.toContain("fresh=1");
  });

  it("수동 새로고침 도중 받은 탭으로 옮겨도 새로고침은 취소되지 않고 결과가 들어온다", async () => {
    // 두 탭을 먼저 받아 둔다
    await act(async () => root.render(<AdminDashboardView />));
    await flush();
    search = "tab=finance";
    await act(async () => root.render(<AdminDashboardView />));
    await flush();

    const signals: AbortSignal[] = [];
    let releaseFresh: (() => void) | null = null;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (String(url).includes("fresh=1")) {
        await new Promise<void>((r) => {
          releaseFresh = r;
        });
      }
      const tab = new URL(String(url), "http://x").searchParams.get("tab") ?? "overview";
      return new Response(
        JSON.stringify({
          ok: true,
          tab,
          /** 새로고침 응답 = 18:00 PHT, 탭 이동 조용한 조회 = 17:00 PHT — 새로고침 결과가 화면에 들어왔는지 값으로 본다 */
          generatedAt: String(url).includes("fresh=1") ? "2026-10-20T10:00:00.000Z" : "2026-10-20T09:00:00.000Z",
          todayPht: "2026-10-20",
          period: { id: "today", fromDay: "2026-10-20", toDay: "2026-10-20" },
          band: [],
          metrics: [],
        }),
        { status: 200 }
      );
    });
    fetchMock.mockClear();
    const btn = host.querySelector<HTMLButtonElement>('[data-admin-dashboard-refresh="1"]');
    await act(async () => btn!.click());
    expect(String(fetchMock.mock.calls[0][0])).toContain("fresh=1");
    // 새로고침 진행 중 받은 탭(overview)으로 이동 → 조용한 일부 조회
    search = "";
    await act(async () => root.render(<AdminDashboardView />));
    await flush();
    expect(partsOf(String(fetchMock.mock.calls[1][0]))).toBe("band,metrics,pending");
    expect(signals[0]?.aborted).toBe(false);
    await act(async () => {
      releaseFresh?.();
    });
    await flush();
    expect(signals[0]?.aborted).toBe(false);
    expect(host.querySelector('[data-admin-dashboard-refreshing="0"]')).not.toBeNull();
    expect(host.textContent).toContain("18:00 PHT");
  });

  it("화면을 나가면 진행 중인 조회를 취소한다", async () => {
    let seenSignal: AbortSignal | null = null;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      seenSignal = init?.signal ?? null;
      return new Promise<Response>(() => {});
    });
    await act(async () => root.render(<AdminDashboardView />));
    await flush();
    expect(seenSignal).not.toBeNull();
    act(() => root.unmount());
    expect((seenSignal as AbortSignal | null)?.aborted).toBe(true);
    root = createRoot(host);
  });

  it("새로고침 연타 = fresh 요청 1비행", async () => {
    let release: (() => void) | null = null;
    fetchMock.mockImplementation(async () => {
      await new Promise<void>((r) => {
        release = r;
      });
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
    await act(async () => root.render(<AdminDashboardView />));
    await flush();
    // release first entry load
    await act(async () => {
      release?.();
      release = null;
    });
    await flush();
    fetchMock.mockClear();
    let holdRelease: (() => void) | null = null;
    fetchMock.mockImplementation(async () => {
      await new Promise<void>((r) => {
        holdRelease = r;
      });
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
    const btn = host.querySelector<HTMLButtonElement>('[data-admin-dashboard-refresh="1"]');
    await act(async () => {
      btn!.click();
      btn!.click();
      btn!.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("fresh=1");
    await act(async () => {
      holdRelease?.();
    });
    await flush();
  });
});

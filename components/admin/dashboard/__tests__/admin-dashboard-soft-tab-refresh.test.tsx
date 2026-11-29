// @vitest-environment jsdom
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboardView } from "@/components/admin/dashboard/AdminDashboardPage";

let search = "";
const replace = vi.fn((href: string) => {
  const q = href.includes("?") ? href.split("?")[1] ?? "" : "";
  search = q;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(search),
}));

const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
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
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  search = "";
  replace.mockClear();
  fetchMock.mockClear();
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
  it("서버가 채운 탭은 첫 진입 조회 0회 · 다른 탭 첫 진입 = 전부 · 돌아오면 soft parts 만", async () => {
    const seeded = {
      tab: "overview" as const,
      period: "today" as const,
      tabData: {
        overview: {
          metrics: [{ id: "x", labelKo: "x", labelEn: "x", unit: "count" as const, period: "now" as const, value: 1, href: "/admin" }],
          shortcuts: [],
          trend: null,
          pending: { items: [], total: 0, complete: true },
          /** 본문 링크 없이 soft 경로만 검증 */
          denied: true,
        },
      },
      band: [],
      generatedAt: "2026-10-20T09:27:00.000Z",
    };
    const view = () => <AdminDashboardView initial={seeded} />;
    await act(async () => root.render(view()));
    await flush();
    // 첫 화면 이중 조회 금지 — 서버 시드가 있으면 바로 다시 읽지 않는다
    expect(fetchMock).toHaveBeenCalledTimes(0);

    search = "tab=finance";
    await act(async () => root.render(view()));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(partsOf(String(fetchMock.mock.calls[0][0]))).toBe("band,metrics,trend,pending,recent,notices");

    search = "";
    await act(async () => root.render(view()));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(partsOf(String(fetchMock.mock.calls[1][0]))).toBe("band,metrics,pending");
    expect(String(fetchMock.mock.calls[1][0])).not.toContain("fresh=1");
  });

  it("시드 기간과 주소 기간이 다르면 시드를 쓰지 않고 바로 읽는다", async () => {
    search = "period=7d";
    await act(async () =>
      root.render(
        <AdminDashboardView
          initial={{
            tab: "overview",
            period: "today",
            tabData: { overview: { metrics: [], shortcuts: [], trend: null, pending: null, denied: true } },
            band: [],
            generatedAt: "2026-10-20T09:27:00.000Z",
          }}
        />
      )
    );
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("period=7d");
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

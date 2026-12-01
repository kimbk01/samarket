// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 계약 PO-2 「진입당 최대 N개」 — 진입 = 이 앱 실행 (Owner 2026-12-01 「1회 1팝업」).
 * 결함 재현: 홈 팝업을 닫거나 버튼으로 다른 화면에 갔다가 홈으로 돌아오면 다음 팝업을 또 띄웠다.
 */

const h = vi.hoisted(() => ({
  pathname: "/",
  winners: [] as Record<string, unknown>[],
  resolveCalls: 0,
  failNext: false,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => ({ status: "guest" }),
}));
vi.mock("@/lib/startup/startup-metrics", () => ({
  isAppShellReady: () => true,
  whenAppShellReady: () => () => {},
}));
vi.mock("@/lib/stores/use-stores-home-overlay-defer-until-input", () => ({
  useStoresHomeOverlayDeferUntilInput: () => false,
}));
vi.mock("@/lib/auth/client-instance-id", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureClientInstanceId: () => "device-1",
}));
vi.mock("@/lib/platform-promotion-lifecycle/client-record-content-visit", () => ({
  recordPromotionContentVisitClient: () => {},
  notePromotionDeviceStateWrite: () => {},
}));
vi.mock("@/lib/platform-popup/fetch-platform-popup-resolve-client", () => ({
  fetchPlatformPopupResolveDeduped: vi.fn(async (opts: { excludeCampaignIds?: string[] }) => {
    h.resolveCalls += 1;
    const ex = new Set(opts.excludeCampaignIds ?? []);
    const next = h.winners.find((w) => !ex.has(String(w.campaignId))) ?? null;
    if (h.failNext) {
      h.failNext = false;
      return { status: 500, json: { ok: false, error: "boom", impression: false } };
    }
    return { status: 200, json: { ok: true, winner: next, queue: next ? [next] : [], impression: false } };
  }),
  prefetchPlatformPopupResolve: vi.fn(),
}));
vi.mock("@/lib/platform-popup/popup-image-ready", () => ({
  waitPlatformPopupImageReady: vi.fn(async () => "ready"),
}));
vi.mock("@/lib/destination/open-destination", () => ({
  openDestination: vi.fn(() => true),
  notifyDestinationOpenFailed: vi.fn(),
}));
vi.mock("@/components/platform-popup/DibayPopupAd", () => ({
  DibayPopupAd: (p: { winner?: { campaignId?: string }; onClose: () => void; onCta: () => void }) => (
    <div data-test-popup="">
      <button data-close="" onClick={p.onClose} />
      <button data-cta="" onClick={p.onCta} />
    </div>
  ),
}));

import { GlobalPopupHost } from "@/components/platform-popup/GlobalPopupHost";
import { resolveDibaySurface } from "@/lib/platform-popup/resolve-dibay-surface";
import { resetLaunchIntroGateForTest } from "@/lib/platform-popup/popup-launch-intro-gate";

function winner(id: string, surface: string) {
  return {
    campaignId: id,
    creativeId: `cr-${id}`,
    surface,
    presentationType: "artwork_full",
    frequencyMode: "once_per_session",
    creative: { id: `cr-${id}`, imageUrl: "https://img.example.com/a.webp", altText: "", aspectW: 1080, aspectH: 1430, creativeMode: "artwork" },
    title: null,
    body: null,
    benefit: null,
    cta: { type: "internal_page", href: "/market", label: "Sell Now" },
    suppressionOptions: ["SESSION"],
    timezone: "Asia/Manila",
    suppressionDurationSeconds: null,
    revision: `cr-${id}~r`,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  h.failNext = false;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  window.sessionStorage.clear();
  resetLaunchIntroGateForTest();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  h.resolveCalls = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function go(pathname: string) {
  h.pathname = pathname;
  await act(async () => {
    root.render(<GlobalPopupHost />);
  });
  for (let i = 0; i < 6; i++) await act(async () => {});
}

const popup = () => container.querySelector("[data-test-popup]");

describe("진입 팝업 — 앱 실행 1회 = 진입 1회", () => {
  const home = resolveDibaySurface("/");
  const trade = resolveDibaySurface("/market");

  it("전제: 홈과 마켓은 다른 화면", () => {
    expect(home).not.toBe(trade);
  });

  it("× 로 닫고 다른 화면에 갔다가 홈으로 돌아와도 다음 팝업을 띄우지 않는다", async () => {
    h.winners = [winner("p1", home), winner("p2", home)];
    await go("/");
    expect(popup()).not.toBeNull();
    await act(async () => {
      (container.querySelector("[data-close]") as HTMLButtonElement).click();
    });
    expect(popup()).toBeNull();
    await go("/philife");
    const callsBeforeReturn = h.resolveCalls;
    await go("/");
    expect(popup()).toBeNull();
    expect(h.resolveCalls).toBe(callsBeforeReturn);
  });

  it("버튼으로 마켓에 갔다가 홈으로 돌아와도 다음 팝업을 띄우지 않는다", async () => {
    h.winners = [winner("p1", home), winner("p2", home)];
    await go("/");
    await act(async () => {
      (container.querySelector("[data-cta]") as HTMLButtonElement).click();
    });
    await go("/market");
    await go("/");
    expect(popup()).toBeNull();
  });

  it("버튼으로 도착한 영역(마켓)의 팝업도 바로 띄우지 않는다 — 팝업 선택 뒤 다음 팝업 금지", async () => {
    h.winners = [winner("p1", home), winner("t1", trade)];
    await go("/");
    await act(async () => {
      (container.querySelector("[data-cta]") as HTMLButtonElement).click();
    });
    await go("/market");
    expect(popup()).toBeNull();
  });

  it("띄울 것이 없던 화면은 같은 실행에서 다시 조회하지 않는다 (요청 예산)", async () => {
    h.winners = [];
    await go("/");
    const calls = h.resolveCalls;
    await go("/philife");
    const afterOther = h.resolveCalls;
    expect(afterOther).toBeGreaterThan(calls);
    await go("/");
    expect(h.resolveCalls).toBe(afterOther);
  });

  it("서버 오류 응답은 진입 종료로 기록하지 않는다 — 화면을 다녀오면 다시 조회해 회복", async () => {
    h.winners = [winner("p1", home)];
    h.failNext = true;
    await go("/");
    expect(popup()).toBeNull();
    await go("/philife");
    await go("/");
    expect(popup()).not.toBeNull();
  });

  it("홈에서 끝난 진입은 다른 화면 팝업을 막지 않는다", async () => {
    h.winners = [winner("p1", home), winner("t1", trade)];
    await go("/");
    await act(async () => {
      (container.querySelector("[data-close]") as HTMLButtonElement).click();
    });
    h.winners = [winner("t1", trade)];
    await go("/market");
    expect(popup()).not.toBeNull();
  });
});

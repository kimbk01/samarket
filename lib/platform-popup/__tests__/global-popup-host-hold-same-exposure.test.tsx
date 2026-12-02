// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 광고 감사 2026-12-01 §1 (Owner 「팝업이 깜박이면서 2번 뜨는 부분」):
 * 노출된 팝업이 잠깐 막히면(알림 권한 확인·광고 아닌 시트·앱 뒤로) 지우고 다시 조회해, 서버 「덜 본 것 먼저」로
 * **다른 팝업**이 떴다(운영 12-01 회원 28건 중 7건). 수정: 같은 노출을 들고 있다가 같은 팝업으로 다시 보인다.
 * 서버 모의 응답도 운영처럼 「노출이 적은 것 먼저」로 고른다 — main 코드에서 A→B 로 실패한다.
 */

const h = vi.hoisted(() => ({
  pathname: "/",
  winners: [] as Record<string, unknown>[],
  resolveCalls: 0,
  impressions: [] as { campaignId: string; exposureId: string; meta: Record<string, unknown> | null }[],
  mounts: [] as string[],
  skipImpressionOnce: false,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => ({ status: "member", profile: { id: "member-1" } }),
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
    const seen = (id: string) => h.impressions.filter((i) => i.campaignId === id).length;
    const cands = h.winners
      .filter((w) => !ex.has(String(w.campaignId)))
      .sort((a, b) => seen(String(a.campaignId)) - seen(String(b.campaignId)));
    const next = cands[0] ?? null;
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
vi.mock("@/lib/platform-popup/record-popup-event-client", () => ({
  recordPlatformPopupEvent: vi.fn(
    async (e: { campaignId: string; eventType: string; exposureId: string; meta?: Record<string, unknown> | null }) => {
      if (e.eventType === "impression") {
        h.impressions.push({ campaignId: e.campaignId, exposureId: e.exposureId, meta: e.meta ?? null });
      }
      return { ok: true };
    }
  ),
}));
// 실제 그리기 부품처럼 마운트될 때마다 노출 신호를 보낸다(부품 안의 1회 표시는 마운트마다 초기화됨)
vi.mock("@/components/platform-popup/DibayPopupAd", async () => {
  const React = await import("react");
  return {
    DibayPopupAd: function MockPopup(p: {
      campaignId: string;
      exposureId: string;
      onImpression: () => void;
      onClose: () => void;
      onImageError: () => void;
    }) {
      const { onImpression } = p;
      React.useEffect(() => {
        h.mounts.push(p.campaignId);
        // 이미지 준비 + 2프레임 전에 가려지는 경우를 흉내 — 첫 마운트는 노출 신호 없이
        if (h.skipImpressionOnce) h.skipImpressionOnce = false;
        else onImpression();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return (
        <div data-test-popup="" data-campaign={p.campaignId}>
          <button data-close="" onClick={p.onClose} />
          <button data-image-error="" onClick={p.onImageError} />
        </div>
      );
    },
  };
});

import { GlobalPopupHost } from "@/components/platform-popup/GlobalPopupHost";
import { resolveDibaySurface } from "@/lib/platform-popup/resolve-dibay-surface";
import { resetLaunchIntroGateForTest } from "@/lib/platform-popup/popup-launch-intro-gate";
import { patchPlatformPopupCriticalRuntimeFlags } from "@/lib/platform-popup/popup-critical-runtime-flags";
import { registerOpenOverlay } from "@/lib/ui/open-overlay-registry";

function winner(id: string, surface: string) {
  return {
    campaignId: id,
    creativeId: `cr-${id}`,
    surface,
    presentationType: "artwork_full",
    frequencyMode: "once_per_day",
    creative: { id: `cr-${id}`, imageUrl: "https://img.example.com/a.webp", altText: "", aspectW: 1080, aspectH: 1430, creativeMode: "artwork" },
    title: null,
    body: null,
    benefit: null,
    cta: { type: "internal_page", href: "/market", label: "Sell Now" },
    suppressionOptions: ["TODAY"],
    timezone: "Asia/Manila",
    suppressionDurationSeconds: null,
    revision: `cr-${id}~r`,
  };
}

let container: HTMLDivElement;
let root: Root;
let now = 1_700_000_000_000;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  window.sessionStorage.clear();
  resetLaunchIntroGateForTest();
  patchPlatformPopupCriticalRuntimeFlags({ permissionGate: false });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  now = 1_700_000_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  h.resolveCalls = 0;
  h.impressions = [];
  h.mounts = [];
  h.skipImpressionOnce = false;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => {});
}
async function go(pathname: string) {
  h.pathname = pathname;
  await act(async () => {
    root.render(<GlobalPopupHost />);
  });
  await settle();
}
const shown = () => container.querySelector("[data-test-popup]")?.getAttribute("data-campaign") ?? null;

async function blockAndRelease(kind: "permission" | "sheet" | "background", between?: () => void) {
  let release: () => void = () => {};
  await act(async () => {
    if (kind === "permission") patchPlatformPopupCriticalRuntimeFlags({ permissionGate: true });
    if (kind === "sheet") release = registerOpenOverlay({ ad: false });
    if (kind === "background") {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await settle();
  const hiddenWhileBlocked = shown() == null;
  between?.();
  await act(async () => {
    if (kind === "permission") patchPlatformPopupCriticalRuntimeFlags({ permissionGate: false });
    if (kind === "sheet") release();
    if (kind === "background") {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await settle();
  return hiddenWhileBlocked;
}

describe("1회 1팝업 — 노출된 팝업이 잠깐 막혀도 다른 팝업으로 바뀌지 않는다", () => {
  const home = resolveDibaySurface("/");

  for (const kind of ["permission", "sheet", "background"] as const) {
    it(`${kind}: 막힘이 풀리면 같은 팝업·같은 노출 · 다시 조회 없음 · 노출 기록 1건`, async () => {
      h.winners = [winner("A", home), winner("B", home)];
      await go("/");
      expect(shown()).toBe("A");
      const firstExposure = h.impressions[0]?.exposureId;

      const hidden = await blockAndRelease(kind);
      expect(hidden).toBe(true); // 막힌 동안은 가린다(계약 §6 — 위 단계가 먼저)
      expect(shown()).toBe("A");
      expect(h.resolveCalls).toBe(1);
      expect(h.impressions).toHaveLength(1);
      expect(h.impressions[0]?.exposureId).toBe(firstExposure);
      expect(h.mounts).toEqual(["A", "A"]);
    });
  }

  it("오래(1시간) 앱 뒤에 있다 돌아와도 같은 팝업 — 다른 팝업 조회 없음", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await blockAndRelease("background", () => {
      now += 60 * 60 * 1000;
    });
    expect(shown()).toBe("A");
    expect(h.resolveCalls).toBe(1);
    expect(h.impressions).toHaveLength(1);
  });

  it("노출 기록 전에 가려져도 같은 팝업으로 다시 보이고 노출은 그때 1건", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    h.skipImpressionOnce = true;
    await go("/");
    expect(shown()).toBe("A");
    expect(h.impressions).toHaveLength(0);
    await blockAndRelease("permission");
    expect(shown()).toBe("A");
    expect(h.resolveCalls).toBe(1);
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("팝업이 떠 있는 채 마켓으로 옮겨진 뒤 가려졌다 풀려도 홈 팝업을 마켓 위에 다시 띄우지 않는다", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await go("/market");
    expect(shown()).toBe("A"); // 떠 있는 팝업은 경로가 바뀌어도 남는다(원래 동작)
    await blockAndRelease("sheet");
    expect(shown()).not.toBe("A");
    await go("/");
    expect(shown()).toBeNull();
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("팝업이 떠 있는 채 대화방(광고 제외)으로 옮겨졌다 홈으로 돌아와도 다른 팝업이 뜨지 않는다", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await go("/community-messenger/rooms/room-1");
    expect(shown()).toBeNull();
    await go("/");
    expect(shown()).toBeNull();
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("가려진 동안 다른 영역으로 갔다 돌아와도 홈 팝업을 다시 띄우지 않는다(이 진입은 끝)", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await act(async () => {
      patchPlatformPopupCriticalRuntimeFlags({ permissionGate: true });
    });
    await settle();
    await go("/philife");
    await act(async () => {
      patchPlatformPopupCriticalRuntimeFlags({ permissionGate: false });
    });
    await settle();
    const calls = h.resolveCalls;
    await go("/");
    expect(shown()).toBeNull();
    expect(h.resolveCalls).toBe(calls);
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("다시 보인 팝업을 × 로 닫으면 진입 끝 — 다음 팝업 없음", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await blockAndRelease("sheet");
    expect(shown()).toBe("A");
    await act(async () => {
      (container.querySelector("[data-close]") as HTMLButtonElement).click();
    });
    await settle();
    expect(shown()).toBeNull();
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("자동 닫힘은 보인 시간만 센다 — 가려졌다 다시 보여도 처음부터 다시 세지 않는다", async () => {
    const timers: { fn: () => void; ms: number; id: number }[] = [];
    let nextId = 1;
    vi.spyOn(window, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      const id = nextId++;
      timers.push({ fn, ms: ms ?? 0, id });
      return id;
    }) as never);
    vi.spyOn(window, "clearTimeout").mockImplementation(((id: number) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    }) as never);
    h.winners = [{ ...winner("A", home), autoDismissSeconds: 10 }];
    await go("/");
    expect(shown()).toBe("A");
    expect(timers.at(-1)?.ms).toBe(10_000);
    now += 6_000;
    await blockAndRelease("sheet");
    expect(shown()).toBe("A");
    expect(timers.at(-1)?.ms).toBe(4_000);
  });

  it("팝업이 떠 있는 채 다른 영역으로 옮겨진 뒤 × 로 닫아도, 원래 영역에 돌아가면 다른 팝업이 뜨지 않는다", async () => {
    const telring = resolveDibaySurface("/community-messenger");
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await go("/community-messenger");
    expect(shown()).toBe("A");
    await act(async () => {
      (container.querySelector("[data-close]") as HTMLButtonElement).click();
    });
    await settle();
    expect(shown()).toBeNull();
    await go("/");
    expect(shown()).toBeNull();
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
    // telRING 영역 첫 진입 팝업은 막지 않는다(다음 진입 때)
    h.winners = [winner("T", telring)];
    await go("/community-messenger");
    expect(shown()).toBe("T");
  });

  it("팝업이 다른 영역으로 옮겨진 뒤 그림이 깨져도 원래 영역 진입을 끝낸다(× 와 같은 규칙)", async () => {
    h.winners = [winner("A", home), winner("B", home)];
    await go("/");
    await go("/community-messenger");
    expect(shown()).toBe("A");
    await act(async () => {
      (container.querySelector("[data-image-error]") as HTMLButtonElement).click();
    });
    await settle();
    await go("/");
    expect(shown()).toBeNull();
    expect(h.impressions.map((i) => i.campaignId)).toEqual(["A"]);
  });

  it("노출 기록에 앱 실행 키를 싣는다(같은 실행 재노출 vs 재실행 판정용)", async () => {
    h.winners = [winner("A", home)];
    await go("/");
    const meta = h.impressions[0]?.meta as { appSessionId?: unknown } | null;
    expect(typeof meta?.appSessionId).toBe("string");
    expect(String(meta?.appSessionId ?? "").length).toBeGreaterThan(0);
  });
});

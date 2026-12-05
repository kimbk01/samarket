// @vitest-environment jsdom
/**
 * 재감사 낮음 13 (b) — 배달 홈 목록 실패 화면: 이 화면은 보일 때 450ms 뒤 스스로 조용히 다시 읽는다(`useRefetchOnPageShowRestore`).
 * 실패 화면(`MyStateView` → `LoadFailureState`)이 앱 복귀 신호로 강제 다시 읽기를 또 보내지 않게 연결 복귀만 듣는다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks = vi.hoisted(() => [] as AppResumeTask[]);
const feedFetch = vi.hoisted(() => vi.fn());
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/lib/stores/store-delivery-api-client", () => ({
  fetchStoresHomeFeedDeduped: (...a: unknown[]) => feedFetch(...a),
  forgetStoresHomeFeedFetchSingleFlight: () => {},
}));
vi.mock("@/components/addresses/MandatoryAddressGate", () => ({ SAMARKET_ADDRESSES_UPDATED_EVENT: "test:addresses-updated" }));
vi.mock("@/hooks/use-client-membership-state", () => ({ useClientMembershipState: () => ({ status: "member", userId: "u1" }) }));
vi.mock("@/lib/delivery/launch/use-delivery-launch-state", () => ({
  useDeliveryLaunchState: () => null,
  isDeliveryRecruiting: () => false,
}));
vi.mock("@/lib/layout/use-html-shell-flags-sync", () => ({ useHtmlShellFlagsSync: () => {} }));
vi.mock("@/lib/stores/use-browse-featured-items-hydration", () => ({ useBrowseFeaturedItemsHydration: () => ({ hydratedByStoreId: {}, getPhase: () => "idle", registerListItem: () => () => {} }) }));
vi.mock("@/lib/stores/stores-home-banners-client", () => ({ prewarmStoresHomeBanners: () => {} }));
vi.mock("@/lib/addresses/fetch-address-defaults-client", () => ({
  fetchAddressDefaultsSnapshot: async () => null,
  peekAddressDefaultsSnapshotAnyAge: () => null,
  peekFreshAddressDefaultsSnapshot: () => null,
}));
vi.mock("@/lib/stores/delivery-viewer-gate-first-paint", () => ({ predictDeliveryViewerGateFromClientState: () => null }));
const Null = vi.hoisted(() => () => null);
vi.mock("@/components/stores/home/hub/StoresHomeCompositionSlotSection", () => ({ StoresHomeCompositionSlotSection: Null }));
vi.mock("@/components/stores/home/hub/StoresHomeQuickCategories", () => ({ StoresHomeQuickCategories: Null }));
vi.mock("@/components/stores/home/hub/DeliveryHomeMenuBoard", () => ({ DeliveryHomeMenuBoard: Null }));
vi.mock("@/components/stores/home/hub/StoresHomePullRefreshRegister", () => ({ StoresHomePullRefreshRegister: Null }));
vi.mock("@/components/stores/home/hub/StoresHomeHeroBanner", () => ({ StoresHomeHeroBanner: Null }));
vi.mock("@/components/stores/home/hub/StoresHomeBeforeRestBanner", () => ({ StoresHomeBeforeRestBanner: Null }));
vi.mock("@/components/stores/home/hub/StoresHomeDeferredViewport", () => ({
  StoresHomeDeferredViewport: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@/components/stores/home/hub/StoresHomePerfBoot", () => ({ StoresHomePerfBoot: Null }));
vi.mock("@/components/delivery/viewer-gate/DeliveryViewerGatePanel", () => ({ DeliveryViewerGatePanel: Null }));
vi.mock("@/components/delivery/launch/DeliveryRecruitingSurface", () => ({ DeliveryRecruitingHero: Null, DeliveryRecruitingOverlays: Null }));
vi.mock("@/components/stores/home/hub/StoresHomeRecruitingDim", () => ({
  StoresHomeRecruitingDim: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@/components/layout/hub-skeleton-parts", () => ({ StoresHomeFeedCardsPlaceholder: Null }));

import { StoresHomeHub } from "@/components/stores/home/hub/StoresHomeHub";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => Promise.resolve());
};

beforeEach(() => {
  tasks.length = 0;
  feedFetch.mockReset().mockResolvedValue({ status: 500, json: null });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("배달 홈 목록 실패 화면 — 앱 복귀 다시 읽기 1갈래", () => {
  it("실패 화면은 연결 복귀만 등록 · 앱 복귀 1번 = 목록 요청 1번(화면 자체 조용한 다시 읽기)", async () => {
    act(() => root.render(<StoresHomeHub querySuffix="" buyerState={{} as never} recentOrder={null} />));
    await flush();
    expect(host.querySelector('[data-testid="my-state-error"]')).not.toBeNull();
    // 고치기 전: 실패 화면이 앱 복귀 신호도 등록 → 화면 자체 450ms 뒤 조용한 다시 읽기와 같은 복귀에 강제 다시 읽기까지 2번
    expect(tasks.filter((t) => t.triggers?.includes("resume"))).toHaveLength(0);
    expect(tasks.filter((t) => t.triggers?.includes("reconnect"))).toHaveLength(1);
    const before = feedFetch.mock.calls.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      for (const task of tasks.filter((t) => t.triggers?.includes("resume"))) {
        await task.run({ epoch: 1, hiddenMs: 5_000, signal: new AbortController().signal, source: "v", session: "fresh", trigger: "resume" } as never);
      }
      vi.advanceTimersByTime(1_000);
    });
    vi.useRealTimers();
    await flush();
    expect(feedFetch.mock.calls.length - before).toBe(1);
  });
});

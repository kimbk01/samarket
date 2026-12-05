// @vitest-environment jsdom
/**
 * 통합 검색 실패 칸 (재감사 낮음 5 · 설계 network-error-ui-ssot §7-23):
 * - 결과가 하나도 없고 실패한 칸이 있으면 결과 전체 실패 화면 1개(칸별 상자를 겹쳐 그리지 않음).
 * - 다른 칸에 결과가 있을 때 실패한 칸은 하단 띠가 연결 문제를 보일 때만 접는다.
 *   연결이 정상인데 실패(서버 500 등)면 띠가 안 뜨므로 그 칸 자리에 작은 실패 화면 — 다시 시도 = 그 칸만.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const adapterFns = vi.hoisted(() => ({
  community: vi.fn(),
  trade: vi.fn(),
  delivery: vi.fn(),
  chat: vi.fn(),
}));
const i18n = vi.hoisted(() => ({ language: "ko", t: (k: string) => k, safeT: (k: string) => k }));
const tasks = vi.hoisted(() => [] as AppResumeTask[]);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams("q=pizza"),
  usePathname: () => "/search",
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({ useI18n: () => i18n }));
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/lib/search/global/adapters/community-search-adapter", () => ({ searchCommunityForGlobal: adapterFns.community }));
vi.mock("@/lib/search/global/adapters/trade-search-adapter", () => ({ searchTradeForGlobal: adapterFns.trade }));
vi.mock("@/lib/search/global/adapters/delivery-search-adapter", () => ({ searchDeliveryForGlobal: adapterFns.delivery }));
vi.mock("@/lib/search/global/adapters/chat-search-adapter", () => ({ searchChatForGlobal: adapterFns.chat }));
vi.mock("@/lib/search/global/recent-searches", () => ({
  addGlobalRecentSearch: () => [],
  getGlobalRecentSearches: () => [],
  removeGlobalRecentSearch: () => [],
}));
const stableLocation = vi.hoisted(() => ({ scope: { mode: "all" } }));
vi.mock("@/lib/trade/location/use-trade-marketplace-location-hydrate", () => ({
  // 실제 훅처럼 같은 값 — 그릴 때마다 새 객체면 검색이 매번 다시 예약된다(시험 전용 착시)
  useTradeMarketplaceLocationHydrate: () => stableLocation,
}));
vi.mock("@/lib/trade/marketplace/client-location-fetch", () => ({
  marketplaceLocationFetchGate: () => ({ canFetch: true, locationAll: true, lguCityId: null, radiusKm: null }),
}));
vi.mock("@/lib/trade/location/trade-list-return-href", () => ({ rememberTradeListReturnHref: () => {} }));
vi.mock("@/lib/dibay/store-detail-seed-patch-trace", () => ({ markStoreDetailListSeedNavigation: () => {} }));
vi.mock("@/lib/navigation/navigate-to-delivery-store-product", () => ({
  navigateToDeliveryStoreCard: () => {},
  navigateToDeliveryStoreProduct: () => {},
}));
vi.mock("@/lib/stores/presentation/resolve-store-list-card-badges", () => ({ formatStoreCardOutOfRangeLabel: () => null }));
vi.mock("@/lib/community-messenger/community-messenger-room-forward-navigation", () => ({
  runCommunityMessengerRoomForwardNavigation: () => {},
}));
vi.mock("@/lib/community-messenger/cm-home-list-copy", () => ({ getRoomTypeBadgeLabel: () => "" }));
vi.mock("@/lib/auth/viewer-user-id", () => ({ getViewerUserId: () => null }));
vi.mock("@/components/community/CommunityPostCard", () => ({ CommunityPostCard: () => null }));
vi.mock("@/components/post/PostCard", () => ({ PostCard: () => null }));
vi.mock("@/components/common/SamarketThumbnail", () => ({ SamarketThumbnail: () => null }));
vi.mock("@/lib/layout/main-bottom-nav-hub-clearance", () => ({
  MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS: "",
  resolveBodyBottomNavClearanceClass: () => "",
}));

import { MainTier1ExtrasProvider } from "@/contexts/MainTier1ExtrasContext";
import { __resetNetworkHealthForTest, noteDibayRequestHealthy } from "@/lib/net/network-health.client";

const { GlobalSearchView } = await import("@/components/search/global/GlobalSearchView");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setDeviceOnline = (online: boolean) =>
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
const store = { id: "s1", slug: "s1", store_name: "Pizza House", description: null, profile_image_url: null };

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => Promise.resolve());
};
/** 검색어 디바운스(조정자 schedule)가 지나 네 칸 검색이 끝날 때까지 */
const render = async () => {
  act(() =>
    root.render(
      <MainTier1ExtrasProvider>
        <GlobalSearchView />
      </MainTier1ExtrasProvider>
    )
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 400));
  });
};

beforeEach(() => {
  setDeviceOnline(true);
  __resetNetworkHealthForTest();
  tasks.length = 0;
  adapterFns.community.mockReset().mockResolvedValue({ ok: false });
  adapterFns.trade.mockReset().mockResolvedValue({ ok: true, posts: [] });
  adapterFns.delivery.mockReset().mockResolvedValue({ ok: true, stores: [store], menus: [] });
  adapterFns.chat.mockReset().mockResolvedValue({ ok: true, hits: [] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDeviceOnline(true);
});

describe("통합 검색 — 실패한 칸", () => {
  it("다른 칸에 결과 · 연결 정상(서버 실패) → 실패한 칸 자리에 작은 실패 화면 · 다시 시도 = 그 칸만", async () => {
    // 고치기 전: 띠도 안 뜨는데 정보 공유 칸이 안내 없이 통째로 사라짐
    await render();
    await flush();
    expect(host.querySelector('[data-global-search-section="delivery-store"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="global-search-load-failure"]')).toBeNull();
    const box = host.querySelector('[data-global-search-section="community"] [data-testid="global-search-community-load-failure"]');
    expect(box).not.toBeNull();
    expect(adapterFns.community).toHaveBeenCalledTimes(1);
    adapterFns.community.mockResolvedValueOnce({ ok: true, posts: [] });
    await act(async () => {
      (box!.querySelector("button") as HTMLButtonElement).click();
    });
    await flush();
    expect(adapterFns.community).toHaveBeenCalledTimes(2);
    expect(adapterFns.delivery).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="global-search-community-load-failure"]')).toBeNull();
  });

  it("칸 실패 화면이 떠 있을 때 앱 복귀(숨김 → 보임) 1번 = 그 칸 요청 1번 · 다른 칸 요청 0번", async () => {
    await render();
    expect(host.querySelector('[data-testid="global-search-community-load-failure"]')).not.toBeNull();
    // 보이는 칸 실패 화면 = 앱 복귀만 · 화면 쪽 연결 복귀 등록은 접힌 칸이 있을 때만 (같은 칸 두 번 읽기 없음)
    expect(tasks.filter((x) => x.triggers?.includes("resume"))).toHaveLength(1);
    expect(tasks.filter((x) => x.triggers?.includes("reconnect"))).toHaveLength(0);
    await act(async () => {
      for (const task of tasks.filter((x) => x.triggers?.includes("resume"))) {
        await task.run({
          epoch: 1,
          hiddenMs: 5_000,
          signal: new AbortController().signal,
          source: "visibility",
          session: "fresh",
          trigger: "resume",
        } as never);
      }
    });
    await flush();
    expect(adapterFns.community).toHaveBeenCalledTimes(2);
    expect(adapterFns.delivery).toHaveBeenCalledTimes(1);
    expect(adapterFns.trade).toHaveBeenCalledTimes(1);
    expect(adapterFns.chat).toHaveBeenCalledTimes(1);
  });

  it("끊긴 동안 접힌 칸 — 연결이 돌아온 순간 실패 화면이 끼지 않고, 연결 복귀 1번에 그 칸만 다시 읽는다(재감사)", async () => {
    setDeviceOnline(false);
    await render();
    await flush();
    expect(host.querySelector('[data-global-search-section="community"]')).toBeNull();
    setDeviceOnline(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
      noteDibayRequestHealthy(); // DIBAY 확인 요청 성공 = 판정 정상
    });
    // 연결은 돌아왔지만 다시 읽기 전 — 실패 화면을 잠깐 그리지 않는다
    expect(host.querySelector('[data-testid="global-search-community-load-failure"]')).toBeNull();
    const reconnect = tasks.filter((x) => x.triggers?.includes("reconnect"));
    expect(reconnect).toHaveLength(1);
    await act(async () => {
      await reconnect[0]!.run({
        epoch: 2,
        hiddenMs: null,
        signal: new AbortController().signal,
        source: "health_ok",
        session: "fresh",
        trigger: "reconnect",
      } as never);
    });
    await flush();
    expect(adapterFns.community).toHaveBeenCalledTimes(2);
    expect(adapterFns.delivery).toHaveBeenCalledTimes(1);
  });
  it("연결이 돌아왔는데 5초 안에 다시 읽기가 시작되지 않으면(신호 권한 소진 등) 접힘을 풀어 칸 실패 화면을 보인다(재감사 낮음 1)", async () => {
    setDeviceOnline(false);
    await render();
    await flush();
    expect(host.querySelector('[data-global-search-section="community"]')).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      setDeviceOnline(true);
      act(() => {
      window.dispatchEvent(new Event("online"));
      noteDibayRequestHealthy(); // DIBAY 확인 요청 성공 = 판정 정상
    });
      expect(host.querySelector('[data-testid="global-search-community-load-failure"]')).toBeNull();
      act(() => vi.advanceTimersByTime(5_000));
      expect(host.querySelector('[data-testid="global-search-community-load-failure"]')).not.toBeNull();
      // 이제 보이는 칸 실패 화면 — 화면 쪽 연결 복귀 등록은 내려간다(같은 칸 두 번 읽기 없음 · 재감사 낮음 2)
      expect(tasks.filter((x) => x.triggers?.includes("reconnect"))).toHaveLength(0);
      expect(tasks.filter((x) => x.triggers?.includes("resume"))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("다른 칸에 결과 · 기기 끊김(띠가 문제를 보임) → 실패한 칸은 접힘", async () => {
    setDeviceOnline(false);
    await render();
    await flush();
    expect(host.querySelector('[data-global-search-section="delivery-store"]')).not.toBeNull();
    expect(host.querySelector('[data-global-search-section="community"]')).toBeNull();
    expect(host.querySelector('[data-testid="global-search-load-failure"]')).toBeNull();
  });

  it("결과가 하나도 없고 실패 칸이 있으면 결과 전체 실패 화면 1개만 (칸별 상자 겹침 없음)", async () => {
    adapterFns.delivery.mockResolvedValue({ ok: true, stores: [], menus: [] });
    adapterFns.chat.mockResolvedValue({ ok: false });
    await render();
    await flush();
    expect(host.querySelectorAll('[data-testid="global-search-load-failure"]')).toHaveLength(1);
    expect(host.querySelector("[data-global-search-section-failed]")).toBeNull();
  });
});

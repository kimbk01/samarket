// @vitest-environment jsdom
/**
 * 하드락 CUT ENTRY-SCOPE — 진입 주소로 동네가 붙어 들어온 화면은 동네 확인이 1회 다시 확인한다.
 * - 같으면 주소를 바꾸지 않고(두 번째 이동 없음) PR C 미리 보기 동네를 저장
 * - 다르면(다른 기기에서 주소 변경 등) 확정 동네로 바로잡는다
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({
  search: "",
  cache: new Map<string, URLSearchParams>(),
  router: null as unknown as { replace: unknown; push: () => void; prefetch: () => void },
  replace: vi.fn((href: string) => {
    nav.search = href.includes("?") ? href.split("?")[1] : "";
  }),
}));
nav.router = { replace: nav.replace, push: () => {}, prefetch: () => {} };

vi.mock("next/navigation", () => ({
  usePathname: () => "/market",
  useSearchParams: () => {
    let sp = nav.cache.get(nav.search);
    if (!sp) {
      sp = new URLSearchParams(nav.search);
      nav.cache.set(nav.search, sp);
    }
    return sp;
  },
  useRouter: () => nav.router,
}));

vi.mock("@/lib/auth/get-current-user", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/get-current-user")>()),
  getSyncViewerUserIdForClient: () => "u1",
}));

vi.spyOn(console, "info").mockImplementation(() => {});
vi.spyOn(console, "log").mockImplementation(() => {});

import { resetAppBootStore } from "@/lib/app-boot/app-boot-store";
import { resetGuestAuthStateForTests } from "@/lib/auth/guest-auth-state";
import {
  invalidateAddressDefaultsSnapshotCache,
  seedAddressDefaultsSnapshotCache,
} from "@/lib/addresses/fetch-address-defaults-client";
import {
  buildTradeMarketplaceEntryHref,
  noteTradeMarketplaceEntryNavigation,
  resetTradeMarketplaceEntryScopeForTests,
} from "@/lib/trade/location/trade-marketplace-entry-scope";
import { useTradeMarketplaceLocationHydrate } from "@/lib/trade/location/use-trade-marketplace-location-hydrate";
import { peekLastConfirmedTradeCity } from "@/lib/trade/location/trade-last-confirmed-city";
import { PASAY_MASTER } from "./fixtures/trade-entry-scope-masters";

const MANILA_MASTER = {
  ...PASAY_MASTER,
  id: "addr-manila",
  cityMunicipality: "Manila",
  appRegionId: "manila",
  appCityId: "m1",
};

let serverMaster: unknown = PASAY_MASTER;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Probe() {
  useTradeMarketplaceLocationHydrate();
  return null;
}

async function mountAt(search: string) {
  nav.search = search;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(Probe));
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

beforeEach(() => {
  resetAppBootStore();
  resetGuestAuthStateForTests();
  invalidateAddressDefaultsSnapshotCache();
  resetTradeMarketplaceEntryScopeForTests();
  sessionStorage.clear();
  localStorage.clear();
  nav.replace.mockClear();
  serverMaster = PASAY_MASTER;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/me/address-defaults")) {
        return new Response(JSON.stringify({ ok: true, defaults: { master: serverMaster } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    })
  );
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

describe("진입 주소 1회 확인", () => {
  it("같은 동네 → 두 번째 이동 없음 · 미리 보기 동네 저장 (고치기 전: 동네 없는 주소 → 같은 동네로 다시 이동)", async () => {
    seedAddressDefaultsSnapshotCache({ ok: true, status: 200, defaults: { master: PASAY_MASTER } as never, neighborhoodFromLife: null });
    const href = buildTradeMarketplaceEntryHref();
    noteTradeMarketplaceEntryNavigation(href);
    // 주소록 TTL 이 지나 확인이 서버에서 다시 받는 경우와 같게
    invalidateAddressDefaultsSnapshotCacheKeepEntry();
    await mountAt(href.split("?")[1] ?? "");
    expect(nav.replace).not.toHaveBeenCalled();
    expect(peekLastConfirmedTradeCity("u1")?.scope.lguId).toBe("pasay");
  });

  it("다른 기기에서 주소가 바뀌었으면 확정 동네로 바로잡는다", async () => {
    seedAddressDefaultsSnapshotCache({ ok: true, status: 200, defaults: { master: PASAY_MASTER } as never, neighborhoodFromLife: null });
    const href = buildTradeMarketplaceEntryHref();
    noteTradeMarketplaceEntryNavigation(href);
    invalidateAddressDefaultsSnapshotCacheKeepEntry();
    serverMaster = MANILA_MASTER;
    await mountAt(href.split("?")[1] ?? "");
    expect(nav.replace).toHaveBeenCalledTimes(1);
    const next = new URLSearchParams(String(nav.replace.mock.calls[0]![0]).split("?")[1] ?? "");
    expect(next.get("location")).toBe("city");
    expect(next.get("lgu")).not.toBe("pasay");
  });

  it("진입 주소로 내보낸 적 없는 동네 주소(사용자가 고른 동네 등)는 확인하지 않는다", async () => {
    await mountAt("location=city&lgu=pasay");
    expect(peekLastConfirmedTradeCity("u1")).toBeNull();
  });
});

/** TTL 캐시만 비운다(진입 값 기록·이번 실행 주소록은 남김) — 20초 뒤 확인이 서버에서 다시 받는 상황 */
function invalidateAddressDefaultsSnapshotCacheKeepEntry() {
  const g = globalThis as unknown as { __SAMARKET_ADDRESS_DEFAULTS_CANONICAL__?: { cached: unknown } };
  if (g.__SAMARKET_ADDRESS_DEFAULTS_CANONICAL__) g.__SAMARKET_ADDRESS_DEFAULTS_CANONICAL__.cached = null;
}

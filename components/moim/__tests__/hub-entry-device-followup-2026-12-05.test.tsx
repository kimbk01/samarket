// @vitest-environment jsdom
/**
 * 하단 탭·라운지 메뉴 진입 — 실기 후속(2026-12-05 04:52~04:56 PHT Samsung · 운영 0139f46) 결함 4곳.
 * 1. DIPICK 모집 배너: 뼈대(고객센터 FAB 붙기 전)와 실제 화면(FAB 붙음)의 사진 높이가 달랐다 → FAB 자리를 미리 뺀다.
 * 2. DIPICK 머리글: 주소 스냅샷 유효 시간이 지나면 「주소 확인 중」 → 주소 → 이번 실행 마지막 값으로 첫 그림.
 * 3. 모임: 자리(카드 3칸·제목 막대)가 실제(빈 안내·「{도시} 모임」)와 달랐다 → 계정별 구역 모양 기억.
 * 4. 라운지 2차 메뉴: 선택 칸 바탕이 140ms 동안 두 칸 함께 반쯤 → 바탕·글자는 바로 바뀐다.
 * (+ 라운지 메뉴 누름 때 셸 머리글이 본문과 같은 보관 판정을 쓰는지 — `isHubScreenRetained`)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let membership: { status: "checking" | "guest" | "member"; profile?: { id: string } } = { status: "checking" };
let localList: Record<string, unknown> = {};

vi.mock("next/navigation", () => ({
  usePathname: () => "/moim",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => membership,
}));
vi.mock("@/lib/auth/get-current-user", () => ({ getCurrentUser: () => null }));
vi.mock("@/components/addresses/MandatoryAddressGate", () => ({
  SAMARKET_ADDRESSES_UPDATED_EVENT: "samarket:addresses-updated",
}));
vi.mock("@/lib/auth/require-auth-action", () => ({ requireAuthAction: () => {} }));
vi.mock("@/components/my/MySubpageHeader", () => ({ MySubpageHeader: () => <div data-test-header="" /> }));
vi.mock("@/components/layout/CommunityTradeTitleSwitch", () => ({ CommunityTradeSwitchRow: () => null }));
vi.mock("@/components/ui/DibaySecondaryTabRow", () => ({ DibaySecondaryTabRow: () => null }));
vi.mock("@/lib/moim/use-moim-notification-read", () => ({ useMoimNotificationRead: () => {} }));
vi.mock("@/lib/ui/use-fit-section-tab-padding", () => ({ useFitSectionTabPadding: () => {} }));
vi.mock("@/components/moim/use-moim-local-list", () => ({
  useMoimLocalList: () => ({
    status: "loading",
    items: [],
    hasAddress: true,
    areaStatus: "ok",
    allRegions: false,
    cityLabel: null,
    nextBefore: null,
    loadedCategory: null,
    loadingMore: false,
    reload: () => {},
    loadMore: () => {},
    ...localList,
  }),
}));
vi.mock("@/lib/moim/moim-client-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moim/moim-client-api")>("@/lib/moim/moim-client-api");
  return {
    ...actual,
    moimApi: {
      ...actual.moimApi,
      listMine: () => new Promise(() => {}),
      categories: () => Promise.resolve({ ok: true, categories: [{ id: "c1", slug: "sports", label: "Sports" }] }),
      receivedInvites: () => Promise.resolve({ ok: true, invites: [] }),
    },
  };
});

import { MoimHubFirstFold } from "@/components/community/LoungeHubFirstFold";
import { MoimTabHome } from "@/components/moim/MoimTabHome";
import { DeliveryRecruitingHeroLayout } from "@/components/delivery/launch/DeliveryRecruitingHeroLayout";
import { DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE } from "@/lib/delivery/launch/delivery-launch-contract";
import {
  mergeMoimHomeShape,
  moimHomeListShapeFromResult,
  moimHomeShapeMemory,
  MOIM_HOME_SHAPE_STORAGE_KEY,
  parseMoimHomeShape,
} from "@/lib/moim/moim-home-shape-memory";
import { pruneAccountShapeMemoriesToGuest } from "@/lib/home/account-shape-memory-keys";
import { DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS } from "@/lib/auth/dibay-session-policy";
import {
  allocateHubRetentionInstanceId,
  forgetHubRetentionInstance,
  isHubScreenRetained,
  recordHubRetentionSnapshot,
} from "@/lib/layout/hub-retention-state";
import {
  invalidateAddressDefaultsSnapshotCache,
  seedAddressDefaultsSnapshotCache,
} from "@/lib/addresses/fetch-address-defaults-client";
import { useDeliveryHomeHeaderAddress } from "@/hooks/use-delivery-home-header-address";

const LOGIN_COOKIE = "sb-test-auth-token";
function setLoginCookie(on: boolean) {
  document.cookie = on ? `${LOGIN_COOKIE}=x; path=/` : `${LOGIN_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}
/** 회원 계정 키(예전 저장 세션 경로 — `readLifecycleAccountKey`) */
function setAccount(id: string) {
  window.localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id } }));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  membership = { status: "checking" };
  localList = {};
  window.localStorage.clear();
  window.sessionStorage.clear();
  setLoginCookie(false);
  invalidateAddressDefaultsSnapshotCache();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

describe("3. 모임 — 자리가 마지막으로 본 구역 모양(제목·빈 안내·카드 수)", () => {
  it("모양 값: 도시 제목·빈 목록·카드 수 상한 3 · 틀린 값은 버린다", () => {
    const empty = moimHomeListShapeFromResult({ hasAddress: true, areaStatus: "ok", itemCount: 0, emptyKey: "moim_home_local_empty" });
    expect(empty).toEqual({ body: "empty", cards: 0 });
    expect(moimHomeListShapeFromResult({ hasAddress: true, areaStatus: "ok", itemCount: 9, emptyKey: "moim_home_local_empty" })).toEqual({
      body: "cards",
      cards: 3,
    });
    expect(moimHomeListShapeFromResult({ hasAddress: false, areaStatus: "city_unresolved", itemCount: 0, emptyKey: "moim_home_local_empty" }).body).toBe(
      "city_unresolved"
    );
    const merged = mergeMoimHomeShape(null, { title: "city", city: "Pasig City", category: null, list: empty });
    expect(merged).toEqual({ title: "city", city: "Pasig City", lists: { "": { body: "empty", cards: 0 } } });
    expect(parseMoimHomeShape(merged)).toEqual(merged);
    expect(parseMoimHomeShape({ title: "city", city: "", lists: {} })).toBeNull();
    expect(parseMoimHomeShape({ title: "local", city: null, lists: { "": { body: "cards", cards: 7 } } })?.lists).toEqual({});
  });

  it("기억이 있으면 첫 화면 자리 = 받는 중 화면 = 「Groups in Pasig City」 + 빈 안내(카드 자리 없음)", async () => {
    setLoginCookie(true);
    moimHomeShapeMemory.write(
      mergeMoimHomeShape(null, { title: "city", city: "Pasig City", category: null, list: { body: "empty", cards: 0 } })
    );
    await render(<MoimHubFirstFold />);
    expect(host.textContent).toContain("Groups in Pasig City");
    expect(host.querySelector("[data-moim-local-placeholder='empty']")).not.toBeNull();
    expect(host.querySelectorAll("[data-moim-card-skeleton]").length).toBe(0);

    membership = { status: "member", profile: { id: "u1" } };
    await render(<MoimTabHome />);
    const local = [...host.querySelectorAll("section")].at(-1)!;
    expect(local.querySelector("h2")?.textContent).toBe("Groups in Pasig City");
    expect(local.querySelector("[data-moim-local-placeholder='empty']")).not.toBeNull();
    expect(local.querySelectorAll("[data-moim-card-skeleton]").length).toBe(0);
  });

  it("목록을 받으면 그 모양을 남긴다 → 다음 자리가 같은 모양 · 카드 1개면 대기 카드 1칸", async () => {
    setLoginCookie(true);
    membership = { status: "member", profile: { id: "u1" } };
    setAccount("u1");
    localList = { status: "ready", cityLabel: "Taguig", items: [{ id: "m1" }] };
    await render(<MoimTabHome />);
    expect(moimHomeShapeMemory.read()).toEqual({ title: "city", city: "Taguig", lists: { "": { body: "cards", cards: 1 } } });
    await act(async () => root.unmount());
    root = createRoot(host);
    await render(<MoimHubFirstFold />);
    expect(host.textContent).toContain("Groups in Taguig");
    expect(host.querySelectorAll("[data-moim-card-skeleton]").length).toBe(1);
  });

  it("카테고리를 바꾼 직후(아직 이전 카테고리 목록·준비됨)에는 새 카테고리 칸에 쓰지 않는다 — 재감사 중간 1건", async () => {
    setLoginCookie(true);
    membership = { status: "member", profile: { id: "u1" } };
    setAccount("u1");
    window.sessionStorage.setItem("moim_home_category_v1", "c1");
    /** 지금 카테고리 = c1, 목록은 아직 「전체」(null) 것 */
    localList = { status: "ready", cityLabel: "Taguig", items: [{ id: "m1" }, { id: "m2" }, { id: "m3" }], loadedCategory: null };
    await render(<MoimTabHome />);
    expect(moimHomeShapeMemory.read()?.lists["c1"]).toBeUndefined();
    /** c1 목록이 오면 그때 쓴다 */
    localList = { status: "ready", cityLabel: "Taguig", items: [], loadedCategory: "c1" };
    await render(<MoimTabHome />);
    expect(moimHomeShapeMemory.read()?.lists["c1"]).toEqual({ body: "empty", cards: 0 });
  });

  it("손님 칸(로그인 쿠키 없음)에는 도시 이름이 든 모양을 쓰지 않는다 · 전체 지역은 쓴다", async () => {
    membership = { status: "guest" };
    localList = { status: "ready", cityLabel: "Pasig City", items: [] };
    await render(<MoimTabHome />);
    expect(window.localStorage.getItem(MOIM_HOME_SHAPE_STORAGE_KEY)).toBeNull();
    localList = { status: "ready", allRegions: true, cityLabel: null, items: [{ id: "m1" }] };
    await render(<MoimTabHome />);
    expect(moimHomeShapeMemory.read()?.title).toBe("all_regions");
  });

  it("기억이 없으면 예전 자리(제목 막대 + 카드 3칸)", async () => {
    await render(<MoimHubFirstFold />);
    expect(host.querySelectorAll("[data-moim-card-skeleton]").length).toBe(3);
    expect(host.textContent).not.toContain("Groups in");
  });

  it("로그아웃 정리: 모임 모양 키는 남는 키 목록에 있고, 계정 칸(도시 이름)은 지우고 손님 칸만 남긴다", () => {
    expect(DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS.has(MOIM_HOME_SHAPE_STORAGE_KEY)).toBe(true);
    window.localStorage.setItem(
      MOIM_HOME_SHAPE_STORAGE_KEY,
      JSON.stringify({
        "user-1": { at: 2, shape: { title: "city", city: "Pasig City", lists: {} } },
        guest: { at: 1, shape: { title: "all_regions", city: null, lists: {} } },
      })
    );
    pruneAccountShapeMemoriesToGuest(window.localStorage);
    const left = JSON.parse(window.localStorage.getItem(MOIM_HOME_SHAPE_STORAGE_KEY) ?? "{}");
    expect(Object.keys(left)).toEqual(["guest"]);
    expect(JSON.stringify(left)).not.toContain("Pasig");
  });
});

describe("1. DIPICK 모집 배너 — FAB 붙기 전·뒤 같은 사진 높이", () => {
  const ROOT_TOP = 100;
  const NAV_TOP = 600;
  const PANEL_H = 200;
  let fabTop: number | null = null;

  beforeEach(() => {
    fabTop = null;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-delivery-recruiting-hero") ? 400 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-delivery-recruiting-text-panel") ? PANEL_H : 0;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = this.hasAttribute("data-delivery-recruiting-hero")
        ? ROOT_TOP
        : this.hasAttribute("data-app-bottom-nav")
          ? NAV_TOP
          : this.hasAttribute("data-support-fab")
            ? (fabTop ?? 0)
            : 0;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
  });

  function imageHeight(): string {
    return (host.querySelector("[data-delivery-recruiting-image]") as HTMLElement | null)?.style.height ?? "";
  }

  it("FAB 가 켜지는 화면: FAB 붙기 전 높이 = FAB 붙은 뒤 높이 (예전: 붙기 전이 FAB 자리만큼 컸다)", async () => {
    const nav = document.createElement("nav");
    nav.setAttribute("data-app-bottom-nav", "");
    document.body.appendChild(nav);
    const state = { ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, mode: "recruiting" as const, fabEnabled: true };
    await render(<DeliveryRecruitingHeroLayout state={state} primaryAction={<span />} fitViewport />);
    /** 하단 탭 600 − FAB 여백 10 − FAB 44 − 띠 여백 6 = 540 → 540 − 100 − 띠 48 − 판 200 + 겹침 16 = 208 */
    expect(imageHeight()).toBe("208px");
    fabTop = NAV_TOP - 10 - 44;
    const fab = document.createElement("button");
    fab.setAttribute("data-support-fab", "1");
    await act(async () => {
      document.body.appendChild(fab);
      await Promise.resolve();
    });
    expect(imageHeight()).toBe("208px");
    fab.remove();
    nav.remove();
  });

  it("FAB 가 꺼진 화면은 예전대로 하단 탭 위까지", async () => {
    const nav = document.createElement("nav");
    nav.setAttribute("data-app-bottom-nav", "");
    document.body.appendChild(nav);
    const state = { ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, mode: "recruiting" as const, fabEnabled: false };
    await render(<DeliveryRecruitingHeroLayout state={state} primaryAction={<span />} fitViewport />);
    /** 600 − 100 − 48 − 200 + 16 = 268 */
    expect(imageHeight()).toBe("268px");
    nav.remove();
  });
});

describe("2. DIPICK 머리글 — 유효 시간이 지난 주소도 첫 그림에", () => {
  function Probe() {
    const a = useDeliveryHomeHeaderAddress();
    return <span data-probe={a.status}>{a.displayLine ?? ""}</span>;
  }

  it("이번 실행에 받은 주소가 있으면(유효 시간 지남) 「확인 중」 없이 그 주소로 시작", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T00:00:00Z"));
    seedAddressDefaultsSnapshotCache({
      ok: true,
      status: 200,
      defaults: {
        delivery: { id: "a1", fullAddress: "San Antonio, Pasig", neighborhoodName: "San Antonio", cityName: "Pasig" },
      },
      neighborhoodFromLife: null,
    } as unknown as Parameters<typeof seedAddressDefaultsSnapshotCache>[0]);
    vi.setSystemTime(new Date("2026-12-05T06:00:00Z"));
    /** 다시 받기는 끝나지 않게 — 첫 그림 상태만 본다 */
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    await render(<Probe />);
    expect(host.querySelector("[data-probe]")?.getAttribute("data-probe")).not.toBe("loading");
  });
});

describe("4. 라운지 2차 메뉴 — 선택 칸 바탕·글자는 바로 바뀐다", () => {
  it("라운지 메뉴 칸 규칙의 transition 에 바탕·글자 색이 없다(눌림 축소만)", () => {
    const css = readFileSync(path.join(process.cwd(), "app/dibay-chrome-ssot.css"), "utf8");
    const start = css.indexOf(
      '[data-dibay-tab-tier="section"][data-dibay-lounge-service-tabs][data-dibay-nav][data-dibay-tab-align] .dibay-secondary-tabs > .dibay-secondary-tab.dibay-secondary-tab {'
    );
    expect(start).toBeGreaterThan(0);
    const block = css.slice(start, css.indexOf("}", start));
    expect(block).toMatch(/transition:\s*transform 100ms ease-out,\s*opacity 100ms ease-out;/);
    expect(block).not.toContain("background-color");
  });
});

describe("라운지 메뉴 누름 — 셸 머리글이 본문과 같은 보관 판정", () => {
  it("어느 보관대에든 숨김 보관된 허브만 true · 보관대가 사라지면 false", () => {
    const a = allocateHubRetentionInstanceId();
    const b = allocateHubRetentionInstanceId();
    recordHubRetentionSnapshot(a, ["community"], 0);
    recordHubRetentionSnapshot(b, [], 0);
    expect(isHubScreenRetained("community")).toBe(true);
    expect(isHubScreenRetained("moim")).toBe(false);
    forgetHubRetentionInstance(a);
    forgetHubRetentionInstance(b);
    expect(isHubScreenRetained("community")).toBe(false);
  });

  it("ConditionalAppShell: 라운지 누름 목표가 보관돼 있지 않을 때만 셸 주소·머리글 주소를 목표로", () => {
    const src = readFileSync(path.join(process.cwd(), "components/layout/ConditionalAppShell.tsx"), "utf8");
    expect(src).toContain("useLoungeServiceShowingTarget(routePathname)");
    expect(src).toContain("!isHubScreenRetained(loungeShowingHub)");
    expect(src).toContain("loungeShowingHub !== resolveHubRetentionId(routePathname)");
    expect(src).toContain("<BottomNavShowingRouteContexts target={shellShowing}>");
    expect(src).toContain("const pathname = bottomNavShowingHubPath ?? loungeShellShowing?.path ?? routePathname;");
  });
});

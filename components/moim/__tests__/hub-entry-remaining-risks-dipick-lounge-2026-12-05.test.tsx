// @vitest-environment jsdom
/**
 * 하단 탭 진입 남은 위험 설계 판 2 (`docs/audit/hub-entry-remaining-risks-design-2026-12-05.md`) — DIPICK·LOUNGE 부분.
 * 화면 출력(렌더 결과)으로 확인한다. jsdom 은 높이를 계산하지 않으므로 「같은 높이」는 같은 고정 높이 줄 클래스로 확인한다.
 * - C: 확인용 계정 판정은 같은 계정일 때만 · 저장값이 없으면 공개 설정 묶음의 모집/정식
 * - F: 낡은 「보정」 판정은 확인 중(첫 화면 자리) · 낡은 「통과」는 바로 본문
 * - E-4: DIPICK 업종판 높이는 조건 키(폭 구간·언어·글자 배율)별
 * - E-1: 라운지 이벤트 배너 칸·관심이웃 띠는 공개 설정 묶음 우선
 * - G: 모임 카드·대기 카드 고정 줄 구조 · 회원 「내 모임」 구역·「내 글」 줄 늘 자리 · 초대는 머리 줄 배지
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let pathname = "/stores";
let membership: { status: "checking" | "guest" | "member"; profile?: { id: string } } = { status: "checking" };
let bootProfileId: string | null = null;
let mineResult: { ok: true; items: unknown[] } | null = null;
let invites: unknown[] = [];
let resolveMine: (() => void) | null = null;

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => membership,
}));
vi.mock("@/lib/app-boot/app-boot-store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/app-boot/app-boot-store")>("@/lib/app-boot/app-boot-store");
  return { ...actual, peekAppBootProfile: () => (bootProfileId ? { id: bootProfileId } : null) };
});
vi.mock("@/lib/auth/get-current-user", () => ({ getCurrentUser: () => null }));
vi.mock("@/components/addresses/MandatoryAddressGate", () => ({
  SAMARKET_ADDRESSES_UPDATED_EVENT: "samarket:addresses-updated",
}));
vi.mock("@/lib/auth/require-auth-action", () => ({ requireAuthAction: () => {} }));
vi.mock("@/lib/delivery/launch/use-delivery-store-owner-entry", () => ({
  useDeliveryStoreOwnerEntry: () => null,
  useRememberedDeliveryStoreOwnerEntry: () => null,
}));
vi.mock("@/lib/addresses/fetch-address-defaults-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/addresses/fetch-address-defaults-client")>(
    "@/lib/addresses/fetch-address-defaults-client"
  );
  return { ...actual, fetchAddressDefaultsSnapshot: () => new Promise(() => {}) };
});
/* 모임 홈 — 무거운 머리글·API 는 바꿔 끼운다 */
vi.mock("@/components/my/MySubpageHeader", () => ({ MySubpageHeader: () => <div data-test-header="" /> }));
vi.mock("@/components/layout/CommunityTradeTitleSwitch", () => ({ CommunityTradeSwitchRow: () => null }));
vi.mock("@/components/ui/DibaySecondaryTabRow", () => ({ DibaySecondaryTabRow: () => null }));
vi.mock("@/lib/moim/use-moim-notification-read", () => ({ useMoimNotificationRead: () => {} }));
vi.mock("@/lib/ui/use-fit-section-tab-padding", () => ({ useFitSectionTabPadding: () => {} }));
vi.mock("@/components/moim/use-moim-local-list", () => ({
  useMoimLocalList: () => ({ status: "loading", items: [], hasAddress: true, areaStatus: "ok", allRegions: false, cityLabel: "Taguig", reload: () => {} }),
}));
vi.mock("@/lib/moim/moim-client-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moim/moim-client-api")>("@/lib/moim/moim-client-api");
  return {
    ...actual,
    moimApi: {
      ...actual.moimApi,
      listMine: () =>
        new Promise((resolve) => {
          resolveMine = () => resolve(mineResult ?? { ok: true, items: [] });
        }),
      categories: () => Promise.resolve({ ok: true, categories: [] }),
      receivedInvites: () => Promise.resolve({ ok: true, invites }),
    },
  };
});

import { DeliveryRoutableAddressGate } from "@/components/addresses/DeliveryRoutableAddressGate";
import { StoresHubFirstFold } from "@/components/stores/home/hub/StoresHubFirstFold";
import { MoimHubFirstFold } from "@/components/community/LoungeHubFirstFold";
import { MoimCard } from "@/components/moim/MoimCard";
import { MoimListSkeleton } from "@/components/moim/MoimListSkeleton";
import { MoimTabHome } from "@/components/moim/MoimTabHome";
import { moimCls } from "@/components/moim/moim-classes";
import {
  fetchDeliveryLaunchState,
  isDeliveryRecruiting,
  peekDeliveryLaunchState,
} from "@/lib/delivery/launch/use-delivery-launch-state";
import { resetDeliveryRoutableGateVerdictForTests } from "@/lib/delivery/delivery-routable-gate-verdict";
import { invalidateAddressDefaultsSnapshotCache } from "@/lib/addresses/fetch-address-defaults-client";
import { __resetHubPublicConfigForTest } from "@/lib/hub/hub-public-config.client";
import {
  readStoredStoresHomeBoardHeight,
  writeStoredStoresHomeBoardHeight,
} from "@/lib/stores/stores-home-first-fold-memory";
import {
  peekLoungeEventHeroSlot,
  peekPhilifeNeighborStripVisible,
  rememberLoungeEventHeroSlot,
} from "@/lib/lounge/lounge-first-fold-memory";
import type { MoimCardDto } from "@/lib/moim/moim-api-types";

const LAUNCH_KEY = "dibay:delivery-launch-state:v1";
const HUB_KEY = "dibay:hub-public-config:v1";
const GATE_KEY = "dibay:delivery-routable-gate:v1";
const BOUND_UID_KEY = "dibay:auth_bound_user_id";
const LOGIN_COOKIE = "sb-test-auth-token";

function setLoginCookie(on: boolean) {
  document.cookie = on ? `${LOGIN_COOKIE}=x; path=/` : `${LOGIN_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

function writeHubConfig(patch: Record<string, unknown>) {
  window.localStorage.setItem(
    HUB_KEY,
    JSON.stringify({ at: 1, home: null, deliveryLaunchMode: null, eventHero: null, login: null, philifeNeighborStrip: null, ...patch })
  );
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  pathname = "/stores";
  membership = { status: "checking" };
  bootProfileId = null;
  mineResult = null;
  invites = [];
  resolveMine = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
  setLoginCookie(false);
  __resetHubPublicConfigForTest();
  invalidateAddressDefaultsSnapshotCache();
  resetDeliveryRoutableGateVerdictForTests();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

const RECRUITING_REVIEWER_STORED = (uid: string) =>
  JSON.stringify({ mode: "recruiting", viewerBypass: false, content: {}, viewer: { uid, viewerBypass: true } });

describe("C — 확인용 계정 판정은 같은 계정일 때만", () => {
  it("저장한 계정과 지금 계정(로그인 쿠키 + 마지막 로그인 계정)이 같으면 정식 운영 모양으로 첫 그림", async () => {
    setLoginCookie(true);
    window.localStorage.setItem(BOUND_UID_KEY, "user-a");
    window.localStorage.setItem(LAUNCH_KEY, RECRUITING_REVIEWER_STORED("user-a"));
    membership = { status: "member", profile: { id: "user-a" } };
    expect(peekDeliveryLaunchState()?.viewerBypass).toBe(true);
    expect(isDeliveryRecruiting(peekDeliveryLaunchState())).toBe(false);
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-stores-hub-first-fold]")?.getAttribute("data-stores-hub-first-fold")).toBe("open");
  });

  it("다른 계정·로그인 쿠키 없음이면 판정을 쓰지 않는다(모집 모양)", async () => {
    window.localStorage.setItem(LAUNCH_KEY, RECRUITING_REVIEWER_STORED("user-a"));
    setLoginCookie(true);
    window.localStorage.setItem(BOUND_UID_KEY, "user-b");
    expect(peekDeliveryLaunchState()?.viewerBypass).toBe(false);
    window.localStorage.setItem(BOUND_UID_KEY, "user-a");
    setLoginCookie(false);
    expect(peekDeliveryLaunchState()?.viewerBypass).toBe(false);
    membership = { status: "member", profile: { id: "user-b" } };
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-stores-hub-first-fold]")?.getAttribute("data-stores-hub-first-fold")).toBe("recruiting");
  });

  it("저장 형식 = 공용 상태 + viewer{uid, viewerBypass} 두 값만, 막는 쪽(confirmedOnly)은 그대로 서버 값만", async () => {
    setLoginCookie(true);
    bootProfileId = "user-a";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ json: async () => ({ ok: true, state: { mode: "recruiting", viewerBypass: true, content: {} } }) })
    );
    await fetchDeliveryLaunchState({ force: true });
    const stored = JSON.parse(window.localStorage.getItem(LAUNCH_KEY) ?? "{}");
    expect(stored.viewerBypass).toBe(false);
    expect(stored.viewer).toEqual({ uid: "user-a", viewerBypass: true });
  });

  it("저장값이 없으면 공개 설정 묶음의 모집/정식으로 자리 모양", async () => {
    /** 앞 시험이 받은 이번 실행 값(20초 기억)이 지난 뒤 */
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] });
    membership = { status: "member", profile: { id: "user-a" } };
    writeHubConfig({ deliveryLaunchMode: "recruiting" });
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-stores-hub-first-fold]")?.getAttribute("data-stores-hub-first-fold")).toBe("recruiting");
    expect(host.innerHTML).toContain("data-delivery-recruiting-hero");
    vi.useRealTimers();
  });
});

describe("측정 후속 — DIPICK 손님(로그인 쿠키 없음)은 확인 중에도 손님 안내 카드", () => {
  it("확인 중 + 쿠키 없음 → 손님 카드(업종판 자리 아님) · 쿠키 있음 → 업종판 자리", async () => {
    membership = { status: "checking" };
    setLoginCookie(false);
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-stores-hub-first-fold]")).toBeNull();
    const guestHtml = host.innerHTML;
    membership = { status: "guest" };
    await render(<StoresHubFirstFold />);
    expect(host.innerHTML).toBe(guestHtml);
    membership = { status: "checking" };
    setLoginCookie(true);
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-stores-hub-first-fold]")).not.toBeNull();
  });
});

describe("F — 낡은 「보정」은 확인 중, 낡은 「통과」는 바로 본문", () => {
  it("sessionStorage 의 「보정」(낡은 값) → /stores 는 첫 화면 자리, 보정 안내 없음", async () => {
    /** 보정은 회원 판정 — 로그인 쿠키 있는 기기(쿠키 없으면 손님 카드가 먼저) */
    setLoginCookie(true);
    window.sessionStorage.setItem(GATE_KEY, JSON.stringify({ uid: null, verdict: "repair" }));
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.querySelector("[data-stores-hub-first-fold]")).not.toBeNull();
    expect(host.querySelector('a[href*="addresses"]')).toBeNull();
    expect(host.querySelector('[data-testid="hub"]')).toBeNull();
  });

  it("sessionStorage 의 「통과」(낡은 값) → 첫 그림부터 본문", async () => {
    window.sessionStorage.setItem(GATE_KEY, JSON.stringify({ uid: null, verdict: "pass" }));
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.querySelector('[data-testid="hub"]')).not.toBeNull();
  });
});

describe("E-4 — DIPICK 업종판 높이는 조건 키별", () => {
  it("같은 조건에서 잰 높이만 쓰고, 폭 구간이 바뀌면 쓰지 않는다", () => {
    const w = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
      writeStoredStoresHomeBoardHeight(319);
      expect(readStoredStoresHomeBoardHeight()).toBe(319);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 820 });
      expect(readStoredStoresHomeBoardHeight()).toBeNull();
      writeStoredStoresHomeBoardHeight(260);
      expect(readStoredStoresHomeBoardHeight()).toBe(260);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
      expect(readStoredStoresHomeBoardHeight()).toBe(319);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
    }
  });

  it("예전 조건 없는 v1 값은 읽지 않는다", () => {
    window.localStorage.setItem("dibay:stores-home-board-height:v1", "319");
    expect(readStoredStoresHomeBoardHeight()).toBeNull();
  });
});

describe("E-1 — 라운지 공개 설정 묶음 우선", () => {
  it("이벤트 배너 칸: 묶음 값이 기기 기억보다 우선, 받은 값은 묶음에도 남긴다", () => {
    rememberLoungeEventHeroSlot("COMMUNITY_HOME", true);
    expect(peekLoungeEventHeroSlot("COMMUNITY_HOME")).toBe(true);
    writeHubConfig({ eventHero: { COMMUNITY_HOME: false, TRADE_HOME: true } });
    expect(peekLoungeEventHeroSlot("COMMUNITY_HOME")).toBe(false);
    expect(peekLoungeEventHeroSlot("TRADE_HOME")).toBe(true);
    rememberLoungeEventHeroSlot("COMMUNITY_HOME", true);
    expect(JSON.parse(window.localStorage.getItem(HUB_KEY) ?? "{}").eventHero).toEqual({ COMMUNITY_HOME: true, TRADE_HOME: true });
  });

  it("관심이웃 띠: 묶음 값 우선, 모르면 주제 설정 캐시(없으면 켜짐)", () => {
    expect(peekPhilifeNeighborStripVisible()).toBe(true);
    writeHubConfig({ philifeNeighborStrip: false });
    expect(peekPhilifeNeighborStripVisible()).toBe(false);
  });
});

const CARD = (over: Partial<MoimCardDto>): MoimCardDto =>
  ({
    id: "m1",
    name: "아주 긴 모임 이름이 두 줄로 넘어가도 한 줄로 잘려야 하는 모임",
    intro: null,
    coverImageUrl: null,
    memberCount: 3,
    capacity: 10,
    cityLabel: "Taguig",
    status: "active",
    hasRecruitingSchedule: false,
    joinMode: "open",
    viewerStatus: null,
    ...over,
  }) as unknown as MoimCardDto;

function cardLineClasses(el: Element | null): string[] {
  const text = el?.querySelector(`[class="${moimCls.cardText}"]`);
  return Array.from(text?.children ?? []).map((c) => c.getAttribute("class") ?? "");
}

describe("G — 모임 카드 고정 줄 구조(소개·배지 무관) = 대기 카드", () => {
  it("소개 있음·없음·배지 카드와 대기 카드가 같은 세 줄(같은 고정 높이 클래스)", () => {
    const withIntro = document.createElement("div");
    withIntro.innerHTML = renderToStaticMarkup(<MoimCard moim={CARD({ intro: "소개" })} />);
    const noIntro = document.createElement("div");
    noIntro.innerHTML = renderToStaticMarkup(<MoimCard moim={CARD({ intro: undefined })} />);
    const badge = document.createElement("div");
    badge.innerHTML = renderToStaticMarkup(
      <MoimCard moim={CARD({ intro: "소개", hasRecruitingSchedule: true, joinMode: "approval" } as Partial<MoimCardDto>)} />
    );
    const skel = document.createElement("div");
    skel.innerHTML = renderToStaticMarkup(<MoimListSkeleton rows={1} />);
    const expected = [moimCls.cardName, moimCls.cardIntro, moimCls.cardMeta];
    expect(cardLineClasses(withIntro)).toEqual(expected);
    expect(cardLineClasses(noIntro)).toEqual(expected);
    expect(cardLineClasses(badge)).toEqual(expected);
    expect(cardLineClasses(skel.querySelector("[data-moim-card-skeleton]"))).toEqual(expected);
    /** 각 줄은 고정 높이 · 이름은 한 줄 자르기 · 정보 줄은 줄바꿈 없음 */
    expect(moimCls.cardName).toMatch(/\bh-5\b.*\btruncate\b/);
    expect(moimCls.cardIntro).toMatch(/\bh-4\b/);
    expect(moimCls.cardMeta).toMatch(/\bh-5\b.*overflow-hidden.*whitespace-nowrap/);
    expect(moimCls.cardMeta).not.toContain("flex-wrap");
    /** 소개 없음도 소개 줄이 자리를 차지(빈 줄) */
    expect(noIntro.querySelector(`[class="${moimCls.cardIntro}"]`)?.textContent).toBe("");
  });
});

describe("G — 모임 홈 회원 줄·초대 배지 · 첫 화면 자리와 같은 칸 순서", () => {
  function slotOrder(el: Element): string[] {
    const out: string[] = [];
    el.querySelectorAll("[data-moim-mine-placeholder],[data-moim-mine-section],[data-moim-my-content-placeholder],[data-testid='moim-home-my-content-link'],section")
      .forEach((n) => {
        if (n.hasAttribute("data-moim-mine-placeholder") || n.hasAttribute("data-moim-mine-section")) out.push("mine");
        else if (n.hasAttribute("data-moim-my-content-placeholder") || n.getAttribute("data-testid") === "moim-home-my-content-link") out.push("my-content");
        else out.push("local");
      });
    return out;
  }

  it("회원(로그인 쿠키): 자리 = 실제 첫 그림 = 데이터 뒤(모임 없음) 모두 「내 모임 → 내 글 → 동네 모임」, 목록 위 배너 없음", async () => {
    setLoginCookie(true);
    const fold = document.createElement("div");
    fold.innerHTML = renderToStaticMarkup(<MoimHubFirstFold />);
    expect(slotOrder(fold)).toEqual(["mine", "my-content", "local"]);

    membership = { status: "checking" };
    invites = [{ id: "i1" }, { id: "i2" }];
    await render(<MoimTabHome />);
    expect(slotOrder(host)).toEqual(["mine", "my-content", "local"]);

    membership = { status: "member", profile: { id: "user-a" } };
    mineResult = { ok: true, items: [] };
    await render(<MoimTabHome />);
    await act(async () => {
      resolveMine?.();
    });
    expect(slotOrder(host)).toEqual(["mine", "my-content", "local"]);
    const mine = host.querySelector("[data-moim-mine-section]");
    expect(mine?.textContent).toContain("No groups joined yet");
    expect(mine?.querySelector(`[class*="h-[114px]"]`)).not.toBeNull();
    /** 초대는 「내 모임」 머리 줄 안 배지 — 목록 위 배너 없음 */
    const badge = host.querySelector("[data-moim-home-invites-badge]");
    expect(badge?.parentElement?.getAttribute("class")).toBe(moimCls.sectionHeadAside);
    expect(badge?.textContent).toBe("Invites 2");
    const inviteLinks = host.querySelectorAll(`a[href*="invites"]`);
    expect(inviteLinks.length).toBe(1);
    expect(inviteLinks[0]?.closest("[data-moim-mine-section]")).not.toBeNull();
  });

  it("손님(로그인 쿠키 없음): 자리·실제 모두 동네 모임만", async () => {
    const fold = document.createElement("div");
    fold.innerHTML = renderToStaticMarkup(<MoimHubFirstFold />);
    /** 서버 그림(공급자 없음)은 회원 모양 — 브라우저 첫 그림은 쿠키로 다시 고른다 */
    await render(<MoimHubFirstFold />);
    expect(slotOrder(host)).toEqual(["local"]);
    membership = { status: "guest" };
    await render(<MoimTabHome />);
    expect(slotOrder(host)).toEqual(["local"]);
    void fold;
  });
});

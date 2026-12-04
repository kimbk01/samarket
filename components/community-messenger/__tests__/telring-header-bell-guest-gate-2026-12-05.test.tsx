// @vitest-environment jsdom
/**
 * telRING 머리글 종·손님 모양·회원 확인 대기 경로 (남은 위험 설계 `docs/audit/hub-entry-remaining-risks-design-2026-12-05.md`
 * 판 2 §2-A · §2-D · §2-I-1 · §7-2-6 · §7-2-9 · Owner 권장안 전부 승인 2026-12-05).
 * - 종: 목록이 검색·설정 동작을 등록하기 전후로 종이 다시 붙지 않는다(마운트 1회) — 휴대폰 1단·태블릿 위 막대.
 * - 손님(로그인 쿠키 없음): 머리글 아이콘 없음(모든 단계). 태블릿 손님 = 워드마크만 있는 위 막대(자리·최종 같음).
 * - 회원 확인 대기: 손님 자리는 허브·거래/주문 채팅만. 통화 3종·그 밖 하위 경로는 PR 이전(origin/main) 그대로 스피너.
 */
import { act, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pathname = { current: "/community-messenger" };
const membershipState = { current: { status: "checking" } as { status: string } };
const bellLife = { mounts: 0, unmounts: 0 };
const badgeSnap = vi.hoisted(() => ({ total: 7 }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/notifications/Tier1NotificationAnchor", () => ({
  Tier1NotificationAnchor: () => {
    useEffect(() => {
      bellLife.mounts += 1;
      return () => {
        bellLife.unmounts += 1;
      };
    }, []);
    return <button type="button" data-testid="live-bell" />;
  },
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => membershipState.current,
  useClientMembershipRecoveryFailed: () => false,
  retryClientMembershipRecovery: vi.fn(),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (key: string) => `t:${key}`, tt: (s: string) => s, safeT: (key: string) => key, language: "ko" }),
}));
vi.mock("@/lib/runtime/samarket-runtime-debug", () => ({ samarketRuntimeDebugEnabled: () => false }));
vi.mock("@/components/auth/GuestLoginRequiredPanel", () => ({
  GuestLoginRequiredPanel: () => <div data-testid="guest-panel" />,
}));
vi.mock("@/components/layout/BottomNavHubSkeleton", () => ({
  BottomNavHubSkeleton: () => <div data-testid="hub-skeleton" />,
}));
vi.mock("@/lib/notifications/notification-badge-count-store", () => ({
  subscribeNotificationBadgeCount: () => () => {},
  getNotificationBadgeCountSnapshot: () => badgeSnap,
  getNotificationBadgeCountServerSnapshot: () => null,
}));

import { RegionBarMainHubTier1 } from "@/components/layout/RegionBarMainHubTier1";
import {
  MainTier1ExtrasProvider,
  useSetMainTier1ExtrasOptional,
  type MainTier1ChatActions,
} from "@/contexts/MainTier1ExtrasContext";
import {
  MessengerSplitChromeProvider,
  useRegisterMessengerSplitChrome,
} from "@/components/community-messenger/MessengerSplitChromeContext";
import {
  MessengerSplitTopBar,
  MessengerSplitTopBarHubPlaceholder,
} from "@/components/community-messenger/MessengerSplitTopBar";
import { CommunityMessengerGuestGate } from "@/components/community-messenger/CommunityMessengerGuestGate";
import { ChatHubFirstFold } from "@/components/community-messenger/MessengerHubPendingParts";

const LOGIN_COOKIE = "sb-testref-auth-token";

function setLoginCookie(on: boolean) {
  document.cookie = on ? `${LOGIN_COOKIE}=x; path=/` : `${LOGIN_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  bellLife.mounts = 0;
  bellLife.unmounts = 0;
  pathname.current = "/community-messenger";
  membershipState.current = { status: "checking" };
  setLoginCookie(true);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setLoginCookie(false);
});

function render(node: React.ReactNode) {
  act(() => root.render(node));
}

const actions: MainTier1ChatActions = { onOpenSearch: vi.fn(), onOpenSettings: vi.fn() };

/** 목록(`CommunityMessengerHome` shell effects)이 1단에 동작을 등록하는 것과 같은 등록 */
function Tier1ChatActionsRegistrar({ on }: { on: boolean }) {
  const set = useSetMainTier1ExtrasOptional();
  useLayoutEffect(() => {
    if (!set) return;
    set(on ? { tier1: { chatActions: actions } } : null);
  }, [on, set]);
  return null;
}

function PhoneHeader({ registered }: { registered: boolean }) {
  return (
    <MainTier1ExtrasProvider>
      <Tier1ChatActionsRegistrar on={registered} />
      <RegionBarMainHubTier1 pathNoQuery="/community-messenger" />
    </MainTier1ExtrasProvider>
  );
}

/** 목록이 태블릿 위 막대에 등록하는 것과 같은 등록(허브 = 동작만) */
function SplitChromeRegistrar({ on }: { on: boolean }) {
  useRegisterMessengerSplitChrome(on, "t:nav.chat", false, undefined, null, true, on ? actions : null);
  return null;
}

function TabletBar({ registered }: { registered: boolean }) {
  return (
    <MessengerSplitChromeProvider>
      <SplitChromeRegistrar on={registered} />
      <MessengerSplitTopBar />
    </MessengerSplitChromeProvider>
  );
}

describe("telRING 종 — 목록 등록 전후 마운트 1회 (§2-A)", () => {
  it("휴대폰 1단: 등록 전 = 그림 칸 + 종, 등록 뒤 = 버튼 + 같은 종(다시 붙지 않음)", () => {
    render(<PhoneHeader registered={false} />);
    expect(container.querySelector("[data-cm-chat-search-open]")).toBeNull();
    expect(container.querySelector("[data-cm-header-actions-placeholder]")).not.toBeNull();
    expect(container.querySelectorAll("[data-testid=live-bell]").length).toBe(1);

    render(<PhoneHeader registered />);
    expect(container.querySelector("[data-cm-chat-search-open]")).not.toBeNull();
    expect(container.querySelector("[data-cm-header-actions-placeholder]")).toBeNull();
    expect(container.querySelectorAll("[data-testid=live-bell]").length).toBe(1);
    expect(bellLife).toEqual({ mounts: 1, unmounts: 0 });

    act(() => (container.querySelector("[data-cm-chat-search-open]") as HTMLButtonElement).click());
    expect(actions.onOpenSearch).toHaveBeenCalled();
  });

  it("태블릿 위 막대: 등록 전 빈 틀 = 그림 칸 + 종, 등록 뒤 = 버튼 + 같은 종", () => {
    render(<TabletBar registered={false} />);
    expect(container.querySelector("[data-cm-header-actions-placeholder]")).not.toBeNull();
    expect(container.querySelectorAll("[data-testid=live-bell]").length).toBe(1);

    render(<TabletBar registered />);
    expect(container.querySelector("[data-cm-chat-search-open]")).not.toBeNull();
    expect(container.querySelectorAll("[data-testid=live-bell]").length).toBe(1);
    expect(bellLife).toEqual({ mounts: 1, unmounts: 0 });
  });

  it("휴대폰에서 숨겨진 태블릿 막대 자리 = 종 그림 + 배지 저장소 숫자(실제 알림 버튼 없음 → 요청 없음)", () => {
    render(<MessengerSplitTopBarHubPlaceholder />);
    expect(container.querySelector("[data-testid=live-bell]")).toBeNull();
    const bell = container.querySelector("[data-cm-header-static-bell]");
    expect(bell?.textContent).toBe("7");
  });
});

describe("손님 머리글 — 아이콘 없음 (§7-2-6)", () => {
  it("로그인 쿠키 없음 + 확인 중(누른 프레임·대기) = 검색·설정·종 없음", () => {
    setLoginCookie(false);
    render(<PhoneHeader registered={false} />);
    expect(container.querySelector("[data-cm-header-actions]")).toBeNull();
    expect(container.querySelector("[data-testid=live-bell]")).toBeNull();
    expect(container.querySelector('[data-dibay-hub-title="chat"]')).not.toBeNull();
  });

  it("손님 확정 = 아이콘 없음(쿠키가 남아 있어도 최종 손님 화면과 같게)", () => {
    membershipState.current = { status: "guest" };
    render(<PhoneHeader registered={false} />);
    expect(container.querySelector("[data-cm-header-actions]")).toBeNull();
  });

  it("회원 확정 = 아이콘(쿠키 없이 예전 세션만 있어도 최종 회원 화면과 같게)", () => {
    setLoginCookie(false);
    membershipState.current = { status: "member" };
    render(<PhoneHeader registered />);
    expect(container.querySelector("[data-cm-chat-search-open]")).not.toBeNull();
  });
});

describe("태블릿 손님 위 막대 = 워드마크만 (§2-I-1)", () => {
  it("손님 자리: 워드마크 막대(태블릿만) + 안내 카드 자리, 동작 칸 없음", () => {
    setLoginCookie(false);
    render(<ChatHubFirstFold targetPath="/community-messenger" />);
    const bar = container.querySelector("[data-messenger-split-top-bar-guest]");
    expect(bar?.className).toBe("hidden min-[768px]:block");
    expect(bar?.querySelector('[data-dibay-hub-title="chat"]')).not.toBeNull();
    expect(bar?.querySelector("button, [data-cm-header-actions]")).toBeNull();
    expect(container.querySelector("[data-cm-guest-intro-placeholder]")).not.toBeNull();
  });

  it("손님 자리와 최종 손님 화면의 막대가 같은 마크업", () => {
    setLoginCookie(false);
    render(<CommunityMessengerGuestGate><div /></CommunityMessengerGuestGate>);
    const placeholderBar = container.querySelector("[data-messenger-split-top-bar-guest]")?.outerHTML;
    membershipState.current = { status: "guest" };
    render(<CommunityMessengerGuestGate><div /></CommunityMessengerGuestGate>);
    expect(container.querySelector("[data-testid=guest-panel]")).not.toBeNull();
    expect(container.querySelector("[data-messenger-split-top-bar-guest]")?.outerHTML).toBe(placeholderBar);
  });
});

describe("회원 확인 대기 — 경로별 (§2-D · §7-2-9)", () => {
  const callPaths = [
    "/community-messenger/calls/abc",
    "/community-messenger/calls-v3/abc",
    "/community-messenger/calls-v4/abc",
  ];
  const otherSubPaths = ["/community-messenger/contacts", "/community-messenger/contacts/add"];

  function gate() {
    render(<CommunityMessengerGuestGate><div data-testid="child" /></CommunityMessengerGuestGate>);
  }

  for (const p of [...callPaths, ...otherSubPaths]) {
    it(`${p}: 확인 중이면 쿠키 유무와 상관없이 스피너(origin/main 그대로), 손님 확정은 막대 없는 안내`, () => {
      pathname.current = p;
      for (const cookie of [false, true]) {
        setLoginCookie(cookie);
        membershipState.current = { status: "checking" };
        gate();
        expect(container.querySelector("[data-cm-guest-gate-spinner]")).not.toBeNull();
        expect(container.querySelector("[data-cm-guest-intro-placeholder]")).toBeNull();
        expect(container.querySelector("[data-testid=hub-skeleton]")).toBeNull();
      }
      membershipState.current = { status: "guest" };
      gate();
      expect(container.querySelector("[data-testid=guest-panel]")).not.toBeNull();
      expect(container.querySelector("[data-messenger-split-top-bar-guest]")).toBeNull();
      membershipState.current = { status: "member" };
      gate();
      expect(container.querySelector("[data-testid=child]")).not.toBeNull();
    });
  }

  for (const p of ["/community-messenger", "/community-messenger/trade-chats", "/community-messenger/delivery-chats"]) {
    it(`${p}: 확인 중 + 쿠키 없음 = 손님 안내 자리(막대 포함), 손님 확정 = 같은 틀의 안내`, () => {
      pathname.current = p;
      setLoginCookie(false);
      gate();
      expect(container.querySelector("[data-cm-guest-intro-placeholder]")).not.toBeNull();
      expect(container.querySelector("[data-messenger-split-top-bar-guest]")).not.toBeNull();
      expect(container.querySelector("[data-cm-guest-gate-spinner]")).toBeNull();
      membershipState.current = { status: "guest" };
      gate();
      expect(container.querySelector("[data-testid=guest-panel]")).not.toBeNull();
      expect(container.querySelector("[data-messenger-split-top-bar-guest]")).not.toBeNull();
    });
  }

  it("허브 + 쿠키 있음 = 목록 뼈대 · 거래/주문 채팅 + 쿠키 있음 = 스피너(origin/main 그대로)", () => {
    gate();
    expect(container.querySelector("[data-testid=hub-skeleton]")).not.toBeNull();
    for (const p of ["/community-messenger/trade-chats", "/community-messenger/delivery-chats"]) {
      pathname.current = p;
      gate();
      expect(container.querySelector("[data-cm-guest-gate-spinner]")).not.toBeNull();
    }
  });
});

"use client";

import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import type { ReactNode } from "react";
import { Phone } from "lucide-react";
import { usePathname } from "next/navigation";
import { GuestLoginRequiredPanel } from "@/components/auth/GuestLoginRequiredPanel";
import { MembershipCheckFailedPanel } from "@/components/auth/MembershipCheckFailedPanel";
import {
  useClientMembershipRecoveryFailed,
  useClientMembershipState,
} from "@/hooks/use-client-membership-state";
import { samarketRuntimeDebugEnabled } from "@/lib/runtime/samarket-runtime-debug";
import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";
import {
  MessengerGuestScreenPlaceholder,
  hasSupabaseLoginCookie,
} from "@/components/community-messenger/MessengerHubPendingParts";
import { MessengerSplitTopBarGuest } from "@/components/community-messenger/MessengerSplitTopBar";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";

/**
 * 이 기기에 로그인 쿠키(`sb-…-auth-token`)가 있나 — 예전 호출부 호환용 재내보내기.
 * 화면 모양 판정은 `useLoginCookieGuestHint()` 하나만 쓴다(남은 위험 설계 판 2 §2-D·§7-2-5).
 */
export { hasSupabaseLoginCookie };

/**
 * 뼈대에 넘길 목표 주소(경로 + 검색) — 대화·친구·보관함 칸 모양이 검색값으로 정해진다(감사 C2·T4·T11).
 * 이 부품은 hydration 뒤에만 그려지므로 `window.location` 을 읽어도 서버 그림과 어긋나지 않는다.
 * 앱 안 이동 중(주소 반영 전)에는 경로가 다를 수 있어 경로가 같을 때만 검색값을 붙인다.
 */
function hubTargetPathWithSearch(pathname: string | null): string | null {
  if (!pathname || typeof window === "undefined") return pathname;
  const path = pathname.split("?")[0] ?? "";
  return window.location.pathname === path ? `${path}${window.location.search}` : path;
}

function isCommunityMessengerHubPath(pathname: string | null): boolean {
  return (String(pathname ?? "").split("?")[0] ?? "").replace(/\/+$/, "") === "/community-messenger";
}

/**
 * 거래·주문 채팅 목록 — 통화 경로가 아니라서 손님 자리를 손님 안내와 같은 모양으로 그린다(남은 위험 설계 판 2 §7-2-9).
 * 경로는 이 둘만 명시한다. 통화(`calls`·`calls-v3`·`calls-v4`)·그 밖 하위 경로는 PR 이전 동작 그대로(§2-D).
 */
function isCommunityMessengerPillarChatsPath(pathname: string | null): boolean {
  const p = (String(pathname ?? "").split("?")[0] ?? "").replace(/\/+$/, "");
  return p === "/community-messenger/trade-chats" || p === "/community-messenger/delivery-chats";
}

/**
 * 손님 화면 틀 — 태블릿(768 이상)은 워드마크만 있는 위 막대(§2-I-1, 검색·설정·종 칸 없음) + 안내 칸.
 * 손님 자리와 최종 손님 화면이 같은 틀을 쓴다(허브·거래/주문 채팅만 — 그 밖 경로는 PR 이전 그대로 막대 없음).
 */
function GuestScreenFrame({ withSplitBar, children }: { withSplitBar: boolean; children: ReactNode }) {
  return (
    <>
      {withSplitBar ? <MessengerSplitTopBarGuest /> : null}
      {children}
    </>
  );
}

function isCommunityMessengerRoomEntryPath(pathname: string | null): boolean {
  return /\/community-messenger\/rooms\/[^/]+/.test(String(pathname ?? ""));
}

/**
 * 메신저 도메인 — 비회원은 목록 대신 telRING 소개 패널 + 「로그인하고 시작하기」(비회원 둘러보기 계약 2026-12-01).
 * 회원 열람은 인증 popup 없음. 전화/주소는 전송·통화 등 ACTION 에서만 gate.
 */
export function CommunityMessengerGuestGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const membership = useClientMembershipState("community-messenger-guest-gate");
  const recoveryFailed = useClientMembershipRecoveryFailed();
  const roomEntryPath = isCommunityMessengerRoomEntryPath(pathname);
  const hubPath = isCommunityMessengerHubPath(pathname);
  /** 손님 자리·태블릿 손님 막대를 쓰는 경로 — 허브와 거래·주문 채팅 목록만(통화·그 밖 하위 경로 제외, §2-D·§7-2-9) */
  const guestShapePath = hubPath || isCommunityMessengerPillarChatsPath(pathname);
  /** 손님 모양 판정 단일 정의(쿠키 기준 · 서버 첫 그림과 같은 값) */
  const guestHint = useLoginCookieGuestHint();

  const guestGateDebugProbe =
    samarketRuntimeDebugEnabled() ? (
      <span
        data-cm-guest-gate-debug=""
        data-cm-guest-gate-status={membership.status}
        data-cm-guest-gate-room-entry={roomEntryPath ? "1" : "0"}
        aria-hidden
        className="hidden"
      />
    ) : null;

  if (membership.status === "checking" && !roomEntryPath) {
    if (recoveryFailed) {
      return (
        <>
          {guestGateDebugProbe}
          <MembershipCheckFailedPanel source="community-messenger-guest-gate" className="min-h-[40vh] justify-center" />
        </>
      );
    }
    /**
     * 허브·거래/주문 채팅 + 로그인 쿠키 없음 → 확인하는 동안 손님 안내 카드와 같은 크기의 정지 자리 — 문서 열기 때 스피너 → 카드로
     * 바뀌던 것을 한 모양으로(전체 감사 2026-12-05 T10 · §7-2-9). 확인 결과가 회원이면 아래 본문으로.
     * 통화·그 밖 하위 경로는 이 자리를 쓰지 않는다(아래 스피너 — PR 이전 그대로, §2-D).
     */
    if (guestShapePath && guestHint) {
      return (
        <>
          {guestGateDebugProbe}
          <MessengerGuestScreenPlaceholder />
        </>
      );
    }
    /**
     * 로그인 쿠키가 있으면(직전 회원) 확인하는 동안 스피너 대신 채팅 목록 뼈대 — 하단 탭 뼈대 → 스피너 → 목록 뼈대 → 목록으로
     * 모양이 바뀌던 것을 한 모양으로(감사 B3). 확인 결과가 비회원이면 아래 비회원 화면 그대로.
     */
    if (hubPath && !guestHint) {
      return (
        <>
          {guestGateDebugProbe}
          <BottomNavHubSkeleton hub="chat" targetPath={hubTargetPathWithSearch(pathname)} />
        </>
      );
    }
    return (
      <>
        {guestGateDebugProbe}
        <div className="flex min-h-[40vh] items-center justify-center px-4 py-16" data-cm-guest-gate-spinner="">
          <DibayPendingSpinner layout="inline" />
        </div>
      </>
    );
  }

  if (membership.status === "guest") {
    return (
      <>
        {guestGateDebugProbe}
        <GuestScreenFrame withSplitBar={guestShapePath}>
          <div className="flex min-h-0 flex-1 flex-col px-4 py-8">
            <GuestLoginRequiredPanel
              actionType="messenger_open"
              titleKey="auth_guest_intro_messenger_title"
              messageKey="auth_guest_intro_messenger_body"
              icon={<Phone className="h-7 w-7" strokeWidth={2.2} />}
            />
          </div>
        </GuestScreenFrame>
      </>
    );
  }

  return (
    <>
      {guestGateDebugProbe}
      {children}
    </>
  );
}

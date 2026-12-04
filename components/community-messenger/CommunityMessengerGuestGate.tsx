"use client";

import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import { useState, type ReactNode } from "react";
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
  MessengerGuestIntroPlaceholder,
  hasSupabaseLoginCookie,
} from "@/components/community-messenger/MessengerHubPendingParts";

/**
 * 이 기기에 로그인 쿠키(`sb-…-auth-token`)가 있나 — 정의는 첫 화면 자리 부품 파일(하단 탭 뼈대도 같은 판정을 쓴다).
 * 새 저장값 없이 기존 쿠키만 읽는다(설계 `app-resume-nav-flicker-design-2026-12-04` 2-4).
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
  /** 본문은 hydration 뒤에만 그려지므로(셸 계약 C2) 첫 렌더에서 쿠키를 바로 읽어도 서버 그림과 어긋나지 않는다 */
  const [likelyMember] = useState(() =>
    typeof document !== "undefined" ? hasSupabaseLoginCookie(document.cookie) : false
  );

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
     * 로그인 쿠키가 없으면 확인하는 동안 손님 안내 카드와 같은 크기의 정지 자리 — 문서 열기 때 스피너 → 카드로 바뀌던 것을
     * 한 모양으로(전체 감사 2026-12-05 T10). 확인 결과가 회원이면 아래 본문으로.
     */
    if (!likelyMember) {
      return (
        <>
          {guestGateDebugProbe}
          <MessengerGuestIntroPlaceholder />
        </>
      );
    }
    /**
     * 로그인 쿠키가 있으면(직전 회원) 확인하는 동안 스피너 대신 채팅 목록 뼈대 — 하단 탭 뼈대 → 스피너 → 목록 뼈대 → 목록으로
     * 모양이 바뀌던 것을 한 모양으로(감사 B3). 확인 결과가 비회원이면 아래 비회원 화면 그대로.
     */
    if (isCommunityMessengerHubPath(pathname)) {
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
        <div className="flex min-h-0 flex-1 flex-col px-4 py-8">
          <GuestLoginRequiredPanel
            actionType="messenger_open"
            titleKey="auth_guest_intro_messenger_title"
            messageKey="auth_guest_intro_messenger_body"
            icon={<Phone className="h-7 w-7" strokeWidth={2.2} />}
          />
        </div>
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

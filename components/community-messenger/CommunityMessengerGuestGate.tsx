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
import { parseSupabaseCookiePairs } from "@/lib/home/home-stores-shelf-client";
import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";

/**
 * 이 기기에 로그인 쿠키(`sb-…-auth-token`)가 있나 — 값의 유효성은 보지 않는다(뼈대 모양 고르기 전용, 판정은 회원 확인이 한다).
 * 새 저장값 없이 기존 쿠키만 읽는다(설계 `app-resume-nav-flicker-design-2026-12-04` 2-4).
 */
export function hasSupabaseLoginCookie(cookieRaw: string): boolean {
  try {
    return parseSupabaseCookiePairs(cookieRaw).some((p) => p.name.includes("-auth-token") && p.value.length > 0);
  } catch {
    return false;
  }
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
     * 로그인 쿠키가 있으면(직전 회원) 확인하는 동안 스피너 대신 채팅 목록 뼈대 — 하단 탭 뼈대 → 스피너 → 목록 뼈대 → 목록으로
     * 모양이 바뀌던 것을 한 모양으로(감사 B3). 확인 결과가 비회원이면 아래 비회원 화면 그대로.
     */
    if (likelyMember && isCommunityMessengerHubPath(pathname)) {
      return (
        <>
          {guestGateDebugProbe}
          <BottomNavHubSkeleton hub="chat" targetPath={pathname} />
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

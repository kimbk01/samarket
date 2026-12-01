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

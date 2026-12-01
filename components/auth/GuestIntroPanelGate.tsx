"use client";

import type { ReactNode } from "react";
import { Bell, ReceiptText } from "lucide-react";
import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import { GuestLoginRequiredPanel } from "@/components/auth/GuestLoginRequiredPanel";
import { MembershipCheckFailedPanel } from "@/components/auth/MembershipCheckFailedPanel";
import { useClientMembershipRecoveryFailed, useClientMembershipState } from "@/hooks/use-client-membership-state";

export type GuestIntroSurface = "notifications" | "orders";

const SURFACE = {
  notifications: {
    actionType: "notifications_open",
    titleKey: "auth_guest_intro_notifications_title",
    messageKey: "auth_guest_intro_notifications_body",
    icon: <Bell className="h-7 w-7" strokeWidth={2.2} />,
  },
  orders: {
    actionType: "order_history",
    titleKey: "auth_guest_intro_orders_title",
    messageKey: "auth_guest_intro_orders_body",
    icon: <ReceiptText className="h-7 w-7" strokeWidth={2.2} />,
  },
} as const;

/**
 * 계정 자체 화면(알림·주문 내역)의 비회원 처리 — 화면은 열리고(`guest-access-contract` `intro_panel`),
 * 비회원이면 회원 화면 부품을 아예 그리지 않고(회원 API 호출 없음) 소개 패널만 보인다. 하단 탭 유지.
 * 회원 확인 중에는 회원 부품을 그리지 않는다(비회원에게 회원 API 401 을 만들지 않게).
 */
export function GuestIntroPanelGate({
  surface,
  source,
  children,
}: {
  surface: GuestIntroSurface;
  source: string;
  children: ReactNode;
}) {
  const membership = useClientMembershipState(source);
  const recoveryFailed = useClientMembershipRecoveryFailed();
  const def = SURFACE[surface];

  if (membership.status === "member") return <>{children}</>;
  if (membership.status === "checking") {
    if (recoveryFailed) {
      return <MembershipCheckFailedPanel source={source} className="min-h-[40vh] justify-center" />;
    }
    return (
      <div className="flex min-h-[40vh] items-center justify-center px-4 py-16" data-guest-intro-gate-spinner="">
        <DibayPendingSpinner layout="inline" />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 py-8" data-guest-intro-gate={surface}>
      <GuestLoginRequiredPanel
        actionType={def.actionType}
        titleKey={def.titleKey}
        messageKey={def.messageKey}
        icon={def.icon}
      />
    </div>
  );
}

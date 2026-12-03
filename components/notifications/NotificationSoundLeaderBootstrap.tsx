"use client";

import { useEffect } from "react";
import { ensureNotificationSoundRuntimeStarted } from "@/lib/notifications/notification-sound-decision";
import { unlockNotificationSoundAudio } from "@/lib/notifications/notification-sound-unlock";
import { subscribeSessionPhase } from "@/lib/auth/dibay-session-manager";
import { armNotificationSoundSsotFirstLoad } from "@/lib/notifications/notification-sound-ssot-client-hydrate";

/** `/admin` 과 그 아래 화면 */
export function isAdminPathname(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * App-lifetime notification-sound tab leader + silent audio unlock.
 * DO NOT fold leader or unlock into NotificationSoundPrime (route-gated hydrate only).
 * Leader election and unlock must start before first ingest on every route.
 */
export function NotificationSoundLeaderBootstrap() {
  useEffect(() => {
    /**
     * 관리자 화면(/admin)은 관리자 전용 담당(`lib/admin/sound/admin-ops-sound-leader.ts`)을 쓴다 —
     * 회원 소리 담당 줄에 서지 않아 같은 브라우저의 회원 탭 소리를 가져가지 않는다(감사 SD3 · 결정 11, 2026-12-03).
     * 같은 탭에서 회원 화면으로 옮기면 회원 판정이 처음 불릴 때 담당 줄에 선다(`decideNotificationSound` 가 시작).
     */
    if (!isAdminPathname(window.location.pathname)) ensureNotificationSoundRuntimeStarted();

    const onFirstGesture = () => {
      unlockNotificationSoundAudio();
    };
    window.addEventListener("pointerdown", onFirstGesture, { passive: true, once: true });
    window.addEventListener("touchstart", onFirstGesture, { passive: true, once: true });
    /**
     * W1-b — login that does not re-run App Boot (boot already `anonymous`) must still start the
     * admin SSOT first load. Same single owner as boot completion (single-flight / TTL dedupe).
     */
    const unsubPhase = subscribeSessionPhase((phase) => {
      if (phase === "authenticated") armNotificationSoundSsotFirstLoad("session_authenticated");
    });
    return () => {
      window.removeEventListener("pointerdown", onFirstGesture);
      window.removeEventListener("touchstart", onFirstGesture);
      unsubPhase();
    };
  }, []);

  return null;
}

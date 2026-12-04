"use client";

import { useEffect, useRef } from "react";
import { isCapacitorNativePlatform } from "@/lib/platform/capacitor-native";
import { syncNotificationState } from "@/lib/permissions/permission-manager/notification-permission-manager";
import { clearNotificationRequiredBlocked } from "@/lib/permissions/permission-manager/notification-permission-block-store";

/** 복귀 신호 두 개(문서 보임·앱 활성)를 한 복귀로 묶는 창 */
export const NOTIFICATION_RESUME_SYNC_DEDUPE_MS = 2_000;

/**
 * App start / foreground resume — sync notification composite only (no app modal / OS reprompt).
 */
export function NotificationPermissionSyncHost() {
  const lastReceiveReadyRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!isCapacitorNativePlatform()) {
      return;
    }

    let cancelled = false;

    /**
     * 복귀 1번에 1번 — 같은 복귀에 `visibilitychange` 와 `appStateChange` 가 거의 동시에 와서 강제 확인이 2번 돌았다
     * (설계 `app-resume-nav-flicker-design-2026-12-04` 3-3 · 감사 4절 중복). 확인 함수·기기 등록·발송 경로는 그대로, 횟수만 줄인다.
     */
    let lastForcedAt = 0;
    const runSync = async (source: "mount" | "visibility" | "app_state") => {
      if (source !== "mount") {
        const now = Date.now();
        if (now - lastForcedAt < NOTIFICATION_RESUME_SYNC_DEDUPE_MS) return;
        lastForcedAt = now;
      }
      const snapshot = await syncNotificationState(source === "mount" ? undefined : { force: true });
      if (cancelled) return;

      lastReceiveReadyRef.current = snapshot.receiveReady;

      if (snapshot.receiveReady) {
        clearNotificationRequiredBlocked();
      }
    };

    void runSync("mount");

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void runSync("visibility");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    let appStateHandle: { remove: () => void } | null = null;
    if (isCapacitorNativePlatform()) {
      void import("@capacitor/app").then(({ App }) =>
        App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) void runSync("app_state");
        }).then((handle) => {
          appStateHandle = handle;
        }),
      );
    }

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      appStateHandle?.remove();
    };
  }, []);

  return null;
}

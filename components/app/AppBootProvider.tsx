"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  cancelAppBootBackgroundHydration,
} from "@/lib/app-boot/schedule-app-boot-background";
import { invalidateAppBootProfileCache } from "@/lib/app-boot/fetch-app-boot-profile";
import {
  markAppBootAuthUpgradePending,
  resetAppBootStore,
  subscribeAppBoot,
  getAppBootSnapshot,
  getAppBootServerSnapshot,
  setAppBootShell,
} from "@/lib/app-boot/app-boot-store";
import type { AppBootState } from "@/lib/app-boot/app-boot-types";
import type { ProfileRow } from "@/lib/profile/types";
import { markBootVerifyFirstPaint } from "@/lib/app-boot/client-boot-request-journal";
import {
  markBootMetricsFirstPaint,
  markBootMetricsReactMounted,
} from "@/lib/startup/startup-metrics";
import { ensureAppBoot, invalidateAppBootFlight } from "@/lib/app-boot/run-app-boot";
import { invalidateMeProfileDedupedCache } from "@/lib/profile/fetch-me-profile-deduped";
import { clearAuthSessionClientCache } from "@/lib/auth/fetch-auth-session-client";
import {
  clearChunkReloadSessionFlag,
  isWebpackChunkLoadError,
} from "@/lib/next/import-with-chunk-retry";
import { noteBackgroundChunkLoadFailure } from "@/lib/next/background-chunk-failure.client";
import { isWebDocumentWithServerContent } from "@/lib/startup/server-content-guard";
import { showPartialLoadNotice } from "@/lib/startup/partial-load-notice.client";
import { logAppBuildFingerprintOnce } from "@/lib/build/app-build-fingerprint";
import { AbandonedR15LocalStatePurge } from "@/components/app/AbandonedR15LocalStatePurge";
import { InstallFunnelNavProbe } from "@/components/app/InstallFunnelNavProbe";
import { startEntryTelemetry } from "@/lib/telemetry/entry-telemetry.client";
import { startWebVersionResumeCheck } from "@/lib/startup/web-version-resume.client";
import { installSessionFreshnessFetchGate } from "@/lib/auth/session-freshness-fetch-gate.client";
import { installRegistrationGuidanceFetchGate } from "@/lib/auth/registration-guidance-fetch-gate.client";
import { installRegistrationCompleteTokenRefresh } from "@/lib/auth/registration-complete-token-refresh.client";
import { installAdSignupEvent } from "@/lib/ads-measurement/signup-ad-event.client";
import { installInstallReferral } from "@/lib/ads-measurement/install-referral.client";
import { installRscNavigationDeadline } from "@/lib/net/rsc-navigation-deadline.client";
import { installChunkStallObserver } from "@/lib/net/chunk-stall-observer.client";
import { installNetworkHealthObserver } from "@/lib/net/network-health.client";

/**
 * Phase 3-2a (Auth HARD LOCK Amendment 2026-11-08 (7)): 모듈 로드 시점 = 루트 셸 렌더·자식 effect 의 첫 `/api` 요청보다 먼저.
 * 만료 임박 토큰일 때만 SDK 갱신 완료를 기다린다 (상한 3초). 서버 렌더에서는 무동작.
 */
installSessionFreshnessFetchGate();
/** 가입 진행 중 회원 안내 — `/api` 쓰기 요청 한 곳(설계 2026-11-21 §5-3). 세션 신선도 관문 바깥을 감싼다. */
installRegistrationGuidanceFetchGate();
/** 가입 완료 순간 토큰 1회 갱신 — 모든 화면(가입 단계 화면 포함) (Auth HARD LOCK Amendment 2026-11-24) */
installRegistrationCompleteTokenRefresh();
/** 가입 완료 광고 측정 신호 1회 — 앱 안 광고 부품(Meta·Firebase·TikTok) (설계 docs/audit/ads-signup-event-design-2026-11-29.md) */
installAdSignupEvent();
/** 설치 출처 첫 실행 기록·로그인 연결 1회 — 첫 화면 뒤 한가할 때 (설계 docs/audit/install-referral-first-open-design-2026-12-02.md) */
installInstallReferral();
/**
 * 화면 이동 멈춤 (설계 `docs/audit/idle-menu-freeze-design-2026-11-22.md` §S1·S2): 이동 요청(RSC) 8초 상한 → Next 문서 이동 ·
 * 조각 받기 멈춤 관찰(동작 무변경). 다른 관문 바깥을 감싼다(RSC 는 `/api` 가 아니라 두 관문 대상과 겹치지 않음).
 */
installRscNavigationDeadline();
installChunkStallObserver();
/**
 * 기기 네트워크 안내 (설계 `docs/audit/loading-spinner-network-notice-design-2026-11-22.md` §3-3 P2): DIBAY 요청 결과를 읽기만 하는 관찰.
 * 요청·응답 무변경 · 통화 경로 제외 · 맨 바깥(다른 관문이 끝낸 최종 결과를 본다).
 */
installNetworkHealthObserver();

const AppBootContext = createContext<AppBootState | null>(null);

export function invalidateAppBootAll(): void {
  invalidateAppBootFlight();
  invalidateAppBootProfileCache();
  invalidateMeProfileDedupedCache();
  clearAuthSessionClientCache();
  resetAppBootStore();
  cancelAppBootBackgroundHydration();
}

/**
 * Fresh login only — guest/anonymous boot → authenticated refresh.
 * DO NOT use logout wipe (`invalidateAppBootAll`): that resets to idle and
 * forces a full second cold-boot critical path on every login.
 */
export function invalidateAppBootForAuthUpgrade(): void {
  cancelAppBootBackgroundHydration();
  invalidateAppBootFlight();
  invalidateAppBootProfileCache();
  invalidateMeProfileDedupedCache();
  clearAuthSessionClientCache();
  markAppBootAuthUpgradePending();
}

export function AppBootProvider({ children }: { children: ReactNode }) {
  const boot = useSyncExternalStore(subscribeAppBoot, getAppBootSnapshot, getAppBootServerSnapshot);

  useEffect(() => {
    logAppBuildFingerprintOnce("AppBootProvider");
    // C8 관측 시작 (해제 없음 관측·복귀 기록) — 부팅 순서·네트워크에 영향 없음.
    startEntryTelemetry();
    // C3 — 30분 이상 백그라운드 후 복귀 시 새 웹 배포 확인, 허브 화면·통화/입력/모달 없음일 때만 1회 새로고침.
    startWebVersionResumeCheck();
    clearChunkReloadSessionFlag();
    setAppBootShell();
    markBootMetricsReactMounted();
    if (typeof window !== "undefined") {
      (
        window as Window & {
          __dibayAppBootProbe?: () => ReturnType<typeof getAppBootSnapshot> & { ready: boolean };
        }
      ).__dibayAppBootProbe = () => {
        const snap = getAppBootSnapshot();
        return { ...snap, ready: snap.status === "ready" || snap.status === "anonymous" };
      };
    }

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (isWebpackChunkLoadError(reason)) {
        event.preventDefault();
        /**
         * 구글 렌더 증거 설계 F2: 웹 문서에 서버 본문이 보이는 중이면 새로고침으로 본문을 날리지 않고 작은 띠만
         * (구글 렌더러는 조각 일부를 받지 않는다 — 실제 URL 테스트 「기타 오류」). 앱·표시 없는 웹 문서는 그대로.
         */
        if (isWebDocumentWithServerContent()) {
          showPartialLoadNotice();
          return;
        }
        /**
         * 화면 밖 조각 실패(화면은 이미 그려짐) — 인터넷이 있고 지금 안전하면 바로 1번, 아니면 다음 복귀 순간 안전할 때 1번
         * (설계 app-entry-reaudit-2026-12-04 설계 2·10-4 5번: 연결 복귀 순간 보던 화면이 통째로 다시 열리던 결함). 통화 경계는 무변경.
         */
        noteBackgroundChunkLoadFailure();
        return;
      }
      if (reason instanceof TypeError && /NetworkError|Failed to fetch/i.test(reason.message)) {
        // dev HMR·서버 재시작 직후 in-flight fetch — 치명 오류 아님
        event.preventDefault();
      }
    };
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          markBootVerifyFirstPaint();
          markBootMetricsFirstPaint();
        });
      });
    }
    void ensureAppBoot();
    return () => {
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      cancelAppBootBackgroundHydration();
    };
  }, []);

  return (
    <AppBootContext.Provider value={boot}>
      <AbandonedR15LocalStatePurge />
      <InstallFunnelNavProbe />
      {children}
    </AppBootContext.Provider>
  );
}

export function useAppBoot(): AppBootState {
  const ctx = useContext(AppBootContext);
  return ctx ?? getAppBootSnapshot();
}

export function useAppBootProfile(): ProfileRow | null {
  return useAppBoot().profile;
}

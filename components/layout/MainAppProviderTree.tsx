"use client";

import { TradeWriteSheetLoadingFrame } from "@/components/trade/TradeWriteSheetLoadingFrame";
import { PhilifeWriteSheetLoadingFrame } from "@/components/philife/PhilifeWriteSheetLoadingFrame";
import { MandatoryAddressGate } from "@/components/addresses/MandatoryAddressGate";
import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { StoreCommerceCartRuntimeBoundary } from "@/components/layout/providers/StoreCommerceCartRuntimeBoundary";
import { bumpAppWidePerf, recordAppWidePhaseLastMs } from "@/lib/runtime/samarket-runtime-debug";
import { SessionLostRedirect } from "@/components/auth/SessionLostRedirect";
import { AuthSessionBoundary } from "@/components/auth/AuthSessionBoundary";
import { DibaySignupGate } from "@/components/auth/DibaySignupGate";
import { LoginRequiredSheet } from "@/components/auth/LoginRequiredSheet";
import { PhoneVerificationRequiredSheet } from "@/components/auth/PhoneVerificationRequiredSheet";
import { MissingProfileInfoModal } from "@/components/profile/MissingProfileInfoModal";
import { ConditionalAppShell } from "@/components/layout/ConditionalAppShell";
import { OwnerHubBadgeRuntime } from "@/components/layout/OwnerHubBadgeRuntime";
import { MainTier1ChromeProvider } from "@/components/layout/MainTier1ChromeProvider";
import { MypageInfoHubPanelProvider } from "@/contexts/MypageInfoHubPanelContext";
import { CategoryListHeaderProvider } from "@/contexts/CategoryListHeaderContext";
import { FavoriteProvider } from "@/contexts/FavoriteContext";
import { RegionProvider } from "@/contexts/RegionContext";
import { WriteCategoryProvider } from "@/contexts/WriteCategoryContext";
import { NotificationSurfaceProvider } from "@/contexts/NotificationSurfaceContext";
import { DeferredTradePresenceActivityProvider } from "@/components/layout/DeferredTradePresenceActivityProvider";
import { MainAppHeaderStackWrap } from "@/components/layout/MainAppHeaderStackWrap";
import { PhilifeHeaderMessengerStackProvider } from "@/contexts/PhilifeHeaderMessengerStackContext";
import { TradeHeaderTradeHistoryStackProvider } from "@/contexts/TradeHeaderTradeHistoryStackContext";
import { PhilifeWriteSheetProvider } from "@/contexts/PhilifeWriteSheetContext";
import { TradeWriteSheetProvider } from "@/contexts/TradeWriteSheetContext";
import { TradeTabCategoriesServerPrime } from "@/components/layout/TradeTabCategoriesServerPrime";
import type { CategoryWithSettings } from "@/lib/categories/types";
import type { BottomNavItemConfig } from "@/lib/main-menu/bottom-nav-config";
import { LatestMenuNavigationProvider } from "@/contexts/LatestMenuNavigationContext";
import { MainBottomNavTabsProvider } from "@/contexts/MainBottomNavTabsContext";
import { DiBaYDevicePermissionOnboardingGate } from "@/components/permissions/DiBaYDevicePermissionOnboardingGate";
import { NotificationPermissionSyncHost } from "@/lib/permissions/permission-manager/notification-permission-sync-host";
import { PushRouteListener } from "@/components/push/PushRouteListener";
import { LaunchPushRoomPrefetch } from "@/components/push/LaunchPushRoomPrefetch";
import { FriendQrAppLinkListener } from "@/components/community-messenger/friend-qr/FriendQrAppLinkListener";
import { NotificationRouteReadSync } from "@/components/push/NotificationRouteReadSync";
import { registerGoogleNativeRecoverBootstrap } from "@/lib/auth/native/google-native-recover-bootstrap.client";
import { MAIN_SHELL_VIEWPORT_LOCK_CLASS } from "@/lib/layout/main-shell-viewport";
import { BottomNavBootIdlePrewarmHost } from "@/components/layout/BottomNavBootIdlePrewarmHost";

/** Provider 트리·순서 불변 — Philife 글쓰기 시트 UI만 별도 청크로 분리 (giant graph 완화). */
const PhilifeWriteBottomSheetLazy = dynamic(
  () =>
    import("@/components/philife/PhilifeWriteBottomSheet").then((mod) => mod.PhilifeWriteBottomSheet),
  /** 코드가 오는 동안 열림 상태면 시트 틀 + DIBAY 스피너(거래 글쓰기 D1 과 같은 방식) */
  { ssr: false, loading: () => <PhilifeWriteSheetLoadingFrame /> }
);

/** Provider 트리·순서 불변 — 거래 글쓰기 시트 UI만 별도 청크로 분리 (giant graph 완화). */
const TradeWriteBottomSheetLazy = dynamic(
  () =>
    import("@/components/trade/TradeWriteBottomSheet").then((mod) => mod.TradeWriteBottomSheet),
  /** D1: 코드가 오는 동안 열림 상태면 시트 틀을 바로 보여 준다 */
  { ssr: false, loading: () => <TradeWriteSheetLoadingFrame /> }
);
const TradeChatEntryCreatingOverlayLazy = dynamic(
  () =>
    import("@/components/chats/TradeChatEntryCreatingOverlay").then(
      (mod) => mod.TradeChatEntryCreatingOverlay
    ),
  { ssr: false }
);

/** Native push/badge — 메신저·전역 번들에서 분리 (async chunk). PushRouteListener 는 cold-start 수신 통화 라우트용 eager. */
const NativePushRegistrationLazy = dynamic(
  () => import("@/components/push/NativePushRegistration").then((mod) => mod.NativePushRegistration),
  { ssr: false }
);
const NativeBadgeSyncLazy = dynamic(
  () => import("@/components/push/NativeBadgeSync").then((mod) => mod.NativeBadgeSync),
  { ssr: false }
);
/** Android Play In-App Updates — Capacitor Android only; no-op on iOS/web. */
const AndroidPlayInAppUpdateHostLazy = dynamic(
  () =>
    import("@/components/platform/AndroidPlayInAppUpdateHost").then(
      (mod) => mod.AndroidPlayInAppUpdateHost
    ),
  { ssr: false }
);
/** iOS 앱 열 때 업데이트 안내 → App Store — Capacitor iOS only; no-op on Android/web. */
const IosAppStoreUpdateHostLazy = dynamic(
  () => import("@/components/platform/IosAppStoreUpdateHost").then((mod) => mod.IosAppStoreUpdateHost),
  { ssr: false }
);

/** 앱 스토어 리뷰 요청 — 앱을 연 날만 기기에 기록 (설치 앱·리뷰 플러그인 있을 때만, 서버 요청 없음). */
const AppReviewActiveDayHostLazy = dynamic(
  () => import("@/components/platform/AppReviewActiveDayHost").then((mod) => mod.AppReviewActiveDayHost),
  { ssr: false }
);

/** 앱 업데이트 v3 — 설치 버전 변경·Play 새 버전 알림 때만 서버에 1번 보고 (주기 확인 없음). */
const AppReleaseReporterLazy = dynamic(
  () => import("@/components/app-updates/AppReleaseReporter").then((mod) => mod.AppReleaseReporter),
  { ssr: false }
);

const MAIN_SHELL_VIEWPORT_LOCK_HTML_CLASS = "sam-main-shell-viewport-lock";

function AppWideRuntimePerfHooks() {
  const bootstrapRafRef = useRef<{ a: number; b: number }>({ a: 0, b: 0 });
  useEffect(() => {
    registerGoogleNativeRecoverBootstrap();
    bumpAppWidePerf("app_bootstrap_start");
    const t0 = performance.now();
    bootstrapRafRef.current.a = requestAnimationFrame(() => {
      bootstrapRafRef.current.b = requestAnimationFrame(() => {
        bumpAppWidePerf("app_bootstrap_success");
        recordAppWidePhaseLastMs("app_bootstrap_ms", Math.round(performance.now() - t0));
      });
    });
    return () => {
      cancelAnimationFrame(bootstrapRafRef.current.a);
      cancelAnimationFrame(bootstrapRafRef.current.b);
    };
  }, []);

  const pathname = usePathname() ?? "";
  const prevPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevPathRef.current !== null && prevPathRef.current !== pathname) {
      bumpAppWidePerf("route_reenter");
    }
    prevPathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const onVis = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState === "visible") {
        bumpAppWidePerf("visibility_resume");
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  return null;
}

function MainShellPushLayer({ children }: { children: ReactNode }) {
  return (
    <div data-main-shell-root className="flex min-h-0 min-w-0 w-full flex-1 flex-col">
      {children}
    </div>
  );
}

function MainAppConditionalShell({
  children,
  initialMainBottomNavItems,
}: {
  children: ReactNode;
  initialMainBottomNavItems: BottomNavItemConfig[] | null;
}) {
  return (
    <MainShellPushLayer>
      <div className={MAIN_SHELL_VIEWPORT_LOCK_CLASS}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <MainAppHeaderStackWrap>
            <ConditionalAppShell regionBarInLayout={true} initialMainBottomNavItems={initialMainBottomNavItems}>
              {children}
            </ConditionalAppShell>
          </MainAppHeaderStackWrap>
        </div>
      </div>
    </MainShellPushLayer>
  );
}

/**
 * Provider JSX 전용 — `MainAppProviders` 와 분리해 트리·순서를 한 파일에서 보존하고,
 * 이후 경로별 지연 로드·스플릿 시 경계를 잡기 쉽게 한다.
 *
 * 통화 표면(`CallProvider`)·수신 오버레이는 `ConditionalAppShell` 경로 게이트 안의
 * `CallIncomingChrome` 으로만 올린다. 알림/메신저 unread 브리지는 `MessagingGlobalChrome`.
 */
export function MainAppProviderTree({
  children,
  initialMainBottomNavItems = null,
  initialTradeTabCategories = null,
  layoutProfile = "full",
}: {
  children: ReactNode;
  initialMainBottomNavItems?: BottomNavItemConfig[] | null;
  initialTradeTabCategories?: CategoryWithSettings[] | null;
  /** `storesHub` — `/stores` 허브: trade 탭 프라임·presence·글쓰기/채팅 오버레이 청크 생략 */
  layoutProfile?: "full" | "storesHub";
}) {
  const storesHubLite = layoutProfile === "storesHub";
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add(MAIN_SHELL_VIEWPORT_LOCK_HTML_CLASS);
    return () => root.classList.remove(MAIN_SHELL_VIEWPORT_LOCK_HTML_CLASS);
  }, []);

  return (
    <RegionProvider>
      <MypageInfoHubPanelProvider>
        <LatestMenuNavigationProvider>
         <MainBottomNavTabsProvider initialTabs={initialMainBottomNavItems ?? null}>
          {!storesHubLite ? (
            <TradeTabCategoriesServerPrime initialCategories={initialTradeTabCategories ?? null} />
          ) : null}
          <AppWideRuntimePerfHooks />
          <BottomNavBootIdlePrewarmHost />
          <SessionLostRedirect />
          <DibaySignupGate />
          {/* 대표 주소 없는 로그인 회원 → 프로필 설정(주소)으로 유도 · 내정보 홈·주소/프로필 흐름 제외 (Owner 승인 2026-10-20) */}
          <MandatoryAddressGate />
          <OwnerHubBadgeRuntime />
          <LoginRequiredSheet />
          <PhoneVerificationRequiredSheet />
          <MissingProfileInfoModal />
          <DiBaYDevicePermissionOnboardingGate />
          <NotificationPermissionSyncHost />
          <NativePushRegistrationLazy />
          <PushRouteListener />
          <LaunchPushRoomPrefetch />
          <FriendQrAppLinkListener />
          <NotificationRouteReadSync />
          <NativeBadgeSyncLazy />
          <AndroidPlayInAppUpdateHostLazy />
          <IosAppStoreUpdateHostLazy />
          <AppReviewActiveDayHostLazy />
          <AppReleaseReporterLazy />
          <FavoriteProvider>
            <NotificationSurfaceProvider>
              <WriteCategoryProvider>
                <CategoryListHeaderProvider>
                  <StoreCommerceCartRuntimeBoundary>
                    <PhilifeWriteSheetProvider>
                      <TradeWriteSheetProvider>
                        <PhilifeHeaderMessengerStackProvider>
                          <TradeHeaderTradeHistoryStackProvider>
                            <MainTier1ChromeProvider>
                              {storesHubLite ? (
                                <MainAppConditionalShell initialMainBottomNavItems={initialMainBottomNavItems ?? null}>
                                  <AuthSessionBoundary>{children}</AuthSessionBoundary>
                                </MainAppConditionalShell>
                              ) : (
                                <DeferredTradePresenceActivityProvider>
                                  <MainAppConditionalShell
                                    initialMainBottomNavItems={initialMainBottomNavItems ?? null}
                                  >
                                    <AuthSessionBoundary>{children}</AuthSessionBoundary>
                                  </MainAppConditionalShell>
                                  <TradeChatEntryCreatingOverlayLazy />
                                  <PhilifeWriteBottomSheetLazy />
                                  <TradeWriteBottomSheetLazy />
                                </DeferredTradePresenceActivityProvider>
                              )}
                            </MainTier1ChromeProvider>
                          </TradeHeaderTradeHistoryStackProvider>
                        </PhilifeHeaderMessengerStackProvider>
                      </TradeWriteSheetProvider>
                    </PhilifeWriteSheetProvider>
                  </StoreCommerceCartRuntimeBoundary>
                </CategoryListHeaderProvider>
              </WriteCategoryProvider>
            </NotificationSurfaceProvider>
          </FavoriteProvider>
         </MainBottomNavTabsProvider>
        </LatestMenuNavigationProvider>
      </MypageInfoHubPanelProvider>
    </RegionProvider>
  );
}

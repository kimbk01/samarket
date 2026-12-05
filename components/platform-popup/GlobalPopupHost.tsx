"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isDibayHomePreviewFrame } from "@/lib/device/dibay-preview-device";
import { usePathname, useRouter } from "next/navigation";
import { newPlatformPopupExposureId } from "@/lib/platform-popup/popup-exposure-id";
import { DibayPopupAd } from "@/components/platform-popup/DibayPopupAd";
import { ensureClientInstanceId } from "@/lib/auth/client-instance-id";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { isAppShellReady, whenAppShellReady } from "@/lib/startup/startup-metrics";
import { isSupportModalOpen, subscribeSupportModalState } from "@/lib/support/support-modal-controller";
import { readNonAdOpenOverlayCount, subscribeOpenOverlays } from "@/lib/ui/open-overlay-registry";
import { useStoresHomeOverlayDeferUntilInput } from "@/lib/stores/use-stores-home-overlay-defer-until-input";
import {
  addPlatformPopupSessionBlockedCampaign,
  clearPlatformPopupSessionBlockedCampaigns,
  clearPlatformPopupSessionEndedSurfaces,
  decidePlatformPopupIdentity,
  getOrCreatePlatformPopupAppSessionId,
  isPlatformPopupSessionBlockedCampaign,
  isPlatformPopupSessionSurfaceEnded,
  listPlatformPopupSessionBlockedCampaigns,
  markPlatformPopupSessionSurfaceEnded,
} from "@/lib/platform-popup/popup-app-session";
import {
  notePromotionDeviceStateWrite,
  recordPromotionContentVisitClient,
} from "@/lib/platform-promotion-lifecycle/client-record-content-visit";
import {
  readPlatformPopupCallRuntimeSnapshot,
  subscribePlatformPopupCallRuntime,
} from "@/lib/platform-popup/popup-call-runtime";
import {
  getPlatformPopupCriticalRuntimeFlags,
  subscribePlatformPopupCriticalRuntimeFlags,
} from "@/lib/platform-popup/popup-critical-runtime-flags";
import {
  mayMountPlatformPopupPresentation,
  reducePlatformPopupHostState,
  type PlatformPopupHostState,
} from "@/lib/platform-popup/popup-host-machine";
import {
  isPopupRuntimeEligible,
  type PopupRuntimeContext,
} from "@/lib/platform-popup/popup-runtime-context";
import { resolveDibaySurface } from "@/lib/platform-popup/resolve-dibay-surface";
import { toResolveDibaySurfaceContext } from "@/lib/platform-popup/critical-ui-context";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import { canAcceptPlatformPopupWinner } from "@/lib/platform-popup/popup-stale-guard";
import type { PlatformPopupPresentationWinner } from "@/lib/platform-popup/popup-presentation-types";
import { recordPlatformPopupEvent } from "@/lib/platform-popup/record-popup-event-client";
import type { PlatformPopupSuppressionMode } from "@/lib/platform-popup/types";
import {
  fetchPlatformPopupResolveDeduped,
  prefetchPlatformPopupResolve,
} from "@/lib/platform-popup/fetch-platform-popup-resolve-client";
import { frequencyModeToDismissSuppressMode } from "@/lib/platform-popup/dismiss-ssot";
import { notifyDestinationOpenFailed, openDestination } from "@/lib/destination/open-destination";
import { parseDestinationHref } from "@/lib/destination/destination-contract";
import { waitPlatformPopupImageReady } from "@/lib/platform-popup/popup-image-ready";
import {
  readLaunchIntroOverlayActive,
  subscribeLaunchIntroOverlay,
} from "@/lib/platform-popup/popup-launch-intro-gate";
import {
  isAnyDibayPtrRefreshRunning,
  subscribeDibayPtrRefreshActivity,
} from "@/lib/ui/ptr/create-dibay-ptr-store";
import { notePtrRevealRoute } from "@/lib/platform-popup/ptr-reveal-client";

type ResolveWinner = PlatformPopupPresentationWinner;

const SSR_CALL_RUNTIME_SNAPSHOT = {
  incomingCall: false,
  activeCall: false,
  nativeCallTransition: false,
} as const;

function subscribeVisibility(onStore: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const handler = () => onStore();
  document.addEventListener("visibilitychange", handler);
  return () => document.removeEventListener("visibilitychange", handler);
}

function readForeground(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState === "visible";
}

function subscribeOrientation(onStore: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(orientation: landscape)");
  const handler = () => onStore();
  mq.addEventListener?.("change", handler);
  window.addEventListener("resize", handler);
  return () => {
    mq.removeEventListener?.("change", handler);
    window.removeEventListener("resize", handler);
  };
}

function readLandscape(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(orientation: landscape)").matches;
}

/** 빌드 전 감사 P5: 화면 짧은 변(CSS px) — 600 미만 = 휴대폰(가로 늘 보류) */
function readViewportShortSide(): number {
  if (typeof window === "undefined") return 0;
  return Math.min(window.innerWidth, window.innerHeight);
}

function validateWinnerHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) {
    return validatePlatformPopupCta({
      ctaType: "internal_page",
      ctaTarget: trimmed,
    }).ok;
  }
  return validatePlatformPopupCta({
    ctaType: "external_url",
    externalUrl: trimmed,
  }).ok;
}

/**
 * CUT 2 GlobalPopupHost — ONE mount in ConditionalAppShell (main) and AdminPlatformShell.
 * Same DibayPopupAd renderer. No Admin-only popup UI.
 */
/** 「후보 없음」이 아니라 잠깐 못 받은 것 — 진입 종료로 기록하지 않고 다음에 다시 조회한다 */
const PLATFORM_POPUP_RESOLVE_RETRYABLE_EMPTY_REASONS: ReadonlySet<string> = new Set([
  "service_unavailable",
  "policy_disabled",
]);

const noopSubscribe = () => () => {};
const readInHomePreviewFrame = () => isDibayHomePreviewFrame();

/**
 * 어드민 홈 미리보기 iframe 안에서는 광고 팝업을 띄우지 않는다 — 미리보기를 덮고, 노출·닫기 기록이 실제 광고 집계에 섞이므로
 * (Owner 2026-12-05 미리보기 결함). 그 밖의 모든 화면은 그대로.
 */
export function GlobalPopupHost() {
  const inPreview = useSyncExternalStore(noopSubscribe, readInHomePreviewFrame, () => false);
  if (inPreview) return null;
  return <GlobalPopupHostRuntime />;
}

function GlobalPopupHostRuntime() {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  /** 광고 감사 PT-01: 화면이 바뀌면 당김 후 광고 「기록 없이 닫기」 보류 해제 (PTR 없는 화면 이동 포함) */
  useEffect(() => {
    notePtrRevealRoute(pathname);
  }, [pathname]);
  const membership = useClientMembershipState("platform-popup-host");
  const criticalFlags = useSyncExternalStore(
    subscribePlatformPopupCriticalRuntimeFlags,
    getPlatformPopupCriticalRuntimeFlags,
    getPlatformPopupCriticalRuntimeFlags
  );
  const supportOpen = useSyncExternalStore(
    subscribeSupportModalState,
    isSupportModalOpen,
    () => false
  );
  /** G-8: 확인창·바텀시트 등 광고가 아닌 오버레이가 열려 있으면 critical dialog 로 보류 */
  const otherOverlayOpen =
    useSyncExternalStore(subscribeOpenOverlays, readNonAdOpenOverlayCount, () => 0) > 0;
  const isForeground = useSyncExternalStore(subscribeVisibility, readForeground, () => true);
  const isLandscape = useSyncExternalStore(subscribeOrientation, readLandscape, () => false);
  const viewportShortSide = useSyncExternalStore(subscribeOrientation, readViewportShortSide, () => 0);
  const call = useSyncExternalStore(
    subscribePlatformPopupCallRuntime,
    readPlatformPopupCallRuntimeSnapshot,
    () => SSR_CALL_RUNTIME_SNAPSHOT
  );

  const storesLcpDeferred = useStoresHomeOverlayDeferUntilInput();
  /** CX-01: 인트로 오버레이(showing·exiting)가 있으면 보류 — LaunchIntroRoot 신호를 읽기만 한다 */
  const launchIntroActive = useSyncExternalStore(
    subscribeLaunchIntroOverlay,
    readLaunchIntroOverlayActive,
    () => false
  );
  /** CX-05: 어느 화면이든 PTR 새로고침 진행 중이면 보류 */
  const ptrRefreshing = useSyncExternalStore(
    subscribeDibayPtrRefreshActivity,
    isAnyDibayPtrRefreshRunning,
    () => false
  );
  const [shellReady, setShellReady] = useState(() => isAppShellReady());
  /** 재감사: 어드민 「가로 화면에서도 보이기」 — 조회 응답 값(없으면 기본 허용). 화면을 돌렸을 때도 같은 판단 */
  const [allowLandscape, setAllowLandscape] = useState<boolean | undefined>(undefined);
  const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");

  useEffect(() => {
    if (shellReady) return;
    if (isAdminPath) {
      setShellReady(true);
      return;
    }
    return whenAppShellReady(() => setShellReady(true));
  }, [shellReady, isAdminPath]);

  const authReady = membership.status !== "checking";
  const userId = membership.status === "member" ? membership.profile.id : null;

  const appSessionId = useMemo(() => getOrCreatePlatformPopupAppSessionId(), []);
  const deviceKey = useMemo(() => {
    if (typeof window === "undefined") return "ssr";
    return ensureClientInstanceId();
  }, []);

  const runtimeCtx: PopupRuntimeContext = useMemo(() => {
    const criticalUi = {
      callIncoming: call.incomingCall,
      callActive: call.activeCall,
      nativeCallTransition: call.nativeCallTransition,
      paymentCritical: criticalFlags.paymentCritical,
      orderSubmitCritical: criticalFlags.orderSubmitCritical,
      orderConfirmationCritical: criticalFlags.orderConfirmationCritical,
      giftTransferCritical: criticalFlags.giftTransferCritical,
      authRestoreCritical: !authReady || criticalFlags.authRestoreGate,
      permissionOnboardingCritical: criticalFlags.permissionGate,
      addressGateCritical: criticalFlags.addressGate,
      criticalDialogOpen: criticalFlags.criticalDialog || supportOpen || otherOverlayOpen,
    };
    const surface = resolveDibaySurface(pathname, toResolveDibaySurfaceContext(criticalUi));
    return {
      pathname,
      surface,
      authReady,
      userId,
      isAppForeground: isForeground,
      isLandscape,
      allowLandscape,
      viewportShortSide: viewportShortSide > 0 ? viewportShortSide : null,
      incomingCall: call.incomingCall,
      activeCall: call.activeCall,
      nativeCallTransition: call.nativeCallTransition,
      paymentCritical: criticalFlags.paymentCritical,
      orderSubmitCritical: criticalFlags.orderSubmitCritical,
      orderConfirmationCritical: criticalFlags.orderConfirmationCritical,
      giftTransferCritical: criticalFlags.giftTransferCritical,
      authRestoreGate: !authReady || criticalFlags.authRestoreGate,
      permissionGate: criticalFlags.permissionGate,
      addressGate: criticalFlags.addressGate,
      criticalDialog: criticalFlags.criticalDialog || supportOpen || otherOverlayOpen,
      startupDeferred: isAdminPath ? false : !shellReady,
      storesLcpDeferred: isAdminPath ? false : storesLcpDeferred,
      launchIntroActive,
      ptrRefreshing,
      appSessionId,
    };
  }, [
    pathname,
    authReady,
    userId,
    isForeground,
    isLandscape,
    allowLandscape,
    viewportShortSide,
    call.incomingCall,
    call.activeCall,
    call.nativeCallTransition,
    criticalFlags,
    supportOpen,
    otherOverlayOpen,
    shellReady,
    isAdminPath,
    storesLcpDeferred,
    launchIntroActive,
    ptrRefreshing,
    appSessionId,
  ]);

  const eligible = isPopupRuntimeEligible(runtimeCtx);

  const [hostState, setHostState] = useState<PlatformPopupHostState>("IDLE");
  const [winner, setWinner] = useState<ResolveWinner | null>(null);
  const [exposureId, setExposureId] = useState<string | null>(null);
  /**
   * 진입 감사 PO-2 (2026-11-17) — 같은 진입의 남은 대기열(서버가 어드민 「진입당 최대 개수」만큼 순서대로 준다).
   * 닫기·자동 닫힘 뒤 연속 노출 잠금보다 먼저 다음 칸을 보인다. CTA 로 이동하면 버린다(사용자가 떠남).
   */
  const queueRestRef = useRef<ResolveWinner[]>([]);
  /** 지금 보이는(준비 중) 칸이 대기열 몇 번째인가 — 0 = 조회 1위 */
  const queueIndexRef = useRef(0);
  const generationRef = useRef(0);
  const identityRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** After dismiss/suppress: block immediate next-campaign chain until surface changes. */
  const chainLockSurfaceRef = useRef<string | null>(null);
  const runtimeCtxRef = useRef(runtimeCtx);
  runtimeCtxRef.current = runtimeCtx;
  const winnerRef = useRef(winner);
  winnerRef.current = winner;
  const hostStateRef = useRef(hostState);
  hostStateRef.current = hostState;
  const exposureIdRef = useRef(exposureId);
  exposureIdRef.current = exposureId;
  /** 빌드 전 감사 P1·P6: 노출 기록(impression)을 보낸 노출 id — 「이미 보였다」 판정 */
  const impressionExposureRef = useRef<string | null>(null);
  /**
   * 1회 1팝업 (Owner 2026-12-01 「팝업이 깜박이면서 2번 뜸」 · 광고 감사 2026-12-01 §1):
   * 노출로 기록된 팝업이 잠깐 막힘(권한 확인·광고 아닌 시트·앱 뒤로)으로 가려지면 지우지 않고 이 노출을 들고 있다가,
   * 조건이 돌아오면 **같은 팝업·같은 노출 id** 로 다시 보인다. 예전에는 지우고 다시 조회해 서버 「덜 본 것 먼저」로 다른 팝업이 떴다.
   */
  const heldRef = useRef<{ winner: ResolveWinner; exposureId: string } | null>(null);
  /** 자동 닫힘 남은 시간(노출 id 별) — 가려졌다 다시 보여도 처음부터 다시 세지 않는다(보인 시간만 센다) */
  const autoDismissRemainRef = useRef<{ exposureId: string; remainMs: number } | null>(null);
  /**
   * 연속 노출 잠금은 **경로 기준 화면**으로만 푼다. 확인창·통화 등으로 surface 가 잠깐
   * ORDER_CRITICAL/CALL 로 바뀌었다 돌아와도 잠금이 풀리지 않게 한다 (G-8 과 함께 정정).
   */
  const navSurface = useMemo(() => resolveDibaySurface(pathname), [pathname]);
  const navSurfaceRef = useRef(navSurface);
  navSurfaceRef.current = navSurface;

  /**
   * 진입 감사 PO-6 (2026-11-17) — 인트로가 도는 동안 팝업 조회·소재 내려받기를 미리 한다(인트로 시간을 준비에 씀).
   * 노출 판정은 그대로 — 인트로가 끝나고 조건이 맞을 때 본 조회가 이 결과를 1회 받아 쓴다.
   */
  const prefetchedRef = useRef(false);
  useEffect(() => {
    if (!launchIntroActive || prefetchedRef.current || isAdminPath) return;
    if (typeof window === "undefined") return;
    prefetchedRef.current = true;
    prefetchPlatformPopupResolve({
      pathname,
      sessionKey: appSessionId,
      deviceKey,
      landscape: isLandscape,
      excludeCampaignIds: listPlatformPopupSessionBlockedCampaigns(),
      preloadImage: (url) => {
        const img = new Image();
        img.decoding = "async";
        img.src = url;
      },
    });
  }, [launchIntroActive, isAdminPath, pathname, appSessionId, deviceKey, isLandscape]);

  // Auth identity isolation
  useEffect(() => {
    /**
     * 광고 최종 점검 P2: 로그인 확인 중(`checking`)은 판정하지 않는다 — 예전에는 새로고침 직후 확인 중을 `anon:` 으로
     * 잡았다가 회원으로 확인되면 계정 변경으로 보고 × 로 닫은 기록(sessionStorage, 계약 §6 「같은 앱 실행」)을 지웠다.
     */
    const decision = decidePlatformPopupIdentity({
      previous: identityRef.current,
      authReady,
      userId,
      deviceKey,
    });
    identityRef.current = decision.identity;
    if (decision.changed) {
      abortRef.current?.abort();
      chainLockSurfaceRef.current = null;
      queueRestRef.current = [];
      heldRef.current = null;
      // 손님 → 같은 기기 로그인은 이번 실행에 닫은 기록을 유지(계약 충돌 1 · Owner 「× 하면 하루 안 뜸」)
      if (decision.resetSessionCloses) {
        clearPlatformPopupSessionBlockedCampaigns();
        clearPlatformPopupSessionEndedSurfaces();
      }
      setWinner(null);
      generationRef.current += 1;
      setHostState((s) => reducePlatformPopupHostState(s, { type: "INVALIDATE" }));
    }
  }, [authReady, userId, deviceKey]);

  // Background / landscape / critical → invalidate visible or defer
  useEffect(() => {
    if (eligible) {
      setHostState((s) => {
        if (s === "DEFERRED" || s === "INVALIDATED") {
          return reducePlatformPopupHostState(s, { type: "ELIGIBLE" });
        }
        return s;
      });
      return;
    }
    abortRef.current?.abort();
    const shownWinner = winnerRef.current;
    const shownExposure = exposureIdRef.current;
    if (
      hostStateRef.current === "VISIBLE" &&
      shownWinner &&
      shownWinner.presentationType !== "tooltip" &&
      shownExposure != null
    ) {
      // 팝업 영역(winner.surface) 기준 — 가려지는 순간의 경로 영역이 아니다(재감사: 알림 탭·대화방 이동과 같은 렌더에 가려지는 경우)
      if (navSurfaceRef.current === shownWinner.surface) {
        heldRef.current = { winner: shownWinner, exposureId: shownExposure };
        setHostState((s) => reducePlatformPopupHostState(s, { type: "INVALIDATE" }));
        return;
      }
      // 팝업이 떠 있는 채 다른 영역으로 옮겨졌다 — 팝업 영역의 진입은 이 팝업으로 끝(돌아와도 다른 팝업을 띄우지 않는다)
      addPlatformPopupSessionBlockedCampaign(shownWinner.campaignId);
      markPlatformPopupSessionSurfaceEnded(shownWinner.surface);
    }
    queueRestRef.current = [];
    /**
     * 빌드 전 감사 P2 (2026-11-17): 보이던 말풍선이 「노출 불가」(당겨서 새로고침 등)로 지워지면 이번 실행 동안 막는다 —
     * 예전에는 다시 조회해 같은 말풍선을 다시 노출로 셌다(진입당 최대 개수도 넘김). 화면을 막는 팝업은 그대로.
     */
    if (hostStateRef.current === "VISIBLE" && winnerRef.current?.presentationType === "tooltip") {
      addPlatformPopupSessionBlockedCampaign(winnerRef.current.campaignId);
      // 1회 1팝업(2026-12-01): 노출로 기록된 말풍선이면 이 화면의 진입도 끝 — 다시 조회해 다음 팝업을 띄우지 않는다
      if (exposureIdRef.current != null && impressionExposureRef.current === exposureIdRef.current) {
        markPlatformPopupSessionSurfaceEnded(winnerRef.current.surface);
      }
    }
    setHostState((s) => {
      if (s === "VISIBLE" || s === "READY" || s === "RESOLVING") {
        setWinner(null);
        return reducePlatformPopupHostState(s, { type: "INVALIDATE" });
      }
      // EMPTY 는 같은 경로에서 이미 「띄울 것 없음」 — 확인창이 열렸다 닫혀도 다시 조회하지 않는다 (G-8)
      if (s === "DISMISSED" || s === "SUPPRESSED" || s === "EMPTY") return s;
      return reducePlatformPopupHostState(s, { type: "DEFER" });
    });
  }, [eligible]);

  // Clear dismiss chain lock / empty settle only after leaving the surface where exposure ended
  useEffect(() => {
    // 가려진 동안 다른 영역으로 갔다 — 그 영역 진입은 이 노출로 끝(노출만으로는 빈도 숨김을 저장하지 않는다 · 마스터 §4-1)
    const held = heldRef.current;
    if (held && held.winner.surface !== navSurface) {
      heldRef.current = null;
      queueRestRef.current = [];
      addPlatformPopupSessionBlockedCampaign(held.winner.campaignId);
      markPlatformPopupSessionSurfaceEnded(held.winner.surface);
      setWinner(null);
      setExposureId(null);
    }
    if (
      chainLockSurfaceRef.current != null &&
      chainLockSurfaceRef.current !== navSurface
    ) {
      chainLockSurfaceRef.current = null;
      setHostState((s) =>
        s === "DISMISSED" || s === "SUPPRESSED"
          ? reducePlatformPopupHostState(s, { type: "RESET" })
          : s
      );
    }
  }, [navSurface]);

  // EMPTY is settled for this pathname/surface/user — reopen only when identity changes
  useEffect(() => {
    setHostState((s) =>
      s === "EMPTY" ? reducePlatformPopupHostState(s, { type: "RESET" }) : s
    );
  }, [runtimeCtx.pathname, navSurface, userId]);

  /**
   * 재감사 S-1 (P-a): 소재 이미지가 깨진 캠페인 — 이번 앱 실행 동안 resolve 에서 제외한다(다음 순위로 넘어감).
   * 예전에는 오류 → 무효 → 같은 1위 다시 조회 → 또 오류로 요청이 끝없이 반복됐다.
   */
  const brokenCreativeCampaignIdsRef = useRef<Set<string>>(new Set());

  /** @returns 받아들였으면 true (거부 = 이 경로에서 띄울 것 없음으로 정리) */
  const acceptWinner = useCallback(
    (candidate: ResolveWinner, generation: number, surfaceAtStart: string): boolean => {
      const ctx = runtimeCtxRef.current;
      if (
        !canAcceptPlatformPopupWinner({
          requestGeneration: generation,
          currentGeneration: generationRef.current,
          surfaceAtRequest: surfaceAtStart,
          winnerSurface: candidate.surface,
          runtime: ctx,
          chainLockSurface: chainLockSurfaceRef.current,
        })
      ) {
        return false;
      }
      if (!validateWinnerHref(candidate.cta.href)) return false;
      setWinner(candidate);
      setHostState((s) => reducePlatformPopupHostState(s, { type: "RESOLVE_WINNER" }));
      return true;
    },
    []
  );

  // Resolve on eligible transitions — event/state driven, no campaign polling loop
  useEffect(() => {
    if (!eligible) return;
    if (hostState === "VISIBLE" || hostState === "READY" || hostState === "RESOLVING") return;
    if (hostState === "DISMISSED" || hostState === "SUPPRESSED" || hostState === "EMPTY") return;
    if (chainLockSurfaceRef.current === runtimeCtx.surface) return;
    // 계약 PO-2: 이 앱 실행에서 이 화면의 진입 대기열이 이미 끝났다 — 화면을 다녀와도 다시 조회하지 않는다(1회 진입 = N개)
    if (isPlatformPopupSessionSurfaceEnded(navSurfaceRef.current)) return;
    const held = heldRef.current;
    if (held && held.winner.surface === navSurfaceRef.current) {
      // 화면에 떠 있던 것과 같은 상태로 되돌린다 — 계약 §5 「사용자가 닫거나 버튼을 누를 때까지 남는다」
      heldRef.current = null;
      setWinner(held.winner);
      setExposureId(held.exposureId);
      setHostState((s) => reducePlatformPopupHostState(s, { type: "RESUME_HELD" }));
      return;
    }

    const generation = ++generationRef.current;
    const surfaceAtStart = runtimeCtx.surface;
    const pathnameAtStart = runtimeCtx.pathname;
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setHostState((s) => reducePlatformPopupHostState(s, { type: "RESOLVE_START" }));

    void fetchPlatformPopupResolveDeduped({
      pathname: pathnameAtStart,
      sessionKey: appSessionId,
      deviceKey,
      generation: String(generation),
      signal: controller.signal,
      excludeCampaignIds: [
        ...listPlatformPopupSessionBlockedCampaigns(),
        ...brokenCreativeCampaignIdsRef.current,
      ],
      landscape: runtimeCtx.isLandscape,
    })
      .then(({ status, json, fromPrefetch }) => {
        // Hard contract: API must never claim impression
        if (json.impression) return;
        if (typeof (json as { allowLandscape?: unknown }).allowLandscape === "boolean") {
          setAllowLandscape((json as { allowLandscape: boolean }).allowLandscape);
        }
        if (generation !== generationRef.current) return;
        /**
         * 빌드 전 감사 P5 / PO-4: 가로 금지 응답 = 「보류」 — 위에서 받은 `allowLandscape=false` 로 가로에서는 조건 불가가 되고,
         * 세로로 돌리면 조건이 맞아 다시 조회한다(예전: 「띄울 것 없음」으로 끝나 화면을 옮기기 전까지 조회 안 함).
         */
        if ((json as { reason?: unknown }).reason === "policy_landscape_off") {
          setAllowLandscape(false);
          setWinner(null);
          setHostState((s) => (s === "RESOLVING" ? reducePlatformPopupHostState(s, { type: "DEFER" }) : s));
          return;
        }
        /**
         * 재감사 S-1 (P-b): 응답을 버릴 때도 RESOLVING 에 머물지 않는다 — 예전에는 조회 중 화면을 옮기면
         * RESOLVING 이 남아 그 실행 동안 팝업이 다시 조회되지 않았다. 화면이 바뀌었거나 조건이 안 맞으면 무효로 돌려
         * 지금 화면 기준으로 다시 판단하게 한다(조건이 안 맞으면 조회 effect 가 실행되지 않음).
         */
        if (runtimeCtxRef.current.surface !== surfaceAtStart || !isPopupRuntimeEligible(runtimeCtxRef.current)) {
          setWinner(null);
          setHostState((s) => (s === "RESOLVING" ? reducePlatformPopupHostState(s, { type: "INVALIDATE" }) : s));
          return;
        }
        const winnerId = json.winner ? (json.winner as ResolveWinner).campaignId : "";
        if (
          !json.winner ||
          isPlatformPopupSessionBlockedCampaign(winnerId) ||
          brokenCreativeCampaignIdsRef.current.has(winnerId)
        ) {
          setWinner(null);
          // 1회 1팝업(2026-12-01): 이 앱 실행에서 이 화면은 띄울 것이 없다 — 화면을 다녀와도 다시 조회하지 않는다(요청 예산).
          // 정상 응답의 「후보 없음」만 — 서버 오류·일시 장애·전체 스위치 꺼짐·인트로 미리 받기 결과는 기록하지 않는다(재감사)
          if (
            status === 200 &&
            (json as { ok?: unknown }).ok === true &&
            !fromPrefetch &&
            !PLATFORM_POPUP_RESOLVE_RETRYABLE_EMPTY_REASONS.has(String((json as { reason?: unknown }).reason ?? ""))
          ) {
            markPlatformPopupSessionSurfaceEnded(surfaceAtStart);
          }
          setHostState((s) => reducePlatformPopupHostState(s, { type: "RESOLVE_EMPTY" }));
          return;
        }
        // 받아들일 수 없는 1위(영역 불일치·연속 잠금·잘못된 CTA 주소) = 이 경로에서 띄울 것 없음 (같은 입력 재조회 반복 방지)
        if (!acceptWinner(json.winner as ResolveWinner, generation, surfaceAtStart)) {
          queueRestRef.current = [];
          setWinner(null);
          setHostState((s) => (s === "RESOLVING" ? reducePlatformPopupHostState(s, { type: "RESOLVE_EMPTY" }) : s));
          return;
        }
        // 진입 대기열 나머지 — 첫 칸(winner)은 이미 받았다. 예전 서버(queue 없음)면 빈 대기열.
        const rest = Array.isArray(json.queue) ? (json.queue as ResolveWinner[]).slice(1) : [];
        queueIndexRef.current = 0;
        queueRestRef.current = rest.filter(
          (w) => w && w.campaignId !== winnerId && w.surface === surfaceAtStart && validateWinnerHref(w.cta?.href ?? "")
        );
      })
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === "AbortError") return;
        if (generation !== generationRef.current) return;
        setWinner(null);
        setHostState((s) => reducePlatformPopupHostState(s, { type: "RESOLVE_EMPTY" }));
      });

    // Do not abort on IDLE→RESOLVING re-run — generation + surface guards handle staleness.
  }, [
    eligible,
    hostState,
    runtimeCtx.pathname,
    runtimeCtx.surface,
    runtimeCtx.userId,
    runtimeCtx.isLandscape,
    appSessionId,
    deviceKey,
    acceptWinner,
  ]);

  // Promote READY → VISIBLE only when still eligible (presentation shell boundary)
  // D-27: 소재 이미지 디코드가 끝난 뒤에만 틀을 보인다. 실패 = 깨진 소재(이번 실행 제외), 3초 넘김 = 이번 앱 실행 건너뜀.
  useEffect(() => {
    if (hostState !== "READY" || !winner) return;
    if (!eligible) return;
    let cancelled = false;
    const campaignId = winner.campaignId;
    void waitPlatformPopupImageReady(winner.creative.imageUrl).then((result) => {
      if (cancelled) return;
      if (result === "ready") {
        // D-13: 노출 1회 = 겹치지 않는 노출 id 1개 (impression·click·landing·dismiss 가 같은 값을 쓴다)
        setExposureId(newPlatformPopupExposureId());
        setHostState((s) => reducePlatformPopupHostState(s, { type: "SHOW" }));
        return;
      }
      if (result === "failed") brokenCreativeCampaignIdsRef.current.add(campaignId);
      else addPlatformPopupSessionBlockedCampaign(campaignId);
      skipCurrentRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, [hostState, winner, eligible]);

  /**
   * 재감사 (2026-11-17): 지금 칸을 못 보이면(그림 실패·말풍선 자리 없음·데이터 빈칸) 같은 진입 대기열의 다음 칸으로.
   * 다음 칸이 없고 대기열 중간이었으면 연속 노출 잠금(다시 조회해 진입당 개수를 넘기지 않게).
   * 1위 칸이고 남은 칸도 없으면 예전처럼 다시 조회(실패 캠페인은 제외 목록에 있음) — 단 1위 칸이 이미 노출로 기록됐으면 잠금(P6).
   */
  const skipCurrent = useCallback(() => {
    // 빌드 전 감사 P6: 지금 칸이 이미 노출로 기록됐는가(자리를 잃은 말풍선 등) — 그러면 다시 조회하지 않는다
    const currentShown = exposureIdRef.current != null && impressionExposureRef.current === exposureIdRef.current;
    const next = queueRestRef.current.find(
      (w) => !isPlatformPopupSessionBlockedCampaign(w.campaignId) && !brokenCreativeCampaignIdsRef.current.has(w.campaignId)
    );
    generationRef.current += 1;
    abortRef.current?.abort();
    setExposureId(null);
    if (next && isPopupRuntimeEligible(runtimeCtxRef.current)) {
      queueRestRef.current = queueRestRef.current.slice(queueRestRef.current.indexOf(next) + 1);
      queueIndexRef.current += 1;
      setWinner(next);
      setHostState((s) =>
        s === "READY" ? s : reducePlatformPopupHostState(s === "VISIBLE" ? s : "VISIBLE", { type: "QUEUE_NEXT" })
      );
      return;
    }
    const midQueue = queueIndexRef.current > 0;
    const skippedSurface = winnerRef.current?.surface ?? navSurfaceRef.current;
    queueRestRef.current = [];
    setWinner(null);
    // P6: 노출된 첫 칸이 빠졌을 때도 이 화면 잠금 — 새 대기열을 다시 받아 진입당 개수를 넘기지 않게
    if (midQueue || currentShown) {
      chainLockSurfaceRef.current = navSurfaceRef.current;
      // 진입 끝은 팝업 영역 기준(× 와 같은 규칙) — 팝업이 다른 영역으로 옮겨진 뒤 그림이 깨져도 원래 영역 진입을 끝낸다
      markPlatformPopupSessionSurfaceEnded(skippedSurface);
      setHostState((s) => reducePlatformPopupHostState(s, { type: "DISMISS" }));
      return;
    }
    setHostState((s) => reducePlatformPopupHostState(s, { type: "INVALIDATE" }));
  }, []);
  const skipCurrentRef = useRef(skipCurrent);
  skipCurrentRef.current = skipCurrent;


  /**
   * 노출을 끝낸다. `persist` 일 때만 서버 숨김 행을 저장한다:
   * - PU-31 · D-21 ①: CLOSE(× · close_only) 는 효과가 없는 닫기라 **요청 0** (DB 행 없음 · 세션 숨김만)
   * - F-1 (DISMISS_SSOT · 2026-11-04): CTA 로 끝난 노출도 × 와 같은 빈도 숨김 행을 저장한다(`persist: true`).
   *   분석 기록은 click → landing 만 — CTA 경로는 `recordAnalytics: false` 로 suppress 분석 기록을 보내지 않는다(PU-30).
   */
  /** 빈도 숨김 행 저장(서버) — × · CTA · 자동 닫힘 · 노출된 말풍선 화면 이동(P1) 공용. CLOSE 는 저장 없음 */
  const persistSuppression = useCallback(
    async (target: ResolveWinner, mode: PlatformPopupSuppressionMode) => {
      if (mode === "CLOSE") return;
      /** 손님 → 회원 정리가 이 기록을 다음 로그인에 옮기도록 기기 기록 순번을 올린다 */
      notePromotionDeviceStateWrite();
      // 기록 실패(429 요청 제한 포함)는 화면 동작에 영향 없음 — 이미 닫혔고 세션 숨김은 메모리에 있다
      const res = await fetch("/api/platform-popup/suppress", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaignId: target.campaignId,
          mode,
          sessionKey: appSessionId,
          deviceKey,
          durationSeconds: mode === "DURATION" ? target.suppressionDurationSeconds : undefined,
          // D-2: CAMPAIGN 숨김 = 본 판(소재 + 목적지) 기준 — 이미지·목적지를 바꾸면 다시 노출 (서버 후보 revision)
          campaignRevision: mode === "CAMPAIGN" ? target.revision ?? target.creativeId : undefined,
        }),
      }).catch(() => null);
      if (res && !res.ok) {
        console.error("[GlobalPopupHost] suppress_write_failed", res.status);
      }
    },
    [appSessionId, deviceKey]
  );

  const suppress = useCallback(
    async (
      mode: PlatformPopupSuppressionMode,
      opts: { persist: boolean; recordAnalytics?: boolean; advanceQueue?: boolean; autoDismissed?: boolean } = {
        persist: true,
        recordAnalytics: true,
        advanceQueue: true,
      }
    ) => {
      if (!winner) return;
      const campaignId = winner.campaignId;
      const creativeId = winner.creativeId;
      const surfaceAtDismiss = navSurfaceRef.current;
      const currentExposure = exposureId;
      // 진입 감사 PO-2: 같은 진입 대기열에 다음 칸이 있으면(이동하지 않은 닫기만) 연속 잠금 전에 그것을 보인다
      const next = opts.advanceQueue
        ? queueRestRef.current.find((w) => !isPlatformPopupSessionBlockedCampaign(w.campaignId))
        : undefined;
      queueRestRef.current = next ? queueRestRef.current.slice(queueRestRef.current.indexOf(next) + 1) : [];
      generationRef.current += 1;
      abortRef.current?.abort();
      if (next && runtimeCtxRef.current.surface === surfaceAtDismiss && isPopupRuntimeEligible(runtimeCtxRef.current)) {
        queueIndexRef.current += 1;
        setWinner(next);
        setExposureId(null);
        setHostState((s) => reducePlatformPopupHostState(s, { type: "QUEUE_NEXT" }));
      } else {
        queueRestRef.current = [];
        chainLockSurfaceRef.current = surfaceAtDismiss;
        // 진입 끝은 팝업 영역 기준 — 팝업이 떠 있는 채 다른 영역(알림 탭 등)으로 옮겨진 뒤 닫아도 원래 영역에 돌아가 다른 팝업이 뜨지 않게.
        // 지금 영역은 연속 잠금만(바로 이어 띄우기 금지 · 계약 §6) — 그 영역의 첫 진입 팝업은 다음 진입 때 그대로.
        markPlatformPopupSessionSurfaceEnded(winner.surface);
        setWinner(null);
        setExposureId(null);
        setHostState((s) =>
          reducePlatformPopupHostState(s, {
            type: mode === "CLOSE" ? "DISMISS" : "SUPPRESS",
          })
        );
      }

      if (!opts.persist || mode === "CLOSE") return;

      if (currentExposure && opts.recordAnalytics !== false) {
        void recordPlatformPopupEvent({
          campaignId,
          creativeId,
          surface: winner.surface,
          eventType: "suppress",
          source: "dismiss_handler",
          exposureId: currentExposure,
          deviceKey,
          meta: opts.autoDismissed ? { mode, reason: "auto" } : { mode },
        });
      }

      await persistSuppression(winner, mode);
    },
    [winner, deviceKey, exposureId, persistSuppression]
  );

  const handleClose = useCallback(() => {
    if (!winner) {
      void suppress("CLOSE");
      return;
    }
    /**
     * X / ESC / backdrop → frequency policy suppress (Owner FINAL) + 광고 감사 G-6: 이 앱 실행 동안 재노출 금지
     * (계약 §6 연속 노출 금지 · Google Play 「전면 광고 반복 노출」 금지 · Owner 「권장안대로 진행」 2026-11-03).
     * DB 숨김 행은 쓰지 않아 `close_only` 「빈도 숨김 없음」은 유지 — 앱을 새로 켜면 다시 뜬다.
     */
    addPlatformPopupSessionBlockedCampaign(winner.campaignId);
    void suppress(frequencyModeToDismissSuppressMode(winner.frequencyMode));
  }, [suppress, winner]);

  /**
   * 진입 감사 PO-2 (2026-11-17 · 배민 실측: 손대지 않은 중앙 팝업이 약 10초 뒤 사라짐 — 방식은 NOT_PROVEN).
   * 어드민이 정한 초가 지나면 × 와 같은 닫기(세션 숨김 + 빈도 숨김) — 분석 기록에 자동 닫힘 표시. 0·없음 = 자동 닫힘 없음.
   */
  useEffect(() => {
    if (hostState !== "VISIBLE" || !winner || !exposureId) return;
    const sec = winner.autoDismissSeconds ?? null;
    if (!sec || sec <= 0) return;
    const campaignId = winner.campaignId;
    const mode = frequencyModeToDismissSuppressMode(winner.frequencyMode);
    const saved = autoDismissRemainRef.current;
    const remainMs = saved && saved.exposureId === exposureId ? saved.remainMs : sec * 1000;
    const startedAt = Date.now();
    const t = window.setTimeout(() => {
      autoDismissRemainRef.current = null;
      addPlatformPopupSessionBlockedCampaign(campaignId);
      void suppress(mode, { persist: true, recordAnalytics: true, advanceQueue: true, autoDismissed: true });
    }, remainMs);
    return () => {
      window.clearTimeout(t);
      autoDismissRemainRef.current = { exposureId, remainMs: Math.max(0, remainMs - (Date.now() - startedAt)) };
    };
  }, [hostState, winner, exposureId, suppress]);

  const handleSuppress = useCallback(
    (mode: PlatformPopupSuppressionMode) => {
      void suppress(mode);
    },
    [suppress]
  );

  /** 노출 1회당 CTA 처리 1회 — 연타로 click·landing 이 두 번 기록되지 않게(PTR R-1 과 같은 장치) */
  const ctaHandledExposureRef = useRef<string | null>(null);
  const handleCta = useCallback((hrefOverride?: string) => {
    if (!winner || !exposureId) return;
    if (ctaHandledExposureRef.current === exposureId) return;
    // 진입 감사 PO-3: 목록 시트의 매장 칸 = 서버가 만든 매장 주소(같은 click·landing·숨김 경로)
    const href = (typeof hrefOverride === "string" && hrefOverride.trim() ? hrefOverride : winner.cta.href).trim();
    if (!validateWinnerHref(href)) {
      // DS-9: 무반응 금지 — 팝업은 그대로 두고 안내
      notifyDestinationOpenFailed();
      return;
    }
    ctaHandledExposureRef.current = exposureId;

    // 광고 감사(범위 밖 발견 · 4단계): landing 기록은 click 기록이 끝난 뒤 — 같은 노출에서 순서가 뒤바뀌지 않게(PTR R-2 와 같음)
    const clickRecorded = recordPlatformPopupEvent({
      campaignId: winner.campaignId,
      creativeId: winner.creativeId,
      surface: winner.surface,
      eventType: "click",
      source: "click_handler",
      exposureId,
      deviceKey,
    }).catch(() => {});

    // CTA lifecycle: navigate then end exposure (re-entry prevention = session block + frequency suppress row).
    // Analytics: click → landing only (no dismiss·suppress analytics rows · PU-30).
    // Cross-channel: same-Event content visit (session) — covers multi-campaign + close_only.
    // F-1 (DISMISS_SSOT): CTA 로 이동하면 × 와 같은 빈도 숨김 행을 서버에 저장한다 — 분석 기록(suppress 이벤트)만 생략.
    const dismissAfterCta = () => {
      void suppress(frequencyModeToDismissSuppressMode(winner.frequencyMode), {
        persist: true,
        recordAnalytics: false,
        advanceQueue: false,
      });
    };

    const parsed = parseDestinationHref(href);
    if (!parsed.ok) {
      // 재감사: 이동 못 하면 잠그지 않는다 — 팝업이 남은 채 CTA 가 다시 눌리지 않던 문제 · DS-9 안내
      ctaHandledExposureRef.current = null;
      notifyDestinationOpenFailed();
      return;
    }
    if (parsed.ref.kind !== "external_url") {
      recordPromotionContentVisitClient({ hrefOrEventId: href, sourceChannel: "POPUP" });
    }
    // EVT-04: internal / event → app router; external → in-app browser (never the app WebView).
    const opened = openDestination(parsed.ref, router);
    if (!opened) ctaHandledExposureRef.current = null;
    void clickRecorded.then(() =>
      recordPlatformPopupEvent({
        campaignId: winner.campaignId,
        creativeId: winner.creativeId,
        surface: winner.surface,
        eventType: opened ? "landing_success" : "landing_failure",
        source: "click_handler",
        exposureId,
        deviceKey,
        meta: { href },
      }).catch(() => {})
    );
    if (opened) {
      addPlatformPopupSessionBlockedCampaign(winner.campaignId);
      // 1회 1팝업(Owner 2026-12-01 「팝업 선택시 … 다음 팝업이 또 뜨는 결함」): 버튼으로 도착한 영역의 진입도 이 팝업으로 끝 —
      // 도착 화면 위에 그 영역 팝업을 바로 띄우지 않는다
      if (parsed.ref.kind === "internal_route") {
        markPlatformPopupSessionSurfaceEnded(resolveDibaySurface(parsed.ref.path.split("#")[0]));
      }
      dismissAfterCta();
    }
  }, [winner, exposureId, router, suppress, deviceKey]);

  /** IMPRESSION only — never frequency suppress. */
  const handleImpression = useCallback(() => {
    if (!winner || !exposureId) return;
    // 같은 노출을 다시 보일 때(가려졌다 돌아옴) 노출 기록을 또 보내지 않는다
    if (impressionExposureRef.current === exposureId) return;
    impressionExposureRef.current = exposureId;
    void recordPlatformPopupEvent({
      campaignId: winner.campaignId,
      creativeId: winner.creativeId,
      surface: winner.surface,
      eventType: "impression",
      source: "renderer",
      exposureId,
      deviceKey,
      // 광고 감사 2026-12-01 §1 ③: 같은 앱 실행인지 운영 기록으로 가릴 수 있게(재실행 뒤 새 진입 vs 같은 실행 안 재노출)
      meta: { appSessionId },
    });
  }, [winner, exposureId, deviceKey, appSessionId]);

  const handleImageError = useCallback(() => {
    // 재감사 S-1 (P-a): 깨진 소재 캠페인은 이번 실행 동안 제외 → 다음 순위 또는 없음 (같은 요청 반복 방지)
    if (winner?.campaignId) brokenCreativeCampaignIdsRef.current.add(winner.campaignId);
    skipCurrent();
  }, [skipCurrent, winner]);

  /** 말풍선 자리 없음 — 이번 실행 동안 그 캠페인만 건너뜀(숨김 기록·노출 기록 없음) */
  const handleUnavailable = useCallback(() => {
    if (winner?.campaignId) addPlatformPopupSessionBlockedCampaign(winner.campaignId);
    skipCurrent();
  }, [skipCurrent, winner]);

  /**
   * 재감사: 말풍선은 화면을 막지 않아 하단 탭으로 다른 화면에 갈 수 있다 — 화면이 바뀌면 기록 없이 걷는다
   * (예전: 옛 위치에 남아 새 화면을 덮고, 호스트가 보이는 중으로 남아 새 화면 팝업이 막힘).
   */
  const shownPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (hostState !== "VISIBLE" || !winner) {
      shownPathRef.current = null;
      return;
    }
    if (shownPathRef.current == null) {
      shownPathRef.current = pathname;
      return;
    }
    if (winner.presentationType === "tooltip" && shownPathRef.current !== pathname) {
      shownPathRef.current = null;
      addPlatformPopupSessionBlockedCampaign(winner.campaignId);
      /**
       * 빌드 전 감사 P1 (2026-11-17): 노출로 기록된 말풍선이면 × 와 같은 빈도 숨김 행을 저장한다(분석 「닫힘」 기록 없음) —
       * 예전에는 이번 실행 막기만 해 「하루 1번 · 캠페인 1번」이 앱을 새로 켤 때마다 깨졌다.
       * 화면 상태는 아래처럼 무효로 돌린다(`suppress()` 를 쓰면 새 화면에 연속 잠금이 걸려 새 화면 팝업이 막힘 · 대기열 다음 칸도 안 보임).
       */
      if (exposureId != null && impressionExposureRef.current === exposureId) {
        void persistSuppression(winner, frequencyModeToDismissSuppressMode(winner.frequencyMode));
        // 1회 1팝업(2026-12-01): 노출된 말풍선의 화면 진입도 끝 — 돌아와도 다음 팝업을 띄우지 않는다
        markPlatformPopupSessionSurfaceEnded(winner.surface);
      }
      queueRestRef.current = [];
      generationRef.current += 1;
      setWinner(null);
      setExposureId(null);
      setHostState((st) => reducePlatformPopupHostState(st, { type: "INVALIDATE" }));
    }
  }, [hostState, winner, pathname, exposureId, persistSuppression]);

  const showPresentation = mayMountPlatformPopupPresentation(hostState) && winner != null;

  /*
   * Android Back → same dismiss SSOT as X: DibayPopupAd renders inside DibayOverlayRoot with
   * onClose={handleClose}, so the overlay back stack (lib/ui/overlay-back-stack.ts, INAPP-07)
   * closes the popup when it is the top-most overlay. No second native listener here.
   */

  return (
    <div
      data-platform-popup-host="global"
      data-host-state={hostState}
      data-eligible={eligible ? "1" : "0"}
      data-surface={runtimeCtx.surface}
      data-winner={winner?.campaignId ?? ""}
      hidden={!showPresentation}
    >
      {showPresentation && winner && exposureId ? (
        <DibayPopupAd
          campaignId={winner.campaignId}
          surface={winner.surface}
          creative={winner.creative}
          cta={winner.cta}
          title={winner.title}
          body={winner.body}
          benefit={winner.benefit}
          suppressionOptions={winner.suppressionOptions}
          exposureId={exposureId}
          presentationType={winner.presentationType}
          onClose={handleClose}
          onSuppress={handleSuppress}
          onCta={() => handleCta()}
          onImpression={handleImpression}
          onImageError={handleImageError}
          ctaColors={winner.ctaColors ?? null}
          listStores={winner.listStores ?? []}
          listEndsAt={winner.listEndsAt ?? null}
          coupons={winner.coupons ?? []}
          tooltipAnchor={winner.tooltipAnchor ?? "region"}
          onCtaHref={handleCta}
          onUnavailable={handleUnavailable}
        />
      ) : null}
    </div>
  );
}

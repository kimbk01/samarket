"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAddressDefaultsBootRetry } from "@/lib/addresses/use-address-defaults-boot-retry";
import { peekFreshAddressDefaultsSnapshot } from "@/lib/addresses/fetch-address-defaults-client";
import { pickUserAddressMasterRow } from "@/lib/addresses/user-address-master-ssot";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/lib/addresses/addresses-updated-event";
import { isTradeBrowseLocationPath } from "@/lib/trade/location/trade-browse-location-paths";
import { writeTradeBrowseCommittedScope } from "@/lib/trade/location/trade-browse-committed-session";
import {
  buildTradeLocationHref,
  isRecoverableTradeLocationHydrateInvalid,
  parseTradeLocationScopeFromSearchParams,
  peekTradeLguDisplayLabel,
  tradeLocationScopeEquals,
  type TradeLocationScope,
} from "@/lib/trade/location/trade-location-scope";
import {
  consumeTradeMarketplaceGuestAllAfterAuthExit,
  consumeTradeMarketplaceMemberBrowseReseed,
  isTradeMarketplaceGuestAllAfterAuthExitPending,
  isTradeMarketplaceMemberBrowseReseedPending,
  shouldConsumeTradeMarketplaceGuestAllAfterAuthExit,
} from "@/lib/trade/location/trade-marketplace-auth-transition-browse";
import { resolveTradeMarketplaceMasterAddressResetHref } from "@/lib/trade/location/trade-marketplace-master-address-reset";
import { applyMarketplaceBrowseResetClientEffects } from "@/lib/trade/marketplace/marketplace-browse-reset-client-effects";
import {
  resolveTradeMarketplaceMasterHydrateOutcome,
  tradeMarketplaceCityScopeFromMasterAddress,
  type TradeMarketplaceHydrateOutcome,
} from "@/lib/trade/location/resolve-trade-marketplace-default-city";
import { getAppBootSnapshot } from "@/lib/app-boot/app-boot-store";
import { getSyncViewerUserIdForClient } from "@/lib/auth/get-current-user";
import {
  forgetLastConfirmedTradeCity,
  rememberLastConfirmedTradeCity,
} from "@/lib/trade/location/trade-last-confirmed-city";
import { consumeTradeMarketplaceEntryScopeVerification } from "@/lib/trade/location/trade-marketplace-entry-scope";

/** 확정된 회원 동네만 기기에 남긴다(PR C 미리 보기) · 전체로 확정되면 옛 동네를 버린다 — UNSET 확정·진입 주소 확인 공용 */
function recordConfirmedTradeCityForPreview(next: TradeLocationScope): void {
  if (next.mode === "city") {
    rememberLastConfirmedTradeCity({
      userId: getSyncViewerUserIdForClient(),
      scope: next,
      label: peekTradeLguDisplayLabel(next.canonicalId),
    });
  } else if (next.mode === "all") {
    forgetLastConfirmedTradeCity();
  }
}

function isAppBootInProgress(): boolean {
  const status = getAppBootSnapshot().status;
  return status === "idle" || status === "shell" || status === "hydrating";
}

let sharedHydrateFlight: Promise<TradeMarketplaceHydrateOutcome> | null = null;

function runSharedMarketplaceLocationHydrate(): Promise<TradeMarketplaceHydrateOutcome> {
  if (sharedHydrateFlight) return sharedHydrateFlight;
  sharedHydrateFlight = resolveTradeMarketplaceMasterHydrateOutcome().finally(() => {
    sharedHydrateFlight = null;
  });
  return sharedHydrateFlight;
}

/**
 * Bounded retry for an UNSET hydrate that could not resolve (address API error/timeout, or
 * auth still restoring after boot already settled — no further boot event will arrive).
 * After the last attempt the hook reports `failed` (error + retry UI) — never endless loading,
 * never a fake ALL.
 */
export const TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

function peekMasterCityScopeFromAddressCache(): Extract<TradeLocationScope, { mode: "city" }> | null {
  const snapshot = peekFreshAddressDefaultsSnapshot();
  if (!snapshot?.ok) return null;
  const master = pickUserAddressMasterRow(snapshot.defaults);
  if (!master) return null;
  return tradeMarketplaceCityScopeFromMasterAddress(master);
}

function scopeNeedsMarketplaceLocationHydrate(scope: TradeLocationScope): boolean {
  return scope.mode === "unset" || isRecoverableTradeLocationHydrateInvalid(scope);
}

/**
 * /market unset → current address-book master CITY + distance 전체.
 * Do not wait on reset, session location, or ALL-first. Master id change still resets.
 * Guest: anonymous APP_BOOT_READY retries existing SSOT after early UNSET (HARD LOCK).
 * Auth transitions: logout→guest ALL; login→master CITY via same resolve path.
 */
export function useTradeMarketplaceLocationHydrate(): {
  scope: TradeLocationScope;
  ready: boolean;
  unresolved: boolean;
  /** UNSET hydrate gave up after bounded retries — show error + `retry` (not loading). */
  failed: boolean;
  retry: () => void;
} {
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const searchKey = searchParams.toString();
  const router = useRouter();
  const scope = useMemo(
    () => parseTradeLocationScopeFromSearchParams(searchParams),
    [searchParams]
  );
  const [hydrating, setHydrating] = useState(() => scopeNeedsMarketplaceLocationHydrate(scope));
  const [failed, setFailed] = useState(false);
  const retryAttemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runHydrateRef = useRef<() => Promise<void>>(async () => {});
  const runIdRef = useRef(0);
  const lastCommittedScopeRef = useRef<TradeLocationScope | null>(null);
  /** 지금 화면 경로·마운트 여부 — 늦게 끝난 확인이 떠난 화면의 주소를 바꾸지 않게(재감사 PR C 1) */
  const livePathnameRef = useRef(pathname);
  livePathnameRef.current = pathname;
  const liveSearchKeyRef = useRef(searchKey);
  liveSearchKeyRef.current = searchKey;
  const hookMountedRef = useRef(true);
  useEffect(() => {
    hookMountedRef.current = true;
    return () => {
      hookMountedRef.current = false;
    };
  }, []);
  const onLocationStack = isTradeBrowseLocationPath(pathname);
  const needsHydrate = scopeNeedsMarketplaceLocationHydrate(scope);
  const unresolved = !onLocationStack && !failed && (needsHydrate || hydrating);
  const ready =
    onLocationStack ||
    (!needsHydrate &&
      (scope.mode === "city" || scope.mode === "all" || scope.mode === "invalid"));

  /** 반환 = 주소가 이제 맞음(같거나 바꿈). 떠난 화면이라 건너뛰었으면 false — 1회용 전환 표시는 그때 쓰지 않는다(재감사 PR C 2차) */
  const commitScopeToUrl = useCallback(
    (next: TradeLocationScope, current: TradeLocationScope): boolean => {
      writeTradeBrowseCommittedScope(next);
      lastCommittedScopeRef.current = next;
      if (tradeLocationScopeEquals(current, next)) return true;
      /**
       * 확인을 시작한 화면을 이미 떠났으면 주소를 바꾸지 않는다 — 동네 확정 전 미리 보기(CUT LOC-PREVIEW)에서 상품을 눌러 들어간 뒤
       * 늦게 온 확정이 상품 화면을 목록으로 끌어내던 경로(재감사 PR C 1). 확정 값은 위에서 기록했으므로 돌아오면 그대로 쓰인다.
       */
      // 같은 화면이라도 그 사이 필터를 바꿨으면(검색 조건 변경) 옛 조건으로 덮지 않는다 — 다음 확인이 새 조건으로 다시 한다
      if (!hookMountedRef.current || livePathnameRef.current !== pathname || liveSearchKeyRef.current !== searchKey) {
        return false;
      }
      const href = buildTradeLocationHref(pathname || "/market", searchKey, next);
      router.replace(href, { scroll: false });
      return true;
    },
    [pathname, router, searchKey]
  );

  const scheduleHydrateRetry = useCallback(() => {
    if (retryTimerRef.current) return;
    const attempt = retryAttemptRef.current;
    if (attempt >= TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS.length) {
      setFailed(true);
      return;
    }
    retryAttemptRef.current = attempt + 1;
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      void runHydrateRef.current();
    }, TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS[attempt]);
  }, []);

  const runHydrate = useCallback(async () => {
    if (onLocationStack) return;

    /** Member login wins: markMember clears durable guest-exit; never apply A logout over B master. */
    const memberReseed = isTradeMarketplaceMemberBrowseReseedPending();
    const authExitGuestAll =
      !memberReseed && isTradeMarketplaceGuestAllAfterAuthExitPending();

    if (authExitGuestAll || memberReseed || scopeNeedsMarketplaceLocationHydrate(scope)) {
      const runId = ++runIdRef.current;
      setHydrating(true);
      try {
        /**
         * Auth-transition / UNSET: always re-resolve through existing SSOT.
         * Do not peek cached master CITY on guest-all exit (would re-leak member city).
         * Member reseed must not short-circuit on stale guest address cache either.
         */
        const cachedCity =
          !authExitGuestAll && !memberReseed ? peekMasterCityScopeFromAddressCache() : null;
        const outcome: TradeMarketplaceHydrateOutcome = cachedCity
          ? { kind: "resolved", scope: cachedCity }
          : await runSharedMarketplaceLocationHydrate();
        if (runId !== runIdRef.current) return;
        if (outcome.kind !== "resolved") {
          /**
           * pending_auth while boot is still running → boot-ready retry (below) owns the next run.
           * transient_error, or pending_auth after boot settled or in `error` (READY may never come)
           * → bounded timed retry, then failed.
           */
          const waitForBootEvent = outcome.kind === "pending_auth" && isAppBootInProgress();
          if (!waitForBootEvent) scheduleHydrateRetry();
          return;
        }
        retryAttemptRef.current = 0;
        const next = outcome.scope;

        if (authExitGuestAll) {
          /** One-shot invalidation of leaked member CITY — target is ALL only. */
          if (!shouldConsumeTradeMarketplaceGuestAllAfterAuthExit(next)) return;
          // 주소를 실제로 고쳤을 때만 1회 표시를 쓴다 — 떠난 화면이라 건너뛰었으면 돌아왔을 때 다시 전체로 바꾼다(하드락: 회원 동네 누출 1회 정리)
          if (commitScopeToUrl(next, scope)) consumeTradeMarketplaceGuestAllAfterAuthExit();
          return;
        }

        const committedToUrl = commitScopeToUrl(next, scope);
        /**
         * PR C (설계 resume-network-recovery-2026-12-03 §5-2 D8 · 하드락 CUT LOC-PREVIEW): 회원 master 동네로 확정된 값만
         * 기기에 남긴다 — 다음 처음 실행 때 확정 전 그 동네의 기기 저장 목록을 먼저 그린다(보여 주기 전용, 요청 없음).
         */
        // 확정이 전체(주소 없음 등)면 옛 동네 미리 보기를 버린다 — 다른 기기에서 주소를 지운 경우 매번 옛 동네가 비치지 않게(재감사 PR C 3)
        recordConfirmedTradeCityForPreview(next);
        if (memberReseed && committedToUrl) consumeTradeMarketplaceMemberBrowseReseed();
      } finally {
        if (runId === runIdRef.current) setHydrating(false);
      }
      return;
    }

    const resetHref = await resolveTradeMarketplaceMasterAddressResetHref(
      pathname || "/market",
      searchKey
    );
    if (resetHref) {
      applyMarketplaceBrowseResetClientEffects();
      router.replace(resetHref, { scroll: false });
      return;
    }

    if (scope.mode === "city" || scope.mode === "all") {
      writeTradeBrowseCommittedScope(scope);
    }

    /**
     * 하드락 CUT ENTRY-SCOPE: 진입 주소 선결정(`trade-marketplace-entry-scope`)으로 동네가 붙어 들어온 화면은
     * 동네 확인이 주소록으로 1회 다시 확인한다 — 같으면 미리 보기 동네 저장, 다르면(다른 기기에서 주소 변경 등) 바로잡는다.
     * 확인 실패(로그인 확인 중·일시 오류)는 주소를 그대로 둔다(진입 값 = 이번 실행에 받은 주소록 기준).
     */
    if (consumeTradeMarketplaceEntryScopeVerification(scope)) {
      const runId = ++runIdRef.current;
      const outcome = await runSharedMarketplaceLocationHydrate();
      if (runId !== runIdRef.current || outcome.kind !== "resolved") return;
      const next = outcome.scope;
      if (!tradeLocationScopeEquals(scope, next)) {
        commitScopeToUrl(next, scope);
      }
      recordConfirmedTradeCityForPreview(next);
    }
  }, [commitScopeToUrl, onLocationStack, pathname, router, scheduleHydrateRetry, scope, searchKey]);
  runHydrateRef.current = runHydrate;

  const retry = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    retryAttemptRef.current = 0;
    setFailed(false);
    void runHydrateRef.current();
  }, []);

  useEffect(
    () => () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  const shouldBootRetryHydrate = useCallback(() => {
    if (onLocationStack) return false;
    if (isTradeMarketplaceGuestAllAfterAuthExitPending()) return true;
    if (isTradeMarketplaceMemberBrowseReseedPending()) return true;
    if (scope.mode === "city" || scope.mode === "all") return false;
    if (!scopeNeedsMarketplaceLocationHydrate(scope)) return false;
    const last = lastCommittedScopeRef.current;
    if (!last) return true;
    return scopeNeedsMarketplaceLocationHydrate(last);
  }, [onLocationStack, scope]);

  useAddressDefaultsBootRetry(
    () => {
      void runHydrate();
    },
    shouldBootRetryHydrate
  );

  useEffect(() => {
    setHydrating(scopeNeedsMarketplaceLocationHydrate(scope));
    if (!scopeNeedsMarketplaceLocationHydrate(scope)) {
      retryAttemptRef.current = 0;
      setFailed(false);
    }
  }, [scope]);

  useLayoutEffect(() => {
    void runHydrate();
  }, [runHydrate]);

  useEffect(() => {
    if (onLocationStack) return;
    const onAddressesUpdated = () => {
      // 주소가 바뀌면 옛 동네 미리 보기를 버린다(다음 확정 때 새로 저장)
      forgetLastConfirmedTradeCity();
      void runHydrate();
    };
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
  }, [onLocationStack, runHydrate]);

  return { scope, ready, unresolved, failed: failed && !onLocationStack, retry };
}

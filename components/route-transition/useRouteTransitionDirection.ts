"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { RouteTransitionEnterKind } from "@/components/route-transition/route-transition-config";
import { computeRouteTransitionEnterKind } from "@/components/route-transition/route-transition-enter-kind";
import { buildCanonicalNavIndexResolver } from "@/lib/main-menu/canonical-nav-index-resolver";
import { useMainBottomNavTabs } from "@/contexts/MainBottomNavTabsContext";
import { subscribePopstateBeforeRouter } from "@/lib/navigation/popstate-before-router";
import { isLaunchEntryMotionSuppressed } from "@/components/route-transition/launch-entry-motion";
import { consumeRouteTransitionBackIntent } from "@/lib/navigation/route-transition-back-intent";
import { consumeCommunityPostArrivalNoMotion } from "@/lib/community/community-post-arrival-motion";

/**
 * pathname 변경 직후(useLayoutEffect) canonical 방향을 계산해 ref 에 넣는다.
 *
 * 동적 인덱스: `MainBottomNavTabsProvider` 의 **현재 탭 순서**(admin 변경 즉시 반영) 기반 resolver.
 * Provider 외부(`/admin/*`, `/auth/*` 등)에선 hook 내부 fallback (`BOTTOM_NAV_ITEMS` 코드 기본값)
 * 으로 빌드된 resolver 가 자동 사용 — 이 라우트들은 어차피 `isExcludedFromMainShellTransition`
 * 로 슬라이드 자체가 비활성화되므로 안전하다.
 */
export function useRouteTransitionKindRef(pathname: string | null): MutableRefObject<RouteTransitionEnterKind> {
  const kindRef = useRef<RouteTransitionEnterKind>("none");
  const prevPathRef = useRef<string>("");
  const didHydrateRef = useRef(false);
  const popstateBackRef = useRef(false);
  const lastForwardAxisRef = useRef<"ltr" | "rtl" | null>(null);

  const tabs = useMainBottomNavTabs();
  /**
   * tabs 배열 자체가 매 렌더 새 식별자라도, 동일 순서/내용이면 재빌드 비용이 크지 않다.
   * `BottomNav` 와 같은 Provider 를 보므로 admin 저장 후 storage/이벤트로 갱신되면 즉시 새 resolver 가 잡힌다.
   */
  const resolveIndex = useMemo(() => buildCanonicalNavIndexResolver(tabs), [tabs]);
  /** layout effect 안에서 항상 최신 resolver 를 보도록 ref 동기화 (cycle 사이 race 방지) */
  const resolveIndexRef = useRef(resolveIndex);
  useEffect(() => {
    resolveIndexRef.current = resolveIndex;
  }, [resolveIndex]);

  useEffect(() => {
    const onPopState = () => {
      popstateBackRef.current = true;
    };
    const offPopBefore = subscribePopstateBeforeRouter(onPopState);
    return () => offPopBefore();
  }, []);

  useLayoutEffect(() => {
    const pathKey = pathname ?? "";

    if (!didHydrateRef.current) {
      didHydrateRef.current = true;
      prevPathRef.current = pathKey;
      kindRef.current = "none";
      return;
    }

    const prev = prevPathRef.current;
    if (prev === pathKey) {
      return;
    }

    prevPathRef.current = pathKey;

    /** 기록 뒤로(popstate) 또는 「뒤로」 목적 바꿔치기(`runFixedDestinationBack`) — 둘 다 뒤로 움직임 */
    const backIntent = consumeRouteTransitionBackIntent(pathKey);
    const popBack = popstateBackRef.current || backIntent;
    if (popstateBackRef.current) {
      popstateBackRef.current = false;
    }

    /** 라운지 글 도착 움직임 생략 표시 — 주소가 바뀔 때마다 1번 꺼내 쓴다(아래 이른 return 에서도 남지 않게) */
    const arrivalNoMotion = consumeCommunityPostArrivalNoMotion(pathKey);

    /**
     * 감사 2026-11-26 §10 — OS 화면이 아직 떠 있는 동안의 경로 변경(직전 화면 복원 `router.replace` 등)은 움직임 없음.
     * 사용자가 본 이전 화면이 없어 밀려 들어오는 움직임이 의미가 없고, OS 화면이 움직임 중간에 걷히면 빈 바탕이 보인다.
     */
    if (isLaunchEntryMotionSuppressed(pathKey)) {
      kindRef.current = "none";
      return;
    }

    const nextKind = computeRouteTransitionEnterKind(prev, pathKey, {
      popstateBack: popBack,
      lastForwardAxisRef,
      resolveIndex: resolveIndexRef.current,
    });

    /**
     * 라운지 글 읽기 첫 화면 층이 이미 그 글을 보여 주는 중이면 도착 때 움직이지 않는다 — 움직임은 누를 때 층이 1번
     * (같은 두 화면 사이의 움직임 그대로). 방향 기록(lastForwardAxisRef)은 위 계산이 이미 맞춰 둬 ‹ 움직임은 그대로.
     * 라운지 목록 카드 SSOT 설계 §6 15번 — 이중 움직임 막기.
     */
    kindRef.current = !popBack && arrivalNoMotion ? "none" : nextKind;
  }, [pathname]);

  return kindRef;
}

/** 계획서 파일명(`useRouteTransitionDirection`)과 동일 역할 별칭 */
export const useRouteTransitionDirection = useRouteTransitionKindRef;

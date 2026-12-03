"use client";

/**
 * 하단 탭 `pointerdown` 직후 클라이언트 데이터 prewarm — 도메인별 모듈을 **지연 import** 해
 * `/stores` 첫 진입 시 philife·trade·messenger prewarm 그래프가 BottomNav 청크에 묶이지 않게 한다.
 */

import { isDeliveryConsumerBottomNavSurface } from "@/lib/main-menu/delivery-bottom-nav-layout";
import { prewarmBottomNavStoresTab, type BottomNavStoresPrewarmOptions } from "@/lib/main-menu/bottom-nav-tap-prewarm-stores";
import { isCommunityHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import { isHubScreenRetainedFresh, resolveHubRetentionId } from "@/lib/layout/hub-retention-state";
import { HUB_DATA_REVISIT_FRESH_MS, peekHubDataEpoch } from "@/lib/http/hub-data-epoch";

export type BottomNavTapPrewarmSource = "pointer_intent" | "route_commit" | "boot" | "idle";

export type BottomNavTapPrewarmOptions = BottomNavStoresPrewarmOptions & {
  /** 기본 `pointer_intent` — 배달 허브에서 메신저 ambient warm 은 skip, `route_commit` 만 허용 */
  source?: BottomNavTapPrewarmSource;
};

function isMessengerPrewarmPath(path: string): boolean {
  return path === "/community-messenger" || path.startsWith("/community-messenger/");
}

/** 배달·주문 허브 체류 중 hover/pointerdown 메신저 warm 금지 — 탭 commit 직후만 (E축 quiet) */
export function shouldDeferMessengerPrewarmOnDeliverySurface(
  pathname: string | null | undefined,
  source: BottomNavTapPrewarmSource = "pointer_intent"
): boolean {
  if (source === "route_commit" || source === "boot") return false;
  return isDeliveryConsumerBottomNavSurface(pathname);
}

export function prewarmBottomNavTapTargetClientCache(
  href: string,
  opts: BottomNavTapPrewarmOptions = {}
): void {
  if (typeof window === "undefined") return;
  if (!href || typeof href !== "string") return;
  const path = (href.split("?")[0] ?? "").trim();
  if (!path) return;
  const source = opts.source ?? "pointer_intent";

  /** D1 §4 — 허브 화면 보관대에 화면이 있고 숨긴 지 60초 안이면 누름 미리 받기를 하지 않는다(보관 화면이 데이터를 가짐) */
  const retainedHub = resolveHubRetentionId(path);
  if (
    retainedHub &&
    isHubScreenRetainedFresh(retainedHub, peekHubDataEpoch(), HUB_DATA_REVISIT_FRESH_MS)
  ) {
    return;
  }

  if (path === "/stores") {
    prewarmBottomNavStoresTab({
      ...opts,
      clientCallSource: "bottom_nav_prewarm",
    });
    return;
  }

  if (path === "/market" || path.startsWith("/market/")) {
    /**
     * 주소 쿼리(location·lgu 등) 그대로 — 예전에는 쿼리를 떼서 늘 「동네 없음」으로 끝나 미리 받기가 한 번도 돌지 않았다(감사 2026-12-03 A3).
     * 누르기 시작(손 댐)만으로는 받지 않는다 — 바 위에서 시작한 스크롤처럼 이동하지 않는 손 댐에 목록 요청이 새로 생기지 않게(재감사).
     * 이동이 확정된 뒤(route_commit 등) 목록 화면과 같은 요청 키로 한 번(단일 비행 합류).
     */
    if (source === "pointer_intent") return;
    void import("@/lib/main-menu/bottom-nav-tap-prewarm-trade").then((m) =>
      m.prewarmBottomNavMarketTab(href.trim())
    );
    return;
  }

  if (isCommunityHomeSurfacePath(path)) {
    /** 주소 SSOT (2026-11-09): profiles.region_* 로 지역을 추정하지 않는다 — 지역 없는 기본 피드만 미리 받는다 */
    void import("@/lib/main-menu/bottom-nav-tap-prewarm-philife").then((philife) => {
      philife.prewarmBottomNavPhilifeTab(null);
    });
    return;
  }

  if (isMessengerPrewarmPath(path)) {
    if (shouldDeferMessengerPrewarmOnDeliverySurface(window.location.pathname, source)) {
      return;
    }
    void import("@/lib/main-menu/bottom-nav-tap-prewarm-messenger").then((m) => m.prewarmBottomNavMessengerTab());
    return;
  }

  if (path === "/mypage") {
    void import("@/lib/main-menu/bottom-nav-tap-prewarm-mypage").then((m) => m.prewarmBottomNavMypageTab());
    return;
  }
}

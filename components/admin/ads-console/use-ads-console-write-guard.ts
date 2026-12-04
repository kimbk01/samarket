"use client";

/**
 * 광고 쓰기 권한 확인 — 하나뿐인 정의 (광고 상세 · 전체 광고 목록 · 새 광고 · 수정 공용).
 * 쓰기 권한 = ads 키 (접근표 `/admin/advertising/ads` action). DIPICK 배너·매장 홍보·매장 팝업 = business 키 —
 * 서버 처리기와 같은 키를 화면에서도 먼저 본다 (접근표 `/admin/delivery-ads` · 매장 팝업 `/admin/platform-popup/requests` · 둘 다 business).
 * 상위노출은 옛 화면 접근표(같은 ads 키) · 이벤트 배너는 옛 이벤트 배너 화면 접근표(같은 ads 키).
 *
 * 재감사 v2 §6-11 (S6): 버튼은 `AdminGuardedButton guardPath={adsConsoleWriteGuardPath(kind)}` 로 그려 권한이 없으면
 * 끄고 이유를 보인다. 이 훅은 누를 때 대화상자를 띄우지 않고 조용히 판정만 한다(여러 종류를 한 번에 처리하는 일괄 조치용 이유 포함).
 */
import { useMemo } from "react";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";

/**
 * 재감사 v2 §4-1 결정 1: 돈이 움직이는 광고 조치 — 서버 `requireAdminMoneyAction` 이 재무 키를 요구하는 것과 같은 판정.
 * - 배달 광고 반려 = 충전금 환불 (항상)
 * - 진행 중 종료 = 운영 귀책(`endReason`/`fault` = operator)일 때만 남은 기간 환불·환급 (배달·사장님 팝업·상위노출·피드 배너).
 *   귀책을 아직 고르지 않은 단계(버튼 누름)·미리보기는 돈이 움직이지 않으므로 false.
 */
export function adsConsoleActionMovesMoney(
  kind: AdsConsoleKind,
  action: string | null | undefined,
  endReason?: string | null
): boolean {
  if (!action) return false;
  if ((kind === "delivery_banner" || kind === "delivery_sponsored") && action === "reject") return true;
  // 종료·삭제(종료하고 삭제)를 운영 귀책으로 고르면 남은 기간 환급
  return (action === "end" || action === "delete") && endReason === "operator";
}

export function adsConsoleIsBusinessKind(kind: AdsConsoleKind): boolean {
  return (
    kind === "delivery_banner" ||
    kind === "delivery_sponsored" ||
    kind === "popup_owner"
  );
}

/** 종류 → 쓰기 권한을 판정하는 접근표 경로 (서버 처리기와 같은 키). */
export function adsConsoleWriteGuardPath(kind: AdsConsoleKind): string {
  if (kind === "delivery_banner" || kind === "delivery_sponsored") return "/admin/delivery-ads";
  if (kind === "popup_owner") return "/admin/platform-popup/requests";
  if (kind === "trade_promotion") return "/admin/trade/promotions";
  if (kind === "community_promotion") return "/admin/community/promotions";
  if (kind === "event_hero" || kind === "feed_event") return "/admin/platform-promotion/banners";
  return "/admin/advertising/ads";
}

export type AdsConsoleWriteGuard = {
  /**
   * 이 종류(+조치)에 쓰기 권한이 있는가 (판정 중이면 false).
   * 돈이 움직이는 조치(`adsConsoleActionMovesMoney`)는 재무 키도 본다 — 서버 돈 가드(`requireAdminMoneyAction`)와 같은 판정.
   */
  allowed: (kind: AdsConsoleKind, action?: string | null, endReason?: string | null) => boolean;
  /** 막힌 이유 (권한 이름 키 문구) — 허용·판정 중이면 null */
  reason: (kind: AdsConsoleKind, action?: string | null, endReason?: string | null) => string | null;
};

export function useAdsConsoleWriteGuard(): AdsConsoleWriteGuard {
  const money = useAdminRouteAction(ADMIN_MONEY_ACTION_ROUTE);
  const ads = useAdminRouteAction("/admin/advertising/ads");
  const tradeBoost = useAdminRouteAction("/admin/trade/promotions");
  const communityBoost = useAdminRouteAction("/admin/community/promotions");
  const eventBanner = useAdminRouteAction("/admin/platform-promotion/banners");
  const delivery = useAdminRouteAction("/admin/delivery-ads");
  const ownerPopup = useAdminRouteAction("/admin/platform-popup/requests");
  return useMemo(() => {
    const byPath: Record<string, typeof ads> = {
      "/admin/advertising/ads": ads,
      "/admin/trade/promotions": tradeBoost,
      "/admin/community/promotions": communityBoost,
      "/admin/platform-promotion/banners": eventBanner,
      "/admin/delivery-ads": delivery,
      "/admin/platform-popup/requests": ownerPopup,
    };
    const statesOf = (kind: AdsConsoleKind, action?: string | null, endReason?: string | null) => {
      const list = [byPath[adsConsoleWriteGuardPath(kind)] ?? ads];
      if (adsConsoleActionMovesMoney(kind, action, endReason)) list.unshift(money);
      return list;
    };
    return {
      allowed: (kind, action, endReason) => statesOf(kind, action, endReason).every((s) => s.allowed),
      reason: (kind, action, endReason) => {
        const blocked = statesOf(kind, action, endReason).find((s) => !s.allowed);
        if (!blocked || blocked.loading) return null;
        return blocked.reason ?? null;
      },
    };
  }, [money, ads, tradeBoost, communityBoost, eventBanner, delivery, ownerPopup]);
}

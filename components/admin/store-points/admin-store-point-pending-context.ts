"use client";

/**
 * 관리자 운영 상태(종·처리 대기 숫자) 컨텍스트 — 값만 정의한다(조회·실시간 코드 없음).
 * 제공자: `AdminStorePointPendingProvider.tsx` (관리자 셸이 감싼다).
 * 2026-12-01 분리: 대시보드가 종 숫자를 읽을 때 제공자 파일(신고·충전 등 API 조회 코드)을 가져오지 않게 —
 * 화면별 API 권한 계약 시험(`admin-menu-leaf-api-guard-contract`)이 가져온 파일의 API 를 그 화면 호출로 본다.
 */
import { createContext, useContext } from "react";
import type { AdminActionQueueCategoryResult } from "@/lib/admin/admin-action-queue-registry";

export type AdminStorePointPendingCtx = {
  /** @deprecated AST-002 archive count — not Cash. */
  pendingCount: number;
  /** Canonical Cash top-up pending (AST-005). */
  cashChargePendingCount: number;
  userChargePendingCount: number;
  feedAdPendingCount: number;
  /** TRADE_PROMO_PENDING — sidebar Trade ads-applications only */
  tradePromoPendingCount: number;
  /** A2-2 Support Center sidebar badge — support_cases OPEN|WAITING_ADMIN */
  supportActionableCount: number;
  deliveryAdOpsPendingCount: number;
  storeApplicationsCount: number;
  /** @deprecated A2-2 legacy Care — always 0 for ops badge */
  memberInquiryOpenCount: number;
  /** @deprecated A2-2 legacy platform — always 0 for ops badge */
  platformInquiryOpenCount: number;
  tradeReportsCount: number;
  storeReportsCount: number;
  communityReportsCount: number;
  globalReportsCount: number;
  /** ARO-AC-001 */
  ordersAttentionCount: number;
  settlementsActionableCount: number;
  coinWithdrawalsCount: number;
  platformPopupPendingCount: number;
  partnerPendingCount: number;
  deliveryAlertsCount: number;
  /** Messenger reports (community_messenger_reports). Trade chat_room reports are owned by `reports`. */
  messengerActionableCount: number;
  queueUnavailable: string[];
  adminBellCount: number;
  /** Registry-ordered category results from /api/admin/admin-bell (status-aware). */
  queueCategories: AdminActionQueueCategoryResult[];
  /** false → some visible total category could not be counted; Bell must not show a clean digit. */
  queueTotalComplete: boolean;
  /** loading (no data yet) · ok · error (last refresh failed; values are from the previous success). */
  queueLoadState: "loading" | "ok" | "error";
  refresh: () => Promise<void>;
};

export const AdminStorePointPendingContext = createContext<AdminStorePointPendingCtx>({
  pendingCount: 0,
  cashChargePendingCount: 0,
  userChargePendingCount: 0,
  feedAdPendingCount: 0,
  tradePromoPendingCount: 0,
  supportActionableCount: 0,
  deliveryAdOpsPendingCount: 0,
  storeApplicationsCount: 0,
  memberInquiryOpenCount: 0,
  platformInquiryOpenCount: 0,
  tradeReportsCount: 0,
  storeReportsCount: 0,
  communityReportsCount: 0,
  globalReportsCount: 0,
  ordersAttentionCount: 0,
  settlementsActionableCount: 0,
  coinWithdrawalsCount: 0,
  platformPopupPendingCount: 0,
  partnerPendingCount: 0,
  deliveryAlertsCount: 0,
  messengerActionableCount: 0,
  queueUnavailable: [],
  adminBellCount: 0,
  queueCategories: [],
  queueTotalComplete: true,
  queueLoadState: "loading",
  refresh: async () => {},
});

export function useAdminStorePointPendingCount(): AdminStorePointPendingCtx {
  return useContext(AdminStorePointPendingContext);
}

/** Alias — AdminStorePointPendingProvider IS the AdminOpsRealtimeBridge. */
export const useAdminOpsRealtimeBridge = useAdminStorePointPendingCount;

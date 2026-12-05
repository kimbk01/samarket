"use client";

import { Suspense } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { MyScreen } from "@/components/mypage/ds/MyScreen";
import { MyStoreOrdersView, StoreOrdersListSkeleton } from "@/components/mypage/MyStoreOrdersView";
import { GuestIntroPanelGate } from "@/components/auth/GuestIntroPanelGate";

/**
 * S30 주문 내역 — 공통 셸(`MyScreen` 40rem·16/20px) + `?tab=` (useSearchParams → Suspense).
 * 디픽 S6: 구매자 주문 내역 정본 — 헤더 주문 아이콘·앱 홈 「주문」·알림이 여기로. 비회원은 소개 패널(주문 API 호출 없음, 비회원 둘러보기 계약 2026-12-01).
 */
export default function MypageStoreOrdersPage() {
  const { t } = useI18n();
  return (
    <GuestIntroPanelGate surface="orders" source="mypage-store-orders-page">
    <MyScreen title={t("route_store_orders_list_title")} backHref="/mypage" template="list">
      {/* 목록 스켈레톤 = 본문 로딩과 같은 주문 카드 골격(탭 + 카드 3) — 대체 화면→본문 로딩 사이 구조 튐 없음 */}
      <Suspense fallback={<StoreOrdersListSkeleton showTabs />}>
        <MyStoreOrdersView suppressTier1Sync />
      </Suspense>
    </MyScreen>
    </GuestIntroPanelGate>
  );
}

"use client";

import { CustomerCommerceHubPage } from "@/components/orders/customer-commerce/CustomerCommerceHubPage";
import { GuestIntroPanelGate } from "@/components/auth/GuestIntroPanelGate";

/** 주문 내역 — 비회원은 소개 패널(주문 API 호출 없음, 비회원 둘러보기 계약 2026-12-01) */
export default function DeliveryActivityPage() {
  return (
    <GuestIntroPanelGate surface="orders" source="orders-activity-page">
      <CustomerCommerceHubPage legacyAlias="activity" />
    </GuestIntroPanelGate>
  );
}

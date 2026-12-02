import { Suspense } from "react";
import { AdminLoadingFallbackSm } from "@/components/admin/AdminLoadingFallback";
import { AdminOrderBuyersScreen } from "@/components/admin/store-orders/AdminOrderBuyersScreen";

/** 주문 고객 — 주문한 고객 목록 (DIPICK 어드민 감사 v2 주문-4). */
export default function AdminStoreOrderBuyersPage() {
  return (
    <Suspense fallback={<AdminLoadingFallbackSm />}>
      <AdminOrderBuyersScreen />
    </Suspense>
  );
}

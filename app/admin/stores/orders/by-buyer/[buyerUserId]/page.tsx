import { Suspense } from "react";
import { AdminLoadingFallbackSm } from "@/components/admin/AdminLoadingFallback";
import { AdminOrdersByBuyerScreen } from "@/components/admin/store-orders/AdminOrdersByBuyerScreen";

/** 고객별 주문 — 제목에 고객 이름 (DIPICK 어드민 감사 v2 주문-4). */
export default async function AdminStoreOrdersByBuyerPage({
  params,
}: {
  params: Promise<{ buyerUserId: string }>;
}) {
  const { buyerUserId } = await params;
  return (
    <Suspense fallback={<AdminLoadingFallbackSm />}>
      <AdminOrdersByBuyerScreen buyerUserId={buyerUserId} />
    </Suspense>
  );
}

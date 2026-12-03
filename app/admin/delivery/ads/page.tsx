import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleListPage } from "@/components/admin/ads-console/AdsConsoleListPage";

/** 배달·매장 › 광고·홍보 › 배달 광고 › 광고 목록 — 공통 「전체 광고」(`/admin/advertising/ads`) 범위판, 배달 고정 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminDeliveryAdsRoute() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleListPage lockedDomain="delivery" />
    </Suspense>
  );
}

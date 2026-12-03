import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleApprovalsView } from "@/components/admin/ads-console/approvals/AdsConsoleApprovalsView";

/** 배달·매장 › 광고·홍보 › 배달 광고 › 승인 대기 — 공통 승인 대기(`/admin/advertising/approvals`) 범위판, 배달 고정 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminDeliveryAdsApprovalsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleApprovalsView lockedDomain="delivery" />
    </Suspense>
  );
}

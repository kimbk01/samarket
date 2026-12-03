import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleApprovalsView } from "@/components/admin/ads-console/approvals/AdsConsoleApprovalsView";

/** 마켓 › 광고·홍보 › 승인 대기 — 공통 승인 대기(`/admin/advertising/approvals`) 범위판, 마켓 고정 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminTradeAdsApprovalsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleApprovalsView lockedDomain="trade" />
    </Suspense>
  );
}

import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleApprovalsView } from "@/components/admin/ads-console/approvals/AdsConsoleApprovalsView";

/** 정보 공유 › 광고 › 승인 대기 — 공통 승인 대기(`/admin/advertising/approvals`) 범위판, 정보 공유 고정 (설계 info-share §5-2) */
export default function AdminCommunityAdsApprovalsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleApprovalsView lockedDomain="community" />
    </Suspense>
  );
}

import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleListPage } from "@/components/admin/ads-console/AdsConsoleListPage";

/** 정보 공유 › 광고 › 광고 목록 — 공통 「전체 광고」(`/admin/advertising/ads`) 범위판, 정보 공유 고정 (설계 info-share §5-2 · 시안 §4-7) */
export default function AdminCommunityAdsRoute() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleListPage lockedDomain="community" />
    </Suspense>
  );
}

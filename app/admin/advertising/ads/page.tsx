import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleListPage } from "@/components/admin/ads-console/AdsConsoleListPage";

/** 광고·배너 › 전체 광고 — 광고 15종 한 목록 (설계 v3 §4 · 시안 8-2) */
export default function AdminAdvertisingAdsRoute() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleListPage />
    </Suspense>
  );
}

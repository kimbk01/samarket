import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsoleApprovalsView } from "@/components/admin/ads-console/approvals/AdsConsoleApprovalsView";

/** 광고·배너 › 승인 대기 (설계 plan.html v3 §4 · §5-1) — 거름은 주소 `?group=`·`?domain=` */
export default function AdminAdvertisingApprovalsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsoleApprovalsView />
    </Suspense>
  );
}

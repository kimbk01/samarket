import { Suspense } from "react";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdsConsolePaymentsView } from "@/components/admin/ads-console/payments/AdsConsolePaymentsView";

/** 광고·배너 › 결제·환불 내역 (설계 plan.html v3 §4) — 거름은 주소 `?currency=`·`?type=`·`?from=`·`?to=` */
export default function AdminAdvertisingPaymentsPage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdsConsolePaymentsView />
    </Suspense>
  );
}

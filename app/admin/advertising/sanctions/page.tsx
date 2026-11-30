import { Suspense } from "react";
import { AdminAdsSanctionsPage } from "@/components/admin/ads-console/sanctions/AdminAdsSanctionsPage";

/** 광고·배너 › 제재 (설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §7 · 시안 8-4) */
export default function AdminAdvertisingSanctionsPage() {
  return (
    <Suspense fallback={null}>
      <AdminAdsSanctionsPage />
    </Suspense>
  );
}

import { AdminDeliveryAdPartnerMembershipsView } from "@/components/admin/stores/AdminDeliveryAdPartnerMembershipsView";
import { AdsConsoleEditorNotice } from "@/components/admin/ads-console/AdsConsoleEditorNotice";

/** Partner 월정액 가입 관리 — 월정액 가격은 광고·배너 › 상품·가격 › Cash 상품 (2026-12-01) */
export default function AdminDeliveryAdPartnerPage() {
  return (
    <div className="space-y-3">
      <AdsConsoleEditorNotice screen="partner" />
      <AdminDeliveryAdPartnerMembershipsView />
    </div>
  );
}

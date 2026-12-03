import { AdsConsoleNewHub } from "@/components/admin/ads-console/new/AdsConsoleNewHub";

/** 배달·매장 › 광고·홍보 › 배달 광고 › 광고 등록 — 공통 광고 등록(`/admin/advertising/new`) 범위판, 배달 자리만 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminDeliveryAdsNewPage() {
  return <AdsConsoleNewHub lockedDomain="delivery" />;
}

import { AdsConsolePlacementsView } from "@/components/admin/ads-console/placements/AdsConsolePlacementsView";

/** 배달·매장 › 광고·홍보 › 배달 광고 › 자리·순서 — 공통 자리·순서(`/admin/advertising/placements`) 범위판, 배달 자리만 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminDeliveryAdsPlacementsPage() {
  return <AdsConsolePlacementsView lockedDomain="delivery" />;
}

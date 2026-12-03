import { AdsConsolePlacementsView } from "@/components/admin/ads-console/placements/AdsConsolePlacementsView";

/** 마켓 › 광고·홍보 › 자리·순서 — 공통 자리·순서(`/admin/advertising/placements`) 범위판, 마켓 자리만 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminTradeAdsPlacementsPage() {
  return <AdsConsolePlacementsView lockedDomain="trade" />;
}

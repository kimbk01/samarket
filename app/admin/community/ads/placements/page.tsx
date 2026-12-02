import { AdsConsolePlacementsView } from "@/components/admin/ads-console/placements/AdsConsolePlacementsView";

/** 정보 공유 › 광고 › 자리·순서 — 공통 자리·순서(`/admin/advertising/placements`) 범위판, 정보 공유 자리만 (설계 info-share §5-2) */
export default function AdminCommunityAdsPlacementsPage() {
  return <AdsConsolePlacementsView lockedDomain="community" />;
}

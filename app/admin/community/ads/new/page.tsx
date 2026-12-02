import { AdsConsoleNewHub } from "@/components/admin/ads-console/new/AdsConsoleNewHub";

/** 정보 공유 › 광고 › 광고 등록 — 공통 광고 등록(`/admin/advertising/new`) 범위판, 정보 공유 자리만 (설계 info-share §5-2) */
export default function AdminCommunityAdsNewPage() {
  return <AdsConsoleNewHub lockedDomain="community" />;
}

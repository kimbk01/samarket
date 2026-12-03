import { AdsConsoleNewHub } from "@/components/admin/ads-console/new/AdsConsoleNewHub";

/** 마켓 › 광고·홍보 › 광고 등록 — 공통 광고 등록(`/admin/advertising/new`) 범위판, 마켓 자리만 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식) */
export default function AdminTradeAdsNewPage() {
  return <AdsConsoleNewHub lockedDomain="trade" />;
}

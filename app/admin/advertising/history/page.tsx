import { AdsConsoleHistoryView } from "@/components/admin/ads-console/history/AdsConsoleHistoryView";

/**
 * 광고·배너 › 광고 이력 (광고 설계 v4 6-11 · 2026-12-01) — 시각 · 관리자 · 광고 · 한 일 · 사유 표 하나.
 * 옛 캠페인 단위 이력 화면(`AdminAdsHistoryLedgerView`)을 대신한다 (「캠페인」「영역·상품」 말 · 옛 주소 링크 없음).
 */
export default function AdminAdvertisingHistoryPage() {
  return <AdsConsoleHistoryView />;
}

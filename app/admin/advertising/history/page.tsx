import { AdminAdsHistoryLedgerView } from "@/components/admin/ads/AdminAdsHistoryLedgerView";

/**
 * 광고·배너 › 광고 이력 (설계 plan.html v3 §4) — 기존 이력 원장 화면 그대로 (누가·언제·무엇 · 삭제됨 탭 + 되살리기 `AdminAdsDeletedList`).
 * 용어는 카탈로그 값(용어 사전)으로 맞춘다.
 */
export default function AdminAdvertisingHistoryPage() {
  return <AdminAdsHistoryLedgerView />;
}

import { AdsConsoleProductsView } from "@/components/admin/ads-console/products/AdsConsoleProductsView";
import { getOptionalAdminUserIdCached } from "@/lib/admin/get-optional-admin-user-id-cached";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadPopupAdPackages } from "@/lib/admin/ads-console/c2/popup-packages-server";

export const dynamic = "force-dynamic";

/**
 * 배달·매장 › 광고·홍보 › 배달 광고 › 상품·가격 — 공통 상품·가격(`/admin/advertising/products`) 범위판, 배달 상품만 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식).
 * 서버 페이지 구조는 원본과 같다 (매장 팝업 상품은 관리자 확인 뒤 서버에서 읽어 넘김 · 읽기 전용).
 */
export default async function AdminDeliveryAdsProductsPage() {
  const adminId = await getOptionalAdminUserIdCached();
  const sb = adminId ? tryCreateSupabaseServiceClient() : null;
  const popupPackages = sb ? await loadPopupAdPackages(sb).catch(() => null) : null;
  return <AdsConsoleProductsView popupPackages={popupPackages} lockedDomain="delivery" />;
}

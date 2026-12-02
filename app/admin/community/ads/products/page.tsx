import { AdsConsoleProductsView } from "@/components/admin/ads-console/products/AdsConsoleProductsView";
import { getOptionalAdminUserIdCached } from "@/lib/admin/get-optional-admin-user-id-cached";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadPopupAdPackages } from "@/lib/admin/ads-console/c2/popup-packages-server";

export const dynamic = "force-dynamic";

/**
 * 정보 공유 › 광고 › 상품·가격 — 공통 상품·가격(`/admin/advertising/products`) 범위판, 정보 공유 상품만 (설계 info-share §5-2).
 * 서버 페이지 구조는 원본과 같다 (매장 팝업 상품은 관리자 확인 뒤 서버에서 읽어 넘김 · 읽기 전용).
 */
export default async function AdminCommunityAdsProductsPage() {
  const adminId = await getOptionalAdminUserIdCached();
  const sb = adminId ? tryCreateSupabaseServiceClient() : null;
  const popupPackages = sb ? await loadPopupAdPackages(sb).catch(() => null) : null;
  return <AdsConsoleProductsView popupPackages={popupPackages} lockedDomain="community" />;
}

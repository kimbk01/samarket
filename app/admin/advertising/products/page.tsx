import { AdsConsoleProductsView } from "@/components/admin/ads-console/products/AdsConsoleProductsView";
import { getOptionalAdminUserIdCached } from "@/lib/admin/get-optional-admin-user-id-cached";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadPopupAdPackages } from "@/lib/admin/ads-console/c2/popup-packages-server";

export const dynamic = "force-dynamic";

/**
 * 광고·배너 › 상품·가격 (설계 plan.html v3 §4 · 시안 8-5).
 * 매장 팝업 상품은 읽기 API 가 없어 관리자 확인 뒤 서버에서 읽어 넘긴다 (읽기 전용 · 쓰기 함수 없음).
 */
export default async function AdminAdvertisingProductsPage() {
  const adminId = await getOptionalAdminUserIdCached();
  const sb = adminId ? tryCreateSupabaseServiceClient() : null;
  const popupPackages = sb ? await loadPopupAdPackages(sb).catch(() => null) : null;
  return <AdsConsoleProductsView popupPackages={popupPackages} />;
}

import { permanentRedirect } from "next/navigation";

/**
 * DIPICK 감사 v2 연동-1 (Owner 「권장안대로 진행」 2026-12-02): 고객 앱 하단은 플랫폼 운영 › 메뉴 관리가 정한다.
 * 옛 DIPICK 하단 메뉴 화면(`AdminDeliveryBottomNavPage`)은 고객 앱에 반영되지 않아 메뉴 관리로 보낸다 (코드 보존).
 */
export default function AdminStoresBottomNavRoutePage() {
  permanentRedirect("/admin/menus/main-bottom-nav");
}

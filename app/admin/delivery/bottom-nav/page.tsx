import { permanentRedirect } from "next/navigation";

/** 옛 주소 — 고객 앱 하단 메뉴는 플랫폼 운영 › 메뉴 관리 (DIPICK 감사 v2 연동-1) */
export default function AdminDeliveryBottomNavRoutePage() {
  permanentRedirect("/admin/menus/main-bottom-nav");
}

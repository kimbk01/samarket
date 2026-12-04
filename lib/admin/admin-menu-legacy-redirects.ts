/**
 * 어드민 메뉴 옛 주소 → 새 주소 이동 규칙 SSOT (어드민 감사 4단계 §5-4 · 2026-12-03).
 * 메뉴에서 빠진 화면의 즐겨찾기를 살린다. 쿼리를 조립하는 옛 주소는 page.tsx 가 `adminMenuLegacyRedirectTarget` 으로 redirect 하고,
 * 문자열 그대로 넘기는 옛 주소는 `config/admin-legacy-redirects.json`(next.config redirects)이 넘긴다 (어드민 감사 9단계 L6 · 2026-12-04).
 * 도착 주소는 옛 주소를 열던 관리자가 모두 열 수 있어야 한다 (계약 시험 `admin-stage4-menu-tabs-contract`).
 */

export type AdminMenuLegacyRedirect = {
  /** 옛 주소 (쿼리 포함 가능 — 쿼리까지 같을 때만 넘긴다) */
  from: string;
  /** 새 주소 = 메뉴 leaf */
  to: string;
  /** redirect 를 하는 화면 파일 — 없으면 next.config 이동 표(`config/admin-legacy-redirects.json`)가 넘긴다 */
  page?: string;
};

export const ADMIN_MENU_LEGACY_REDIRECTS: readonly AdminMenuLegacyRedirect[] = [
  // 「프로모션」 탭 삭제 — 프로모션 홈은 광고·이벤트 첫 화면으로 흡수 (설계 §1-3 통합)
  { from: "/admin/platform-promotion", to: "/admin/advertising" },
  // G9 — 주문 채팅 목록 하나 = 배달·매장 › 주문 › 주문 채팅 (채팅방 목록 배달 주문 거름)
  { from: "/admin/order-chats", to: "/admin/chats?type=store_order", page: "app/admin/order-chats/page.tsx" },
  { from: "/admin/chats/business", to: "/admin/chats?type=store_order" },
  // NS10 — 고객센터 매장 문의 사본 → 배달·매장 › 매장 문의
  { from: "/admin/support?view=store_inquiries", to: "/admin/store-inquiries", page: "app/admin/support/page.tsx" },
  // L5 — 안내 문구뿐이던 회원 운영 이력 → 회원·제재 › 제재 기록 (같은 users 권한)
  { from: "/admin/users/ops-history", to: "/admin/reports/log" },
];

/** 옛 주소의 새 주소. 없는 주소면 오류 — 화면 파일과 표가 어긋나면 빌드·시험에서 바로 드러나게. */
export function adminMenuLegacyRedirectTarget(from: string): string {
  const hit = ADMIN_MENU_LEGACY_REDIRECTS.find((r) => r.from === from);
  if (!hit) throw new Error(`admin_menu_legacy_redirect_missing:${from}`);
  return hit.to;
}

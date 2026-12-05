import type { BottomNavItemConfig } from "@/lib/main-menu/bottom-nav-config";
import { mainBottomNavMessengerTabHref } from "@/lib/community-messenger/messenger-entry-origin";
import {
  isDeliveryCartBottomNavPath,
  isDeliveryOrderHistoryBottomNavPath,
  normalizeDeliveryBottomNavPath,
} from "@/lib/main-menu/delivery-bottom-nav-layout";
import {
  generateMainBottomNavFabItemId,
  type MainBottomNavFabDisplayConfig,
  type MainBottomNavFabDisplayItem,
  type MainBottomNavFabStoredConfig,
  type MainBottomNavFabStoredItem,
} from "@/lib/main-menu/main-bottom-nav-fab-types";
import { createMainBottomNavFabStoreAdminItem } from "@/lib/main-menu/main-bottom-nav-fab-store-admin";
import { OWNER_ROUTES_BASE } from "@/lib/business/owner-routes";
import { BUYER_STORE_ORDERS_LIST_PATH } from "@/lib/delivery/customer/buyer-store-order-routes";

/** 1차 FAB 노출 — CUT-D: consumer floating hub FAB removed (header owns actions). */
export function isMainBottomNavFabDeliverySurface(pathname: string | null | undefined): boolean {
  void pathname;
  return false;
}

/** 코드·테스트용 구조 — 사용자 표시 라벨은 `localizeMainBottomNavFabDisplayItems` */
export const DEFAULT_DELIVERY_FAB_ITEMS: readonly MainBottomNavFabStoredItem[] = [
  { ...createMainBottomNavFabStoreAdminItem(), label: "Store" },
  {
    id: "fab_delivery_orders",
    visible: true,
    label: "Orders",
    /** D17 — 옛 `/orders` 는 redirect 1번 더 → 정본 주소 */
    href: BUYER_STORE_ORDERS_LIST_PATH,
    icon: "orders",
  },
  {
    id: "fab_delivery_cart",
    visible: true,
    label: "Cart",
    href: "/stores/cart",
    icon: "cart",
  },
  {
    id: "fab_delivery_order_chat",
    visible: true,
    label: "Order chat",
    href: mainBottomNavMessengerTabHref("delivery"),
    icon: "chat",
  },
  {
    id: "fab_delivery_home",
    visible: true,
    label: "Delivery home",
    href: "/stores",
    /** DIPICK 서비스 진입 = DIPICK 대표 아이콘(스쿠터) — 앱 HOME(집)과 구별 (Owner 2026-11-13) */
    icon: "stores",
  },
];

export function getDefaultDeliveryFabConfig(): MainBottomNavFabStoredConfig {
  return {
    enabled: true,
    items: DEFAULT_DELIVERY_FAB_ITEMS.map((item) => ({ ...item })),
  };
}

function isDeliveryParentTab(tab: Pick<BottomNavItemConfig, "id" | "href">): boolean {
  if (tab.id === "stores") return true;
  const href = tab.href.split("?")[0]?.trim() ?? "";
  return href === "/stores" || href.startsWith("/stores/");
}

function toFabDisplayItems(items: MainBottomNavFabStoredItem[]): MainBottomNavFabDisplayItem[] {
  return items
    .filter((item) => item.visible !== false)
    .map(({ visible: _v, ...rest }) => rest);
}

function resolveEffectiveTabFab(tab: Pick<BottomNavItemConfig, "id" | "href" | "fab">): MainBottomNavFabStoredConfig | null {
  if (tab.fab != null) {
    if (tab.fab.enabled !== true) return null;
    if (Array.isArray(tab.fab.items) && tab.fab.items.length > 0) return tab.fab;
    return null;
  }
  if (isDeliveryParentTab(tab)) {
    return getDefaultDeliveryFabConfig();
  }
  return null;
}

/** 현재 경로에 매칭되는 부모 탭의 FAB config */
export function resolveMainBottomNavFabForPath(
  pathname: string | null | undefined,
  tabs: readonly BottomNavItemConfig[]
): MainBottomNavFabDisplayConfig | null {
  if (!isMainBottomNavFabDeliverySurface(pathname)) return null;

  const parent = tabs.find(isDeliveryParentTab);
  const fabSource = parent ?? { id: "stores", href: "/stores" as const, fab: getDefaultDeliveryFabConfig() };

  const fab = resolveEffectiveTabFab(fabSource);
  if (!fab) return null;

  const items = toFabDisplayItems(fab.items);
  if (items.length === 0) return null;

  return { parentTabId: fabSource.id, items };
}

export function isMainBottomNavFabHrefActive(
  pathname: string | null | undefined,
  href: string
): boolean {
  const p = normalizeDeliveryBottomNavPath(pathname);
  const target = href.split("?")[0]?.trim().replace(/\/+$/, "") || "/";
  /** 저장된 옛 FAB(`/orders`)·정본 주소 모두 주문내역 활성 판정 */
  if (target === "/orders" || target === BUYER_STORE_ORDERS_LIST_PATH) return isDeliveryOrderHistoryBottomNavPath(p);
  if (target === "/stores/cart") return isDeliveryCartBottomNavPath(p);
  if (target === "/stores") return p === "/stores";
  if (target === OWNER_ROUTES_BASE || target.startsWith(`${OWNER_ROUTES_BASE}/`)) {
    return p === OWNER_ROUTES_BASE || p.startsWith(`${OWNER_ROUTES_BASE}/`);
  }
  if (p === target || p.startsWith(`${target}/`)) return true;
  const qIdx = href.indexOf("?");
  if (qIdx >= 0) {
    const base = href.slice(0, qIdx);
    return p === base || p.startsWith(`${base}/`);
  }
  return false;
}

/** 관리자 FAB 항목 추가 시 기본 행 */
export function createDefaultMainBottomNavFabItem(label = "새 메뉴"): MainBottomNavFabStoredItem {
  return {
    id: generateMainBottomNavFabItemId(),
    visible: true,
    label,
    href: "/stores",
    icon: "home",
  };
}

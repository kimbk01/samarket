import type { MessageKey } from "@/lib/i18n/messages";
import type { BottomNavIconKey } from "@/lib/main-menu/bottom-nav-config";

export const BOTTOM_NAV_ICON_LABEL_KEYS: Record<BottomNavIconKey, MessageKey> = {
  trade: "admin_menu_icon_trade",
  home: "admin_menu_icon_home",
  community: "admin_menu_icon_community",
  stores: "admin_menu_icon_stores",
  chat: "admin_menu_icon_chat",
  my: "admin_menu_icon_my",
  orders: "admin_menu_icon_orders",
  cart: "admin_menu_icon_cart",
  favorites: "admin_menu_icon_favorites",
  owner_hub: "admin_menu_icon_owner_hub",
};

export const BOTTOM_NAV_SAVE_ERROR_KEYS: Record<string, MessageKey> = {
  items_count: "admin_menu_bottom_err_items_count",
  min_one_visible: "admin_menu_bottom_err_min_visible",
  invalid_href: "admin_menu_bottom_err_invalid_href",
  invalid_label: "admin_menu_bottom_err_invalid_label",
  invalid_lucide_icon: "admin_menu_bottom_err_invalid_lucide_icon",
  fab_items_count: "admin_menu_bottom_err_fab_items_count",
  fab_min_one_visible: "admin_menu_bottom_err_fab_min_visible",
  invalid_fab_item: "admin_menu_bottom_err_invalid_fab_item",
  duplicate_fab_id: "admin_menu_bottom_err_invalid_fab_item",
  invalid_json: "admin_menu_bottom_err_save",
  table_missing: "admin_menu_bottom_err_table_missing",
  forbidden: "admin_menu_bottom_err_forbidden",
  supabase_unconfigured: "admin_menu_bottom_err_supabase",
};

export function resolveAdminBottomNavApiError(
  t: (key: MessageKey) => string,
  err: string | undefined,
  fallbackKey: MessageKey
): string {
  if (!err) return t(fallbackKey);
  const hint = BOTTOM_NAV_SAVE_ERROR_KEYS[err];
  return hint ? t(hint) : err;
}

export function bottomNavPresetLabelKey(
  value: string,
  map: Record<string, MessageKey>,
  fallback: MessageKey = "admin_menu_bottom_preset_custom"
): MessageKey {
  return map[value] ?? fallback;
}

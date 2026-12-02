import {
  BOTTOM_NAV_BUILTIN_IDS,
  BOTTOM_NAV_ICON_KEYS,
  BOTTOM_NAV_ITEMS,
  resolveBuiltinBottomNavLabelKey,
  type BottomNavBuiltinTabId,
  type BottomNavIconKey,
  type BottomNavItemConfig,
} from "@/lib/main-menu/bottom-nav-config";
import type { MainBottomNavAdminRow, MainBottomNavStoredItem, MainBottomNavStoredPayload } from "@/lib/main-menu/main-bottom-nav-types";
import { isLucideBottomNavIconName } from "@/lib/main-menu/lucide-bottom-nav-icon-registry";
import {
  FAB_ITEM_ID_RE,
  MAIN_BOTTOM_NAV_FAB_MAX_ITEMS,
  type MainBottomNavFabStoredConfig,
  type MainBottomNavFabStoredItem,
} from "@/lib/main-menu/main-bottom-nav-fab-types";
import { getDefaultDeliveryFabConfig } from "@/lib/main-menu/resolve-main-bottom-nav-fab";

const BUILTIN_SET = new Set<string>(BOTTOM_NAV_BUILTIN_IDS);

const ICON_SET = new Set<string>(BOTTOM_NAV_ICON_KEYS);

const MAX_ITEMS = 10;

const CUSTOM_TAB_ID_RE = /^custom_[a-zA-Z0-9_-]{1,40}$/;

export function isBuiltinBottomNavTabId(id: string): id is BottomNavBuiltinTabId {
  return BUILTIN_SET.has(id);
}

export function isCustomBottomNavTabId(id: string): boolean {
  return CUSTOM_TAB_ID_RE.test(id);
}

export function generateCustomBottomNavTabId(): string {
  return `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function isIconKey(v: unknown): v is BottomNavIconKey {
  return typeof v === "string" && ICON_SET.has(v);
}

/** 내부 경로만 허용 (오픈 리다이렉트 방지). `?section=chats` 등 안전한 쿼리만. */
export function isSafeMainBottomNavHref(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const t = v.trim();
  if (t.length === 0 || t.length > 200) return false;
  if (!t.startsWith("/")) return false;
  if (t.includes("//") || t.includes("..")) return false;
  const q = t.indexOf("?");
  const path = q >= 0 ? t.slice(0, q) : t;
  const query = q >= 0 ? t.slice(q + 1) : "";
  if (!/^\/[A-Za-z0-9/_-]*$/.test(path)) return false;
  if (query.length > 0) {
    if (query.length > 120) return false;
    if (!/^[a-zA-Z0-9_.=&%-]+$/.test(query)) return false;
    if (query.includes("..")) return false;
  }
  return true;
}

/** 하단 메신저 탭은 항상 미읽음 Chat 인박스로 진입(B list SSOT). 허브 경로면 쿼리 무시하고 통일 */
function normalizeBuiltinMessengerTabHref(tabId: string, href: string): string {
  if (tabId !== "chat") return href;
  const basePath = href.split("?")[0]?.trim() ?? "";
  if (basePath !== "/community-messenger") return href;
  return "/community-messenger?section=chats&inbox=unread";
}

function trimLabel(v: unknown, fallback: string): string {
  if (typeof v !== "string") return fallback;
  const t = v.trim().slice(0, 24);
  return t.length > 0 ? t : fallback;
}

function cloneDefaults(): BottomNavItemConfig[] {
  return BOTTOM_NAV_ITEMS.map((row) => ({ ...row }));
}

function defaultById(): Map<BottomNavBuiltinTabId, BottomNavItemConfig> {
  const m = new Map<BottomNavBuiltinTabId, BottomNavItemConfig>();
  for (const row of BOTTOM_NAV_ITEMS) m.set(row.id as BottomNavBuiltinTabId, { ...row });
  return m;
}

function optTwClass(v: unknown, base: string | undefined): string | undefined {
  if (typeof v !== "string") return base;
  const t = v.trim();
  if (t.length === 0 || t.length > 120) return base;
  return t;
}

function isValidTabId(id: string): boolean {
  return isBuiltinBottomNavTabId(id) || isCustomBottomNavTabId(id);
}

function mergeFabItem(raw: unknown): MainBottomNavFabStoredItem | null {
  if (raw == null || typeof raw !== "object") return null;
  const r = raw as MainBottomNavFabStoredItem;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  if (!FAB_ITEM_ID_RE.test(id)) return null;
  const href = isSafeMainBottomNavHref(r.href) ? r.href.trim() : null;
  if (!href) return null;
  const icon = isIconKey(r.icon) ? r.icon : "home";
  const label = trimLabel(r.label, "메뉴");
  return {
    id,
    visible: r.visible !== false,
    label,
    href,
    icon,
    ...(r.openInNewTab ? { openInNewTab: true } : {}),
    ...(isLucideBottomNavIconName(r.lucideIcon) ? { lucideIcon: r.lucideIcon } : {}),
  };
}

function mergeFabConfig(raw: unknown): MainBottomNavFabStoredConfig | undefined {
  if (raw == null || typeof raw !== "object") return undefined;
  const r = raw as MainBottomNavFabStoredConfig;
  if (r.enabled !== true) return undefined;
  if (!Array.isArray(r.items) || r.items.length === 0) return undefined;
  const items: MainBottomNavFabStoredItem[] = [];
  for (const item of r.items) {
    const merged = mergeFabItem(item);
    if (merged) items.push(merged);
  }
  if (items.length === 0) return undefined;
  return { enabled: true, items: items.slice(0, MAIN_BOTTOM_NAV_FAB_MAX_ITEMS) };
}

function resolveRowFab(tabId: string, raw: MainBottomNavStoredItem): MainBottomNavFabStoredConfig | undefined {
  if (raw.fab != null && typeof raw.fab === "object") {
    if (raw.fab.enabled !== true) return { enabled: false, items: [] };
    const merged = mergeFabConfig(raw.fab);
    return merged ?? { enabled: false, items: [] };
  }
  if (tabId === "stores") return getDefaultDeliveryFabConfig();
  return undefined;
}

function mergeRow(base: BottomNavItemConfig, raw: MainBottomNavStoredItem): MainBottomNavAdminRow {
  /**
   * 내장 `home` 은 2026-11-09 부터 앱 홈(`/home`). 예전 저장값(`home`=거래 `/market`·TRADE·거래 아이콘)은
   * 의미가 바뀌었으므로 경로·라벨·아이콘을 코드 기본값으로 되돌린다(보이기·순서만 저장값 유지).
   */
  const legacyTradeHome =
    base.id === "home" &&
    (String(raw.href ?? "").split("?")[0]?.trim().startsWith("/market") ||
      String(raw.label ?? "").trim().toUpperCase() === "TRADE" ||
      raw.icon === "trade");
  const hrefRaw = !legacyTradeHome && isSafeMainBottomNavHref(raw.href) ? raw.href.trim() : base.href;
  const href = normalizeBuiltinMessengerTabHref(base.id, hrefRaw);
  /**
   * 기본 탭 이름은 언어 키(`labelKey`)로 그린다 — 앱 언어에 따라 자동. 저장값의 이름은 앱에 나오지 않으므로
   * 기본 이름으로 고정한다 (플랫폼 감사 v3 §3-8 · 어드민 화면은 기본 탭 이름 칸을 읽기 전용으로 둔다).
   */
  const labelKey = resolveBuiltinBottomNavLabelKey(base.id) ?? base.labelKey;
  const label = legacyTradeHome || labelKey ? base.label : trimLabel(raw.label, base.label);
  const icon: BottomNavIconKey = !legacyTradeHome && isIconKey(raw.icon) ? raw.icon : base.icon;
  return {
    id: base.id,
    href,
    label,
    labelKey,
    icon,
    iconSizeClass: optTwClass(raw.iconSizeClass, base.iconSizeClass),
    labelInactiveExtraClass: optTwClass(raw.labelInactiveExtraClass, base.labelInactiveExtraClass),
    labelActiveExtraClass: optTwClass(raw.labelActiveExtraClass, base.labelActiveExtraClass),
    iconInactiveClass: optTwClass(raw.iconInactiveClass, base.iconInactiveClass),
    iconActiveClass: optTwClass(raw.iconActiveClass, base.iconActiveClass),
    labelInactiveClass: optTwClass(raw.labelInactiveClass, base.labelInactiveClass),
    labelActiveClass: optTwClass(raw.labelActiveClass, base.labelActiveClass),
    labelSizeClass: optTwClass(raw.labelSizeClass, base.labelSizeClass),
    labelFontFamilyClass: optTwClass(raw.labelFontFamilyClass, base.labelFontFamilyClass),
    activeShellClass: optTwClass(raw.activeShellClass, base.activeShellClass),
    openInNewTab: raw.openInNewTab === true,
    lucideIcon: isLucideBottomNavIconName(raw.lucideIcon) ? raw.lucideIcon : undefined,
    visible: raw.visible !== false,
    fab: resolveRowFab(base.id, raw),
  };
}

function mergeCustomRow(raw: MainBottomNavStoredItem): MainBottomNavAdminRow | null {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isCustomBottomNavTabId(id)) return null;
  const href = isSafeMainBottomNavHref(raw.href) ? raw.href.trim() : "/philife";
  const icon = isIconKey(raw.icon) ? raw.icon : "home";
  /** 이름 빈 칸 → 저장값은 비워 두고 화면은 키(언어 재감사 2026-11-27) */
  const label = trimLabel(raw.label, "");
  return {
    id,
    href,
    label,
    ...(label ? {} : { labelKey: "nav_new_menu" as const }),
    icon,
    iconSizeClass: optTwClass(raw.iconSizeClass, undefined),
    labelInactiveExtraClass: optTwClass(raw.labelInactiveExtraClass, undefined),
    labelActiveExtraClass: optTwClass(raw.labelActiveExtraClass, undefined),
    iconInactiveClass: optTwClass(raw.iconInactiveClass, undefined),
    iconActiveClass: optTwClass(raw.iconActiveClass, undefined),
    labelInactiveClass: optTwClass(raw.labelInactiveClass, undefined),
    labelActiveClass: optTwClass(raw.labelActiveClass, undefined),
    labelSizeClass: optTwClass(raw.labelSizeClass, undefined),
    labelFontFamilyClass: optTwClass(raw.labelFontFamilyClass, undefined),
    activeShellClass: optTwClass(raw.activeShellClass, undefined),
    openInNewTab: raw.openInNewTab === true,
    lucideIcon: isLucideBottomNavIconName(raw.lucideIcon) ? raw.lucideIcon : undefined,
    visible: raw.visible !== false,
    fab: resolveRowFab(id, raw),
  };
}
export function resolveMainBottomNavAdminRows(valueJson: unknown): MainBottomNavAdminRow[] {
  const fallback = getDefaultMainBottomNavAdminRows();
  if (valueJson == null || typeof valueJson !== "object") {
    return fallback;
  }

  const items = (valueJson as MainBottomNavStoredPayload).items;
  if (!Array.isArray(items) || items.length === 0) {
    return fallback;
  }

  const defaults = defaultById();
  const ordered: MainBottomNavAdminRow[] = [];

  for (const raw of items) {
    if (raw == null || typeof raw !== "object") continue;
    const id = String((raw as MainBottomNavStoredItem).id ?? "").trim();
    if (!isValidTabId(id)) continue;

    if (isBuiltinBottomNavTabId(id)) {
      const base = defaults.get(id);
      if (base) ordered.push(mergeRow(base, raw as MainBottomNavStoredItem));
    } else {
      const row = mergeCustomRow({ ...(raw as MainBottomNavStoredItem), id });
      if (row) ordered.push(row);
    }
  }

  if (ordered.length === 0) return fallback;

  /**
   * 저장본에서 내장 탭 **행**을 통째로 삭제한 경우(예: 내정보 `my`) — 순서 유지·누락분만 `BOTTOM_NAV_ITEMS` 순으로 끝에 채움.
   * `custom_*` 가 하나라도 있으면 운영자가 의도적으로 탭 수를 줄인 것으로 보고 자동 삽입하지 않음.
   */
  const hasCustomTab = ordered.some((r) => isCustomBottomNavTabId(r.id));
  if (!hasCustomTab) {
    const presentIds = new Set<string>(ordered.map((r) => r.id));
    for (const baseRow of BOTTOM_NAV_ITEMS) {
      const bid = baseRow.id;
      if (!isBuiltinBottomNavTabId(bid)) continue;
      if (presentIds.has(bid)) continue;
      const base = defaults.get(bid);
      if (!base) continue;
      ordered.push({ ...base, visible: true });
      presentIds.add(bid);
    }
  }

  return ordered;
}

/** 앱 하단 탭: 노출 항목만, 순서 유지 */
export function resolveMainBottomNavDisplayItems(valueJson: unknown): BottomNavItemConfig[] {
  return resolveMainBottomNavAdminRows(valueJson)
    .filter((r) => r.visible)
    .map(({ visible: _v, fab, ...rest }) => ({
      ...rest,
      labelKey: resolveBuiltinBottomNavLabelKey(rest.id) ?? rest.labelKey,
      ...(fab?.enabled ? { fab } : fab != null ? { fab: { enabled: false as const, items: [] } } : {}),
    }));
}

export function mainBottomNavAdminRowToStoredItem(merged: MainBottomNavAdminRow): MainBottomNavStoredItem {
  return {
    id: merged.id,
    visible: merged.visible,
    label: merged.label,
    href: merged.href,
    icon: merged.icon,
    iconSizeClass: merged.iconSizeClass,
    labelInactiveExtraClass: merged.labelInactiveExtraClass,
    labelActiveExtraClass: merged.labelActiveExtraClass,
    iconInactiveClass: merged.iconInactiveClass,
    iconActiveClass: merged.iconActiveClass,
    labelInactiveClass: merged.labelInactiveClass,
    labelActiveClass: merged.labelActiveClass,
    labelSizeClass: merged.labelSizeClass,
    labelFontFamilyClass: merged.labelFontFamilyClass,
    activeShellClass: merged.activeShellClass,
    ...(merged.openInNewTab ? { openInNewTab: true } : {}),
    ...(merged.lucideIcon ? { lucideIcon: merged.lucideIcon } : {}),
    ...(merged.fab?.enabled ? { fab: merged.fab } : merged.fab != null ? { fab: { enabled: false, items: [] } } : {}),
  };
}

function validateFabPayload(fab: unknown): { ok: true; fab: MainBottomNavFabStoredConfig } | { ok: false; error: string } {
  if (fab == null || typeof fab !== "object") return { ok: false, error: "invalid_fab" };
  const r = fab as MainBottomNavFabStoredConfig;
  if (r.enabled !== true) return { ok: false, error: "invalid_fab" };
  if (!Array.isArray(r.items)) return { ok: false, error: "invalid_fab_items" };
  if (r.items.length < 1 || r.items.length > MAIN_BOTTOM_NAV_FAB_MAX_ITEMS) {
    return { ok: false, error: "fab_items_count" };
  }
  const seen = new Set<string>();
  let visibleCount = 0;
  const normalized: MainBottomNavFabStoredItem[] = [];
  for (const raw of r.items) {
    const merged = mergeFabItem(raw);
    if (!merged) return { ok: false, error: "invalid_fab_item" };
    if (seen.has(merged.id)) return { ok: false, error: "duplicate_fab_id" };
    seen.add(merged.id);
    if (merged.visible) visibleCount += 1;
    normalized.push(merged);
  }
  if (visibleCount < 1) return { ok: false, error: "fab_min_one_visible" };
  return { ok: true, fab: { enabled: true, items: normalized } };
}

/** 저장 전 검증 — 1~10개, id 고유, 내장·custom_* 만, 최소 1개 노출 */
export function validateMainBottomNavPayload(body: unknown): { ok: true; payload: MainBottomNavStoredPayload } | { ok: false; error: string } {
  if (body == null || typeof body !== "object") return { ok: false, error: "invalid_body" };
  const items = (body as MainBottomNavStoredPayload).items;
  if (!Array.isArray(items)) return { ok: false, error: "items_required" };
  if (items.length < 1 || items.length > MAX_ITEMS) return { ok: false, error: "items_count" };

  const seen = new Set<string>();
  let visibleCount = 0;

  for (const raw of items) {
    if (raw == null || typeof raw !== "object") return { ok: false, error: "item_shape" };
    const id = String((raw as MainBottomNavStoredItem).id ?? "").trim();
    if (!isValidTabId(id)) return { ok: false, error: "invalid_id" };
    if (seen.has(id)) return { ok: false, error: "duplicate_id" };
    seen.add(id);

    const href = (raw as MainBottomNavStoredItem).href;
    if (href === undefined || href === null || !isSafeMainBottomNavHref(href)) return { ok: false, error: "invalid_href" };

    const icon = (raw as MainBottomNavStoredItem).icon;
    if (icon === undefined || icon === null || !isIconKey(icon)) return { ok: false, error: "invalid_icon" };

    const label = (raw as MainBottomNavStoredItem).label;
    if (typeof label !== "string" || label.trim().length === 0) return { ok: false, error: "invalid_label" };

    if ((raw as MainBottomNavStoredItem).visible !== false) visibleCount += 1;

    const lucideIcon = (raw as MainBottomNavStoredItem).lucideIcon;
    if (lucideIcon != null && lucideIcon !== "" && !isLucideBottomNavIconName(lucideIcon)) {
      return { ok: false, error: "invalid_lucide_icon" };
    }

    const fabRaw = (raw as MainBottomNavStoredItem).fab;
    if (fabRaw != null && (fabRaw as MainBottomNavFabStoredConfig).enabled === true) {
      const fabValidated = validateFabPayload(fabRaw);
      if (!fabValidated.ok) return { ok: false, error: fabValidated.error };
    }
  }

  if (visibleCount < 1) return { ok: false, error: "min_one_visible" };

  const defaults = defaultById();
  const normalized: MainBottomNavStoredItem[] = items.map((raw) => {
    const r = raw as MainBottomNavStoredItem;
    const id = String(r.id).trim();
    if (isBuiltinBottomNavTabId(id)) {
      const base = defaults.get(id)!;
      return mainBottomNavAdminRowToStoredItem(mergeRow(base, r));
    }
    const custom = mergeCustomRow(r);
    if (!custom) return { id, visible: true, label: "메뉴", href: "/philife", icon: "home" as BottomNavIconKey };
    return mainBottomNavAdminRowToStoredItem(custom);
  });

  return { ok: true, payload: { items: normalized } };
}

export function getDefaultMainBottomNavAdminRows(): MainBottomNavAdminRow[] {
  return cloneDefaults().map((row) => ({
    ...row,
    visible: true,
    ...(row.id === "stores" ? { fab: getDefaultDeliveryFabConfig() } : {}),
  }));
}

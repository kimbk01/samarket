/**
 * ARO-RST-001 — Selective Reset scope matrix (Domain ↔ existing planner/executor).
 * Selection layer only — no parallel reset authority.
 *
 * Status meanings:
 * - SUPPORTED: checkbox enabled; planner/executor can act when explicit IDs present
 * - PARTIAL: selectable but limited (e.g. Auth-only for members, terminal ads for stores)
 * - BLOCKED: shown disabled; finance/safety gate — never force into select-all
 * - NOT_SUPPORTED: shown disabled; no safe executor path — never fake-enable
 */

import { translate, type MessageKey } from "@/lib/i18n/messages";

export const PRELAUNCH_RESET_SELECTIVE_SCOPE_KEYS = [
  "members",
  "stores",
  "community_posts",
  "community_comments",
  "trade_content",
  "chat",
  "friend",
  "orders",
  "delivery_ads",
  "feed_ads",
  "popup",
  "coupons",
  "gifts",
  "support",
  "notifications",
  "point",
  "coin",
  "cash",
  "settlement",
  "storage",
  "auth",
] as const;

export type PrelaunchResetSelectiveScope = (typeof PRELAUNCH_RESET_SELECTIVE_SCOPE_KEYS)[number];

export type PrelaunchResetSelectiveSupport =
  | "SUPPORTED"
  | "PARTIAL"
  | "BLOCKED"
  | "NOT_SUPPORTED";

export type PrelaunchResetSelectiveMatrixRow = {
  key: PrelaunchResetSelectiveScope;
  group: "members_stores" | "content" | "commerce" | "ads" | "other" | "derived";
  labelKo: string;
  labelEn: string;
  support: PrelaunchResetSelectiveSupport;
  /** Eligible for 「전체 선택」 — SUPPORTED|PARTIAL only. */
  selectAllEligible: boolean;
  dbOwner: string;
  dependencies: string;
  financeRisk: "none" | "gate" | "block";
  storage: "derived" | "none" | "n/a";
  auth: "derived" | "none" | "n/a";
  protection: string;
  executionSupport: string;
  reasonKo: string;
  reasonEn: string;
  labelKey: MessageKey;
  reasonKey: MessageKey;
};

type PrelaunchResetSelectiveMatrixDef = Omit<
  PrelaunchResetSelectiveMatrixRow,
  "labelKo" | "labelEn" | "reasonKo" | "reasonEn"
>;

const PRELAUNCH_RESET_SELECTIVE_MATRIX_DEFS: readonly PrelaunchResetSelectiveMatrixDef[] = [
  {
    key: "members",
    group: "members_stores",
    labelKey: "admin_s7sb_reset_members_label",
    support: "PARTIAL",
    selectAllEligible: true,
    dbOwner: "profiles (+ linked content via memberIds)",
    dependencies: "content, notifications, support, auth, storage refs",
    financeRisk: "gate",
    storage: "derived",
    auth: "derived",
    protection: "current admin / active admin / MASTER always protected",
    executionSupport:
      "ARO-RST-COV-001: Explicit memberIds gate Auth/content/notifications/support. profiles row DELETE still not executed (finance/FK safety).",
    reasonKey: "admin_s7sb_reset_members_reason",
  },
  {
    key: "stores",
    group: "members_stores",
    labelKey: "admin_s7sb_reset_stores_label",
    support: "PARTIAL",
    selectAllEligible: true,
    dbOwner: "stores / store_owners (selector)",
    dependencies: "catalog, orders, coin/cash, ads, support, storage",
    financeRisk: "gate",
    storage: "derived",
    auth: "none",
    protection: "finance/order/gift gates; no force delete",
    executionSupport:
      "ARO-RST-COV-001: Explicit storeIds gate ads/coupons/support/storage. stores row DELETE not executed when finance/orders present.",
    reasonKey: "admin_s7sb_reset_stores_reason",
  },
  {
    key: "community_posts",
    group: "content",
    labelKey: "admin_s7sb_reset_community_posts_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "community_posts",
    dependencies: "images storage; reports scoped separately",
    financeRisk: "none",
    storage: "derived",
    auth: "none",
    protection: "explicit contentIds and/or author memberIds only",
    executionSupport: "DB DELETE community_posts by id and/or user_id when scoped",
    reasonKey: "admin_s7sb_reset_community_posts_reason",
  },
  {
    key: "community_comments",
    group: "content",
    labelKey: "admin_s7sb_reset_community_comments_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "community_comments",
    dependencies: "parent post preserved when comments-only",
    financeRisk: "none",
    storage: "none",
    auth: "none",
    protection: "explicit commentIds and/or author memberIds",
    executionSupport: "ARO-RST-COV-001: DB DELETE community_comments; parent posts kept",
    reasonKey: "admin_s7sb_reset_community_comments_reason",
  },
  {
    key: "trade_content",
    group: "content",
    labelKey: "admin_s7sb_reset_trade_content_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "posts",
    dependencies: "images storage",
    financeRisk: "none",
    storage: "derived",
    auth: "none",
    protection: "explicit contentIds and/or author memberIds",
    executionSupport: "DB DELETE posts (Cut H)",
    reasonKey: "admin_s7sb_reset_trade_content_reason",
  },
  {
    key: "chat",
    group: "content",
    labelKey: "admin_s7sb_reset_chat_label",
    support: "PARTIAL",
    selectAllEligible: true,
    dbOwner: "community_messenger_rooms",
    dependencies: "soft tombstone; trade/order detach-only",
    financeRisk: "gate",
    storage: "none",
    auth: "none",
    protection: "trade / store_order never wiped; B4 soft for general_direct/group",
    executionSupport:
      "B4: UPDATE deleted_at soft tombstone for general_direct|group by explicit chatRoomIds — hard DELETE forbidden in Prelaunch default",
    reasonKey: "admin_s7sb_reset_chat_reason",
  },
  {
    key: "friend",
    group: "content",
    labelKey: "admin_s7sb_reset_friend_label",
    support: "NOT_SUPPORTED",
    selectAllEligible: false,
    dbOwner: "user_social_relations",
    dependencies: "profiles endpoints only — never chat/rooms/finance",
    financeRisk: "none",
    storage: "none",
    auth: "none",
    protection: "B5 Reset SSOT · either_endpoint; chat/member/finance preserved",
    executionSupport:
      "Data Reset SSOT: lib/admin/data-reset (friend:user either_endpoint · friend:all). Prelaunch selective checkbox remains NOT_SUPPORTED — use /admin/system/data-reset.",
    reasonKey: "admin_s7sb_reset_friend_reason",
  },
  {
    key: "orders",
    group: "commerce",
    labelKey: "admin_s7sb_reset_orders_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "store_orders",
    dependencies: "payments, settlements, coin/cash",
    financeRisk: "block",
    storage: "none",
    auth: "none",
    protection: "settled/completed blocked by default",
    executionSupport: "Count gate only — never selective wipe",
    reasonKey: "admin_s7sb_reset_orders_reason",
  },
  {
    key: "delivery_ads",
    group: "ads",
    labelKey: "admin_s7sb_reset_delivery_ads_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "delivery_ad_campaigns",
    dependencies: "creatives storage; inventory registry protected",
    financeRisk: "gate",
    storage: "derived",
    auth: "none",
    protection: "registry/placement never deleted",
    executionSupport: "DB DELETE campaigns by id; storeId + terminal status only",
    reasonKey: "admin_s7sb_reset_delivery_ads_reason",
  },
  {
    key: "feed_ads",
    group: "ads",
    labelKey: "admin_s7sb_reset_feed_ads_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "feed_ad_campaigns / feed_ad_requests",
    dependencies: "creatives; holds CASCADE from request; Point ledger preserved",
    financeRisk: "gate",
    storage: "none",
    auth: "none",
    protection: "point_ledger never deleted",
    executionSupport:
      "ARO-RST-COV-001: DELETE feed campaigns/requests by explicit IDs; Point ledger preserved",
    reasonKey: "admin_s7sb_reset_feed_ads_reason",
  },
  {
    key: "popup",
    group: "ads",
    labelKey: "admin_s7sb_reset_popup_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "platform_popup_campaigns / platform_popup_owner_requests",
    dependencies: "creatives CASCADE; Cash ledger preserved",
    financeRisk: "gate",
    storage: "none",
    auth: "none",
    protection: "business_cash_* never deleted",
    executionSupport:
      "ARO-RST-COV-001: DELETE popup campaigns/requests by explicit IDs; Cash ledger preserved",
    reasonKey: "admin_s7sb_reset_popup_reason",
  },
  {
    key: "coupons",
    group: "other",
    labelKey: "admin_s7sb_reset_coupons_label",
    support: "PARTIAL",
    selectAllEligible: true,
    dbOwner: "store_coupon_campaigns",
    dependencies: "entitlements; redemptions block campaign delete",
    financeRisk: "gate",
    storage: "none",
    auth: "none",
    protection: "campaigns with redemptions blocked; Gift ≠ Coupon",
    executionSupport:
      "ARO-RST-COV-001: DELETE unused campaigns (0 redemptions) after entitlements; Gift remains BLOCKED",
    reasonKey: "admin_s7sb_reset_coupons_reason",
  },
  {
    key: "gifts",
    group: "other",
    labelKey: "admin_s7sb_reset_gifts_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "gift_certificate_instances",
    dependencies: "cash-like value",
    financeRisk: "block",
    storage: "none",
    auth: "none",
    protection: "gift_value_present_block",
    executionSupport: "Always BLOCK when rows present",
    reasonKey: "admin_s7sb_reset_gifts_reason",
  },
  {
    key: "support",
    group: "other",
    labelKey: "admin_s7sb_reset_support_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "support_cases",
    dependencies: "support_messages CASCADE",
    financeRisk: "none",
    storage: "none",
    auth: "none",
    protection: "explicit case ids and/or member/store scoped — no global inbox wipe",
    executionSupport:
      "ARO-RST-COV-001: DELETE support_cases by supportCaseIds and/or requester/store selectors",
    reasonKey: "admin_s7sb_reset_support_reason",
  },
  {
    key: "notifications",
    group: "other",
    labelKey: "admin_s7sb_reset_notifications_label",
    support: "PARTIAL",
    selectAllEligible: true,
    dbOwner: "notification_events",
    dependencies: "member-scoped events only",
    financeRisk: "none",
    storage: "none",
    auth: "none",
    protection: "no device wipe; no admin campaign wipe",
    executionSupport:
      "ARO-RST-COV-001: DELETE notification_events for explicit memberIds only",
    reasonKey: "admin_s7sb_reset_notifications_reason",
  },
  {
    key: "point",
    group: "other",
    labelKey: "admin_s7sb_reset_point_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "point_ledger / point_charge_requests",
    dependencies: "member finance",
    financeRisk: "block",
    storage: "n/a",
    auth: "n/a",
    protection: "finance_rows_present_block",
    executionSupport: "Gate only",
    reasonKey: "admin_s7sb_reset_point_reason",
  },
  {
    key: "coin",
    group: "other",
    labelKey: "admin_s7sb_reset_coin_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "store_economic_point_accounts / store_economic_point_ledger",
    dependencies: "store finance",
    financeRisk: "block",
    storage: "n/a",
    auth: "n/a",
    protection: "finance gate",
    executionSupport: "Gate only",
    reasonKey: "admin_s7sb_reset_coin_reason",
  },
  {
    key: "cash",
    group: "other",
    labelKey: "admin_s7sb_reset_cash_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "business_cash_*",
    dependencies: "store finance",
    financeRisk: "block",
    storage: "n/a",
    auth: "n/a",
    protection: "finance gate",
    executionSupport: "Gate only",
    reasonKey: "admin_s7sb_reset_cash_reason",
  },
  {
    key: "settlement",
    group: "other",
    labelKey: "admin_s7sb_reset_settlement_label",
    support: "BLOCKED",
    selectAllEligible: false,
    dbOwner: "store_settlements",
    dependencies: "orders/payments",
    financeRisk: "block",
    storage: "n/a",
    auth: "n/a",
    protection: "settled money",
    executionSupport: "Never selective wipe",
    reasonKey: "admin_s7sb_reset_settlement_reason",
  },
  {
    key: "storage",
    group: "derived",
    labelKey: "admin_s7sb_reset_storage_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "storage.objects (entity-derived)",
    dependencies: "selected entity refs only",
    financeRisk: "none",
    storage: "derived",
    auth: "none",
    protection: "bucket-wide purge forbidden",
    executionSupport: "Remove planned bucket/path only",
    reasonKey: "admin_s7sb_reset_storage_reason",
  },
  {
    key: "auth",
    group: "derived",
    labelKey: "admin_s7sb_reset_auth_label",
    support: "SUPPORTED",
    selectAllEligible: true,
    dbOwner: "auth.users",
    dependencies: "members scope + EXPLICIT_SAFE_MEMBER",
    financeRisk: "none",
    storage: "none",
    auth: "derived",
    protection: "protected admin always PRESERVE/BLOCKED",
    executionSupport: "@manual.local + non-protected DELETE only",
    reasonKey: "admin_s7sb_reset_auth_reason",
  },
] as const;

/** 화면 문구(labelKo/En·reasonKo/En)는 카탈로그 키에서 읽을 때 꺼낸다 (getter — 어드민 문구 묶음 등록 뒤에 읽힘). */
export const PRELAUNCH_RESET_SELECTIVE_MATRIX: readonly PrelaunchResetSelectiveMatrixRow[] =
  PRELAUNCH_RESET_SELECTIVE_MATRIX_DEFS.map((d) => ({
    ...d,
    get labelKo() {
      return translate("ko", d.labelKey);
    },
    get labelEn() {
      return translate("en", d.labelKey);
    },
    get reasonKo() {
      return translate("ko", d.reasonKey);
    },
    get reasonEn() {
      return translate("en", d.reasonKey);
    },
  }));

const KEY_SET = new Set<string>(PRELAUNCH_RESET_SELECTIVE_SCOPE_KEYS);

export function isPrelaunchResetSelectiveScope(v: string): v is PrelaunchResetSelectiveScope {
  return KEY_SET.has(v);
}

export function matrixRowForScope(
  key: PrelaunchResetSelectiveScope
): PrelaunchResetSelectiveMatrixRow {
  const row = PRELAUNCH_RESET_SELECTIVE_MATRIX.find((r) => r.key === key);
  if (!row) throw new Error(`missing selective matrix row: ${key}`);
  return row;
}

/** Scopes allowed in select-all / request body (SUPPORTED + PARTIAL only). */
export function selectAllEligibleScopes(): PrelaunchResetSelectiveScope[] {
  return PRELAUNCH_RESET_SELECTIVE_MATRIX.filter((r) => r.selectAllEligible).map((r) => r.key);
}

export function normalizeSelectedScopes(
  raw: unknown,
  opts?: { allowEmpty?: boolean }
): PrelaunchResetSelectiveScope[] {
  const eligible = new Set(selectAllEligibleScopes());
  const list = Array.isArray(raw) ? raw : [];
  const out: PrelaunchResetSelectiveScope[] = [];
  for (const x of list) {
    const k = String(x ?? "").trim();
    if (!isPrelaunchResetSelectiveScope(k)) continue;
    if (!eligible.has(k)) continue; // drop BLOCKED / NOT_SUPPORTED
    if (!out.includes(k)) out.push(k);
  }
  out.sort();
  if (out.length === 0 && !opts?.allowEmpty) {
    // Legacy callers: empty scopes mean "preset-driven" (planner fills default).
    return [];
  }
  return out;
}

/**
 * When UI omits selectedScopes, infer from preset includes so existing API clients
 * keep working (CUT H/I contracts).
 */
export function defaultScopesForPreset(includes: readonly string[]): PrelaunchResetSelectiveScope[] {
  const s = new Set<PrelaunchResetSelectiveScope>();
  if (includes.includes("MEMBER")) s.add("members");
  if (includes.includes("STORE") || includes.includes("OWNER")) s.add("stores");
  if (includes.includes("TRADE")) s.add("trade_content");
  if (includes.includes("COMMUNITY")) {
    s.add("community_posts");
    s.add("community_comments");
  }
  if (includes.includes("ADS_DELIVERY")) s.add("delivery_ads");
  if (includes.includes("ADS_FEED")) s.add("feed_ads");
  if (includes.includes("POPUP")) s.add("popup");
  if (includes.includes("SUPPORT")) s.add("support");
  if (includes.includes("MESSENGER")) s.add("chat");
  if (includes.includes("COUPON")) s.add("coupons");
  if (includes.includes("NOTIFICATIONS")) s.add("notifications");
  s.add("storage");
  if (includes.includes("MEMBER")) s.add("auth");
  return [...s].sort();
}

export function scopeAllowsTradeContent(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("trade_content");
}

export function scopeAllowsCommunityPosts(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("community_posts");
}

export function scopeAllowsCommunityComments(
  scopes: readonly PrelaunchResetSelectiveScope[]
): boolean {
  return scopes.includes("community_comments");
}

export function scopeAllowsDeliveryAds(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("delivery_ads");
}

export function scopeAllowsFeedAds(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("feed_ads");
}

export function scopeAllowsPopup(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("popup");
}

export function scopeAllowsCoupons(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("coupons");
}

export function scopeAllowsSupport(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("support");
}

export function scopeAllowsNotifications(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("notifications");
}

export function scopeAllowsChat(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("chat");
}

export function scopeAllowsMembers(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("members");
}

export function scopeAllowsStores(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("stores");
}

export function scopeAllowsStorage(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("storage");
}

export function scopeAllowsAuth(scopes: readonly PrelaunchResetSelectiveScope[]): boolean {
  return scopes.includes("auth");
}

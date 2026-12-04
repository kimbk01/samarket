/**
 * Single-store admin read for Business Control Center.
 * Reuses fee resolve + delivery distance SSOT — no parallel writers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveEffectiveStoreDistancePolicy } from "@/lib/delivery/evaluate-delivery-serviceability";
import { loadDeliveryServiceabilityRuntimeContext } from "@/lib/delivery/load-delivery-serviceability-runtime";
import {
  resolveCommerceForStatusControl,
} from "@/lib/admin-business/build-store-status-control";
import {
  loadBusinessCcKpiSummary,
  type BusinessCcKpiSummary,
} from "@/lib/admin-business/load-business-cc-kpi";
import {
  presentSettlementKind,
  storeCommissionAttentionSignals,
  presentStoreOpenKind,
  resolveBusinessOpsOwnerIdentity,
  taxonomyName,
  formatOpsDetailAddressLine,
  type BusinessOpsOpenKind,
  type BusinessOpsSettlementKind,
} from "@/lib/admin-business/business-ops-presentation";
import { parseCommerceExtrasFromHoursJson } from "@/lib/stores/store-commerce-extras";
import { resolveEffectiveStoreFeePolicy } from "@/lib/stores/store-fee-policy-resolve";
import {
  CONFIRMED_SALE_REVENUE_ORDER_SELECT,
  confirmedSaleRevenuePhp,
  type ConfirmedSaleRevenueOrderSnapshot,
} from "@/lib/stores/confirmed-sale-revenue";
import {
  STORE_ECONOMIC_POINT_ACCOUNTS_TABLE,
  STORE_ECONOMIC_POINT_LEDGER_TABLE,
} from "@/lib/stores/advertising/canonical-business-cash-contract";

import { auditReasonFromAfterJson, loadActorLabels } from "@/lib/admin-business/load-store-hub-summary";
import { manilaDateKey, manilaLastNDaysRangeUtc } from "@/lib/admin/metrics/manila-period";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type { BusinessCcKpiSummary };

export type BusinessCcSalesPermission = {
  allowed_to_sell: boolean;
  sales_status: string;
  approved_at: string | null;
  rejection_reason: string | null;
  suspension_reason: string | null;
} | null;

export type BusinessCcFeeSnapshot = {
  scope: string;
  policyId: string | null;
  policyName: string;
  feePercent: number;
  fixedFee: number;
  deliveryFeeMode: string;
  deliveryFeePercent: number;
  missing: boolean;
  /** Active store-scoped override row (for clear), if any */
  storeOverridePolicyId: string | null;
  storeOverrideFeePercent: number | null;
  /** 개별 수수료 정책 행 updated_at — PATCH expected_updated_at (CAS, 409 stale_policy) */
  storeOverrideUpdatedAt: string | null;
};

export type BusinessCcDeliverySnapshot = {
  deliveryAvailable: boolean | null;
  pickupAvailable: boolean | null;
  /** DB flag only — not Customer front-open */
  isOpen: boolean | null;
  /** resolveStoreFrontOpen SSOT (checkout) */
  frontOpenForCommerce: boolean;
  inBreak: boolean;
  hoursLabel: string | null;
  /** Free-text weekdays line from business_hours_json (Owner form) */
  weekdaysLabel: string | null;
  /** auto_business_hours.enabled */
  autoHoursEnabled: boolean | null;
  /** auto_business_hours.schedule_enforced */
  scheduleEnforced: boolean | null;
  /** business_hours_json.prep_time_minutes */
  prepTimeMinutes: number | null;
  breakRangeLabel: string | null;
  /**
   * CUSTOMER charged delivery fee (business_hours_json commerce extras).
   * NOT platform commission delivery_fee_mode on store_fee_policies.
   */
  customerDeliveryFeeMode: string | null;
  customerDeliveryFeePhp: number | null;
  customerMinOrderPhp: number | null;
  customerFreeDeliveryOverPhp: number | null;
  lat: number | null;
  lng: number | null;
  distancePolicyEnabled: boolean;
  applies: boolean;
  /** Effective radius km (NULL column → 10). */
  maxKm: number | null;
  /** Configured `stores.delivery_radius_km` (NULL when unconfigured). */
  deliveryRadiusKm: number | null;
  /** stores.updated_at for Admin operational visibility */
  updatedAt: string | null;
  policySource: string;
  storeOverrideMode: string | null;
  /** Legacy JSON override maxKm — not radius SSOT after CUT1. */
  storeOverrideMaxKm: number | null;
};

export type BusinessCcStats = {
  productCount: number;
  reviewCount: number;
};

export type BusinessCcOwner = {
  ownerUserId: string;
  displayLabel: string;
  username: string | null;
  handle: string | null;
  /** false when profiles resolve failed — never show UUID as name */
  identityOk?: boolean;
};

export type BusinessCcOpsOverview = {
  openKind: BusinessOpsOpenKind;
  settlementKind: BusinessOpsSettlementKind;
  categoryName: string;
  regionLine: string;
  ratingAvg: number | null;
  reviewCountFromStore: number;
  pointBalance: number | null;
  pointCommerceBlocked: boolean;
  recentPointCredit: number | null;
  recentPointDebit: number | null;
  todayOrderCount: number;
  todaySalesAmount: number;
  productActiveCount: number;
  productSoldOutCount: number;
  productInactiveCount: number;
  reportTotalCount: number;
  /** Last 7 local days — order count + payment sum (proven from store_orders). */
  trend7d: Array<{ day: string; orderCount: number; salesAmount: number }>;
};

export type BusinessCcAuditLog = {
  id: string;
  actionType: string;
  adminId: string;
  /** DEF-19 — 처리자 표시 이름 (profiles). 없으면 null — UUID 를 이름으로 쓰지 않는다. */
  actorLabel: string | null;
  /** admin | user | system */
  actorType: string;
  /** after_json 의 사유 (reason · action_memo · memo) */
  reason: string | null;
  note: string;
  createdAt: string;
};

/** E-6: 조회 실패 = null (호출부가 「확인 못 함」 표시 목록에 넣는다 — 0 으로 숨기지 않음). */
async function countRows(
  sb: SupabaseClient,
  table: string,
  storeId: string
): Promise<number | null> {
  const { count, error } = await sb
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("store_id", storeId);
  if (error) {
    console.error("[business-cc detail] count", table, error.message);
    return null;
  }
  return typeof count === "number" && Number.isFinite(count) ? count : 0;
}

/** M-4: 7일 추세 행 — 5,000건에서 말없이 자르지 않고 끝까지 읽는다(쪽 1,000건). 상한을 넘거나 실패하면 null. */
const TREND_PAGE = 1000;
const TREND_MAX_PAGES = 50;
async function loadTrendOrderRows(
  sb: SupabaseClient,
  storeId: string,
  fromIso: string
): Promise<Record<string, unknown>[] | null> {
  const out: Record<string, unknown>[] = [];
  for (let page = 0; page < TREND_MAX_PAGES; page += 1) {
    const from = page * TREND_PAGE;
    const { data, error } = await sb
      .from("store_orders")
      .select(`id, created_at, ${CONFIRMED_SALE_REVENUE_ORDER_SELECT}`)
      .eq("store_id", storeId)
      .gte("created_at", fromIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + TREND_PAGE - 1);
    if (error) {
      console.error("[business-cc detail] trend orders", error.message);
      return null;
    }
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    out.push(...batch);
    if (batch.length < TREND_PAGE) return out;
  }
  console.error("[business-cc detail] trend orders over cap", storeId);
  return null;
}

/** 화면이 「확인 못 함」 으로 보일 구역 (조회 실패) */
export type BusinessCcUnavailableSection =
  | "product_count"
  | "review_count"
  | "report_count"
  | "today_orders"
  | "trend"
  | "activity";

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v != null && v !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export async function loadBusinessControlCenterDetail(
  sb: SupabaseClient,
  storeId: string
): Promise<
  | {
      ok: true;
      store: Record<string, unknown>;
      owner: BusinessCcOwner;
      salesPermission: BusinessCcSalesPermission;
      stats: BusinessCcStats;
      kpi: BusinessCcKpiSummary;
      fee: BusinessCcFeeSnapshot;
      delivery: BusinessCcDeliverySnapshot;
      ops: BusinessCcOpsOverview;
      logs: BusinessCcAuditLog[];
      /** E-6: 조회에 실패한 구역 — 그 숫자·기록은 「확인 못 함」 */
      unavailable: BusinessCcUnavailableSection[];
    }
  | { ok: false; error: "store_not_found" | "load_failed"; message?: string }
> {
  const id = storeId.trim();
  if (!id) return { ok: false, error: "store_not_found" };

  const { data: store, error } = await sb
    .from("stores")
    .select(
      "*, store_categories ( name, name_en, slug ), store_topics ( name, name_en, slug )"
    )
    .eq("id", id)
    .maybeSingle();

  if (error) return { ok: false, error: "load_failed", message: dbErrorCode("load_failed", "[load-business-control-center-detail]", error) };
  if (!store) return { ok: false, error: "store_not_found" };

  const row = store as Record<string, unknown>;
  const ownerUserId = String(row.owner_user_id ?? "").trim();

  // M-4: 오늘·7일 = 필리핀(마닐라) 자정 기준 — 서버 시간대(`setHours(0,0,0,0)`)와 무관
  const manilaRange = manilaLastNDaysRangeUtc(7);
  const dayStart = manilaRange.todayStartIso;

  const [
    profRes,
    salesRes,
    productCount,
    reviewCount,
    feeResolved,
    storeFeeOverrideRes,
    svcCtx,
    auditRes,
    productActiveRes,
    productSoldOutRes,
    productInactiveRes,
    reportTotalRes,
    ledgerRes,
    coinBalRes,
    settleStatusRes,
    trendOrdersRes,
  ] = await Promise.all([
      ownerUserId
        ? sb
            .from("profiles")
            .select("display_name, nickname, username")
            .eq("id", ownerUserId)
            .maybeSingle()
        : Promise.resolve({ data: null as Record<string, unknown> | null, error: null }),
      sb
        .from("store_sales_permissions")
        .select("allowed_to_sell, sales_status, approved_at, rejection_reason, suspension_reason")
        .eq("store_id", id)
        .maybeSingle(),
      countRows(sb, "store_products", id),
      countRows(sb, "store_reviews", id),
      resolveEffectiveStoreFeePolicy(sb, {
        storeId: id,
        storeCategoryId:
          typeof row.store_category_id === "string" ? row.store_category_id : null,
        storeTopicId: typeof row.store_topic_id === "string" ? row.store_topic_id : null,
      }),
      sb
        .from("store_fee_policies")
        .select("id, fee_percent, is_active, is_archived, updated_at")
        .eq("store_id", id)
        .eq("is_active", true)
        .order("priority", { ascending: true })
        .limit(1)
        .maybeSingle()
        .then((res) =>
          res.error && /store_fee_policies|does not exist/i.test(res.error.message)
            ? { data: null, error: null }
            : res
        ),
      loadDeliveryServiceabilityRuntimeContext(sb),
      sb
        .from("audit_logs")
        .select("id, action, actor_type, actor_id, created_at, after_json")
        .eq("target_type", "store")
        .eq("target_id", id)
        .order("created_at", { ascending: false })
        .limit(50),
      sb
        .from("store_products")
        .select("id", { count: "exact", head: true })
        .eq("store_id", id)
        .eq("product_status", "active"),
      sb
        .from("store_products")
        .select("id", { count: "exact", head: true })
        .eq("store_id", id)
        .eq("product_status", "sold_out"),
      sb
        .from("store_products")
        .select("id", { count: "exact", head: true })
        .eq("store_id", id)
        .in("product_status", ["hidden", "blocked"]),
      countRows(sb, "store_reports", id),
      sb
        .from(STORE_ECONOMIC_POINT_LEDGER_TABLE)
        .select("amount, entry_kind, created_at")
        .eq("store_id", id)
        .order("created_at", { ascending: false })
        .limit(20),
      sb
        .from(STORE_ECONOMIC_POINT_ACCOUNTS_TABLE)
        .select("balance")
        .eq("store_id", id)
        .maybeSingle(),
      sb
        .from("store_sale_fee_obligations")
        .select("fee_outstanding_minor, adjustment_status")
        .eq("store_id", id)
        .or("fee_outstanding_minor.gt.0,adjustment_status.eq.review_required")
        .limit(20),
      // 오늘 주문은 이 7일 행에서 오늘(마닐라) 것만 센다 — 같은 주문을 두 번 읽지 않는다.
      loadTrendOrderRows(sb, id, manilaRange.rangeStartIso),
    ]);

  const ownerIdentity = resolveBusinessOpsOwnerIdentity({
    ownerUserId,
    displayName: profRes.data
      ? String((profRes.data as Record<string, unknown>).display_name ?? "")
      : null,
    nickname: profRes.data
      ? String((profRes.data as Record<string, unknown>).nickname ?? "")
      : null,
    username: profRes.data
      ? String((profRes.data as Record<string, unknown>).username ?? "")
      : null,
  });
  const displayLabel = ownerIdentity.ok ? ownerIdentity.label : "";
  const username = ownerIdentity.ok ? ownerIdentity.username : null;

  const salesRaw = salesRes.data as Record<string, unknown> | null;
  const salesPermission: BusinessCcSalesPermission = salesRaw
    ? {
        allowed_to_sell: Boolean(salesRaw.allowed_to_sell),
        sales_status: String(salesRaw.sales_status ?? ""),
        approved_at:
          typeof salesRaw.approved_at === "string" ? salesRaw.approved_at : null,
        rejection_reason:
          typeof salesRaw.rejection_reason === "string" ? salesRaw.rejection_reason : null,
        suspension_reason:
          typeof salesRaw.suspension_reason === "string"
            ? salesRaw.suspension_reason
            : null,
      }
    : null;

  const overrideRow = storeFeeOverrideRes.data as
    | {
        id?: string;
        fee_percent?: number | string;
        is_archived?: boolean | null;
        updated_at?: string | null;
      }
    | null;
  const overrideUsable =
    overrideRow &&
    typeof overrideRow.id === "string" &&
    !(overrideRow.is_archived === true);

  const fee: BusinessCcFeeSnapshot = {
    scope: feeResolved.scope,
    policyId: feeResolved.policyId,
    policyName: feeResolved.policyName,
    feePercent: feeResolved.feePercent,
    fixedFee: feeResolved.fixedFee,
    deliveryFeeMode: feeResolved.deliveryFeeMode,
    deliveryFeePercent: feeResolved.deliveryFeePercent,
    missing: feeResolved.scope === "missing_policy",
    storeOverridePolicyId: overrideUsable ? String(overrideRow.id) : null,
    storeOverrideFeePercent: overrideUsable
      ? Number(overrideRow.fee_percent) || 0
      : null,
    storeOverrideUpdatedAt:
      overrideUsable && typeof overrideRow.updated_at === "string" && overrideRow.updated_at.trim()
        ? overrideRow.updated_at
        : null,
  };

  const override = svcCtx.overrides.stores[id] ?? null;
  const distanceEffective = resolveEffectiveStoreDistancePolicy(
    svcCtx.policy,
    svcCtx.overrides,
    id,
    row.delivery_radius_km
  );

  const dbIsOpen = typeof row.is_open === "boolean" ? row.is_open : null;
  const commerce = resolveCommerceForStatusControl(row.business_hours_json, dbIsOpen);
  const extras = parseCommerceExtrasFromHoursJson(row.business_hours_json);
  const hoursRaw =
    row.business_hours_json &&
    typeof row.business_hours_json === "object" &&
    !Array.isArray(row.business_hours_json)
      ? (row.business_hours_json as Record<string, unknown>)
      : null;
  const weekdaysLabel = (() => {
    if (!hoursRaw) return null;
    const wd =
      typeof hoursRaw.weekdays === "string"
        ? hoursRaw.weekdays.trim()
        : typeof hoursRaw.weekdays_hours === "string"
          ? hoursRaw.weekdays_hours.trim()
          : "";
    return wd || null;
  })();
  const autoRec = (() => {
    if (!hoursRaw) return null;
    const a = hoursRaw.auto_business_hours;
    if (!a || typeof a !== "object" || Array.isArray(a)) return null;
    return a as Record<string, unknown>;
  })();
  const autoHoursEnabled = autoRec ? autoRec.enabled === true : null;
  const scheduleEnforced = autoRec ? autoRec.schedule_enforced === true : null;
  const autoHours = (() => {
    if (!autoRec || autoRec.enabled !== true || autoRec.schedule_enforced !== true) return null;
    const open = typeof autoRec.open === "string" ? autoRec.open.trim() : "";
    const close = typeof autoRec.close === "string" ? autoRec.close.trim() : "";
    if (!open || !close) return null;
    return `${open} ~ ${close}`;
  })();
  const prepTimeMinutes = (() => {
    if (!hoursRaw) return null;
    const raw = hoursRaw.prep_time_minutes ?? hoursRaw.prepTimeMinutes;
    return asFiniteNumber(raw);
  })();

  const delivery: BusinessCcDeliverySnapshot = {
    deliveryAvailable:
      typeof row.delivery_available === "boolean" ? row.delivery_available : null,
    pickupAvailable:
      typeof row.pickup_available === "boolean" ? row.pickup_available : null,
    isOpen: dbIsOpen,
    frontOpenForCommerce: commerce.isOpenForCommerce,
    inBreak: commerce.inBreak,
    hoursLabel: autoHours ?? weekdaysLabel,
    weekdaysLabel,
    autoHoursEnabled,
    scheduleEnforced,
    prepTimeMinutes,
    breakRangeLabel: commerce.breakConfigured ? commerce.breakRangeLabel || null : null,
    customerDeliveryFeeMode: extras.deliveryFeeMode,
    customerDeliveryFeePhp: extras.deliveryFeePhp,
    customerMinOrderPhp: extras.minOrderPhp,
    customerFreeDeliveryOverPhp: extras.freeDeliveryOverPhp,
    lat: asFiniteNumber(row.lat),
    lng: asFiniteNumber(row.lng),
    distancePolicyEnabled: Boolean(svcCtx.policy.enabled),
    applies: distanceEffective.applies,
    maxKm: distanceEffective.maxKm,
    deliveryRadiusKm:
      row.delivery_radius_km != null && Number.isFinite(Number(row.delivery_radius_km))
        ? Math.round(Number(row.delivery_radius_km) * 10) / 10
        : null,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
    policySource: distanceEffective.policySource,
    storeOverrideMode: override?.mode ?? null,
    storeOverrideMaxKm: override?.maxKm ?? null,
  };

  // E-6: 활동 기록 조회 실패를 「활동 없음」 으로 숨기지 않는다
  if (auditRes.error) console.error("[business-cc detail] audit logs", auditRes.error.message);
  const auditRows = (auditRes.error ? [] : auditRes.data ?? []) as Array<Record<string, unknown>>;
  const actorLabels = await loadActorLabels(
    sb,
    auditRows.map((r) => String(r.actor_id ?? ""))
  );
  const logs: BusinessCcAuditLog[] = auditRows.map((r) => ({
    id: String(r.id ?? ""),
    actionType: String(r.action ?? ""),
    adminId: String(r.actor_id ?? ""),
    actorLabel: actorLabels.get(String(r.actor_id ?? "")) ?? null,
    actorType: String(r.actor_type ?? "admin"),
    reason: auditReasonFromAfterJson(r.after_json),
    note: r.after_json ? JSON.stringify(r.after_json).slice(0, 200) : "",
    createdAt: String(r.created_at ?? ""),
  }));

  const unavailable: BusinessCcUnavailableSection[] = [];
  if (productCount == null) unavailable.push("product_count");
  if (reviewCount == null) unavailable.push("review_count");
  if (reportTotalRes == null) unavailable.push("report_count");
  if (trendOrdersRes == null) unavailable.push("today_orders", "trend");
  if (auditRes.error) unavailable.push("activity");
  const stats: BusinessCcStats = { productCount: productCount ?? 0, reviewCount: reviewCount ?? 0 };
  const kpi = await loadBusinessCcKpiSummary(sb, id, stats);

  let recentPointCredit: number | null = null;
  let recentPointDebit: number | null = null;
  if (!ledgerRes.error && Array.isArray(ledgerRes.data)) {
    for (const entry of ledgerRes.data) {
      const amount = Math.round(Number((entry as { amount?: unknown }).amount) || 0);
      if (amount > 0 && recentPointCredit == null) recentPointCredit = amount;
      if (amount < 0 && recentPointDebit == null) recentPointDebit = Math.abs(amount);
      if (recentPointCredit != null && recentPointDebit != null) break;
    }
  }

  const settleStatuses = (settleStatusRes.data ?? []).flatMap((r) =>
    storeCommissionAttentionSignals(r as Record<string, unknown>)
  );
  const openKind = presentStoreOpenKind(row.business_hours_json, dbIsOpen).kind;

  // 시각은 글자 비교가 아니라 시간 값으로 (DB `+00:00` 과 ISO `Z` 표기 차이 — 독립 재감사)
  const dayStartMs = Date.parse(dayStart);
  const dayEndMs = Date.parse(manilaRange.todayEndExIso);
  const todayOrderRows = (trendOrdersRes ?? []).filter((r) => {
    const t = Date.parse(String(r.created_at ?? ""));
    return Number.isFinite(t) && t >= dayStartMs && t < dayEndMs;
  });
  const todayOrderCount = todayOrderRows.length;
  let todaySalesAmount = 0;
  for (const r of todayOrderRows) {
    todaySalesAmount += confirmedSaleRevenuePhp(r as ConfirmedSaleRevenueOrderSnapshot);
  }

  const trendMap = new Map<string, { orderCount: number; salesAmount: number }>();
  for (let i = 0; i < 7; i++) {
    const key = manilaDateKey(new Date(Date.parse(manilaRange.rangeStartIso) + i * 86_400_000).toISOString());
    if (key) trendMap.set(key, { orderCount: 0, salesAmount: 0 });
  }
  for (const r of trendOrdersRes ?? []) {
    const at = String((r as { created_at?: unknown }).created_at ?? "");
    if (!at) continue;
    const key = manilaDateKey(at);
    if (!key) continue;
    const bucket = trendMap.get(key);
    if (!bucket) continue;
    bucket.orderCount += 1;
    bucket.salesAmount += confirmedSaleRevenuePhp(r as ConfirmedSaleRevenueOrderSnapshot);
  }
  const trend7d = [...trendMap.entries()].map(([day, v]) => ({
    day,
    orderCount: v.orderCount,
    salesAmount: v.salesAmount,
  }));

  const ops: BusinessCcOpsOverview = {
    openKind,
    settlementKind: presentSettlementKind(settleStatuses),
    categoryName: taxonomyName(
      row.store_categories as { name?: string | null } | { name?: string | null }[] | null
    ),
    regionLine: formatOpsDetailAddressLine({
      region: typeof row.region === "string" ? row.region : null,
      city: typeof row.city === "string" ? row.city : null,
      district: typeof row.district === "string" ? row.district : null,
      address_line1: typeof row.address_line1 === "string" ? row.address_line1 : null,
      address_line2: typeof row.address_line2 === "string" ? row.address_line2 : null,
      detail_address: typeof row.detail_address === "string" ? row.detail_address : null,
      formatted_address:
        typeof row.formatted_address === "string" ? row.formatted_address : null,
    }),
    ratingAvg: asFiniteNumber(row.rating_avg),
    reviewCountFromStore: Math.max(0, Math.floor(Number(row.review_count) || (reviewCount ?? 0))),
    pointBalance: coinBalRes.error
      ? null
      : Math.trunc(Number((coinBalRes.data as { balance?: number } | null)?.balance) || 0),
    pointCommerceBlocked: false,
    recentPointCredit,
    recentPointDebit,
    todayOrderCount,
    todaySalesAmount,
    productActiveCount: Math.max(0, Math.floor(Number(productActiveRes.count) || 0)),
    productSoldOutCount: Math.max(0, Math.floor(Number(productSoldOutRes.count) || 0)),
    productInactiveCount: Math.max(0, Math.floor(Number(productInactiveRes.count) || 0)),
    reportTotalCount: reportTotalRes ?? 0,
    trend7d,
  };

  return {
    ok: true,
    store: row,
    owner: {
      ownerUserId,
      displayLabel,
      username,
      handle: username ? `@${username}` : null,
      identityOk: ownerIdentity.ok,
    },
    salesPermission,
    stats,
    kpi,
    fee,
    delivery,
    ops,
    logs,
    unavailable,
  };
}

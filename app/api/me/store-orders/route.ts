import { randomBytes } from "crypto";
import { loadDeliveryLaunchSettingsCached } from "@/lib/delivery/launch/delivery-launch-settings.server";
import { DELIVERY_RECRUITING_ORDER_ERROR } from "@/lib/delivery/launch/delivery-launch-contract";
import { addressRecordFromUser, formatAddress } from "@/lib/addresses/address-format";
import { after, NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBuyerStoreOrderTabCounts } from "@/lib/delivery/customer/load-buyer-store-order-tab-counts";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { notifyStoreOwnerNewOrder, notifyStoreOwnerProductSoldOutFromOrder } from "@/lib/notifications/notify-store-commerce";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { requireSignupCompleteForUser } from "@/lib/auth/require-signup-complete-api";
import { requireProfileFieldsForAction } from "@/lib/profile/require-profile-completion.server";
import { validateActiveSession } from "@/lib/auth/server-guards";
import {
  isProductWriteDeniedMemberAccount,
  MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE,
} from "@/lib/auth/member-account-state";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { normalizeStoreOrderLineItem } from "@/lib/stores/normalize-store-order-line-item";
import { exceedsStoreOrderNoteMaxLength } from "@/lib/stores/store-order-note-limits";
import {
  validateStoreOrderCheckout,
  type StoreOrderLineInput,
} from "@/lib/stores/validate-store-order-checkout";
import { normalizePhMobileDb } from "@/lib/utils/ph-mobile";
import {
  effectiveCheckoutPaymentMethodIdsForCart,
  formatBuyerPaymentDisplay,
  isKnownCheckoutPaymentMethodId,
  readPaymentMethodsFormValues,
  type OrderCheckoutPaymentId,
} from "@/lib/stores/payment-methods-config";
import { parseCommerceExtrasFromHoursJson } from "@/lib/stores/store-commerce-extras";
import { STORE_ORDER_STATUS_LIST } from "@/lib/stores/order-status-transitions";
import {
  ensureStoreOrderMessengerRoom,
} from "@/lib/community-messenger/store-order-chat-service";
import { buildStoreOrderMessengerRoomHref } from "@/lib/chats/surfaces/order-chat-surface";
import { loadBuyerStoreOrdersHubSummary } from "@/lib/delivery/customer/load-buyer-store-orders-hub-summary";
import { invalidateOwnerHubBadgeCache } from "@/lib/chats/owner-hub-badge-cache";
import { invalidateStoreOrderCountsCache } from "@/lib/stores/store-order-counts-cache";
import { invalidateStoreOrderDetailSnapshot } from "@/lib/stores/store-order-detail-snapshot-cache";
import { invalidateBuyerStoreOrdersListSnapshot } from "@/lib/delivery/customer/buyer-store-orders-list-snapshot-cache";
import {
  computeGiftRedemptionSplit,
  giftInstanceAllowsCheckoutStore,
  giftInstanceValidityError,
  isGiftScope,
} from "@/lib/gift-certificate/gift-certificate-domain-contract";
import {
  tryLoadBuyerStoreOrdersListFromSnapshot,
} from "@/lib/delivery/customer/buyer-store-orders-list-snapshot";
import { normalizeStoreOrderClientKey } from "@/lib/stores/store-order-client-key";
import { normalizeStoreAddressPh } from "@/lib/stores/normalize-store-address-ph";
import { computeStoreOrderCheckoutEtaSnapshot } from "@/lib/stores/compute-store-order-checkout-eta-snapshot";
import {
  resolveStoreCouponCheckoutDiscount,
} from "@/lib/stores/resolve-store-coupon-checkout-discount";
import { splitCouponFunding } from "@/lib/stores/store-coupon-funding-math";
import {
  loadDeliveryDistanceSettingsOrThrow,
  isDeliveryPolicyUnavailableError,
  DELIVERY_DISTANCE_POLICY_RUNTIME_ENABLED,
} from "@/lib/delivery/delivery-ops-settings";
import { evaluateDeliveryServiceArea } from "@/lib/delivery/service-area/evaluate-delivery-service-area";
import { isDeliveryRoutableCoords } from "@/lib/addresses/delivery-routable-address";
import { loadStoreSelectedDeliveryLguIds } from "@/lib/delivery/service-area/store-delivery-service-areas";
import { resolveMemberCanonicalLguId } from "@/lib/delivery/service-area/resolve-member-canonical-lgu";
import { STORE_ORDER_SERVICEABILITY_SNAPSHOT_READY } from "@/lib/delivery/store-order-serviceability-snapshot-ready";

import {
  getUserAddressDefaults,
  markUserAddressUsed,
  pickAddressRowForDeliveryRouting,
} from "@/lib/addresses/user-address-service";
import { toCheckoutDeliveryPayload, type CheckoutDeliveryPayload } from "@/lib/addresses/user-address-format";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { translate } from "@/lib/i18n/messages";
import { createStoreOrderAtomic } from "@/lib/stores/create-store-order-atomic";
import { invalidateStorePublicMenusAfterOrderStockChange } from "@/lib/stores/invalidate-store-public-menus-after-order-stock";
import { reconcileDeliveryAdAttributionForOrder } from "@/lib/stores/advertising/delivery-ad-event-writer";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { enforceStoreOrderCreateQuota } from "@/lib/security/rate-limit-presets";
import { buyerStoreOrderDetailPath } from "@/lib/delivery/customer/buyer-store-order-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buyerOrdersListSnapshotHeaders(snapshotVia?: string): Record<string, string> {
  if (!snapshotVia) return {};
  return {
    "x-samarket-buyer-orders-list-snapshot-path": "1",
    "x-samarket-buyer-orders-list-snapshot-via": snapshotVia,
    "x-samarket-buyer-orders-list-query-wave-2-ms": "0",
    "x-samarket-buyer-orders-list-rpc-removed": "1",
  };
}

function makeOrderNo() {
  return `SO${Date.now()}${randomBytes(2).toString("hex")}`;
}

type StoreOrderChatAck = {
  roomId: string | null;
  chatHref: string;
  orderChatReady: boolean;
};

function buyerStoreOrderChatEnsureHref(orderId: string): string {
  return `/orders/store/${encodeURIComponent(orderId.trim())}/chat`;
}

function buyerStoreOrderDetailHref(orderId: string): string {
  return buyerStoreOrderDetailPath(orderId);
}

function fallbackStoreOrderChatAck(orderId: string): StoreOrderChatAck {
  return {
    roomId: null,
    chatHref: buyerStoreOrderChatEnsureHref(orderId),
    orderChatReady: false,
  };
}

/** 구매자: 매장 주문 목록 — `?limit=` (1~100, 기본 100) 로 홈 미리보기 등 부분 로드, `?cursor=` 다음 페이지 */
export async function GET(req: NextRequest) {
  const buyerId = await getRouteUserId();
  if (!buyerId) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const session = await validateActiveSession(buyerId);
  if (!session.ok) return session.response;
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const hubSummaryFlag = req.nextUrl.searchParams.get("hub_summary");
  if (hubSummaryFlag === "1" || hubSummaryFlag === "true") {
    const summary = await loadBuyerStoreOrdersHubSummary(sb as SupabaseClient, buyerId);
    if (!summary.ok) {
      return internalErrorResponse("load_failed", "[/api/me/store-orders GET hub_summary]", summary.error, 500);
    }
    return NextResponse.json({ ok: true, hub_summary: summary.hub_summary });
  }

  const tabCountsFlag = req.nextUrl.searchParams.get("tab_counts");
  if (tabCountsFlag === "1" || tabCountsFlag === "true") {
    const r = await loadBuyerStoreOrderTabCounts(sb as SupabaseClient, buyerId);
    if (!r.ok) return internalErrorResponse("load_failed", "[/api/me/store-orders GET tab_counts]", r.error, 500);
    return NextResponse.json({ ok: true, tab_counts: r.counts });
  }

  const rawLimit = req.nextUrl.searchParams.get("limit");
  let rowLimit = 100;
  if (rawLimit != null && rawLimit !== "") {
    const n = Math.floor(Number(rawLimit));
    if (Number.isFinite(n) && n >= 1) {
      rowLimit = Math.min(n, 100);
    }
  }

  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  const buyerOrdersListBypass =
    req.nextUrl.searchParams.get("buyerOrdersListBypass") === "1" &&
    process.env.NODE_ENV === "development";

  /** 더 보기 — 이전 응답의 `next_cursor` (`created_at|id`) */
  const cursor = req.nextUrl.searchParams.get("cursor")?.trim() || undefined;

  const snap = await tryLoadBuyerStoreOrdersListFromSnapshot(
    sb as SupabaseClient<any>,
    buyerId,
    { limit: rowLimit, cursor, bypassCounter: fresh || buyerOrdersListBypass }
  );

  if (snap && "body" in snap) {
    return NextResponse.json(snap.body, {
      headers: buyerOrdersListSnapshotHeaders(snap.snapshotVia),
    });
  }

  if (snap && "ok" in snap && snap.ok === false) {
    return NextResponse.json({ ok: false, error: snap.error }, { status: snap.status });
  }

  return NextResponse.json(
    { ok: false, error: "snapshot_unavailable" },
    { status: 503 }
  );
}

type PostBody = {
  store_id?: string;
  items?: unknown[];
  fulfillment_type?: string;
  buyer_note?: string;
  buyer_phone?: string;
  payment_method?: string;
  delivery_address_summary?: string;
  delivery_address_detail?: string;
  delivery_region?: string;
  delivery_city?: string;
  delivery_user_address_id?: string;
  delivery_note?: string;
  client_order_key?: string;
  coupon_campaign_id?: string;
  user_coupon_id?: string;
  /** Paid gift — [{ instance_id, amount }] — not a coupon discount (legacy shape) */
  gift_redemptions?: unknown;
  /** Paid gift instance ids (max 1); amounts computed in create_store_order_atomic */
  gift_instance_ids?: unknown;
};

type DeliveryAddressOrderSnapshot = {
  place_id?: string | null;
  formatted_address?: string | null;
  detail_address?: string | null;
  delivery_note?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  city_municipality?: string | null;
  province?: string | null;
  canonical_lgu_id?: string | null;
};

/**
 * 주문 생성 — Phase 5 atomic RPC.
 * payment_status=paid 는 주문 금액 확정 메타(정산·크론 호환).
 */
export async function POST(req: NextRequest) {
  const buyerId = await getRouteUserId();
  if (!buyerId) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const session = await validateActiveSession(buyerId);
  if (!session.ok) return session.response;
  if (isProductWriteDeniedMemberAccount(session.profile)) {
    return NextResponse.json(
      { ok: false, error: MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE, code: "member_activity_restricted" },
      { status: 403 }
    );
  }
  // v4 W1 API-13 — 주문 생성 반복 요청 상한(사용자당 분당).
  const orderQuota = await enforceStoreOrderCreateQuota(buyerId);
  if (!orderQuota.ok) return orderQuota.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const access = await requireSignupCompleteForUser(sb as import("@supabase/supabase-js").SupabaseClient, buyerId);
  if (!access.ok) return access.response;

  const profileGate = await requireProfileFieldsForAction(
    sb as import("@supabase/supabase-js").SupabaseClient,
    buyerId,
    "delivery_order"
  );
  if (!profileGate.ok) return profileGate.response;

  /** 배달 오픈 관리 — 매장 모집 중에는 고객 주문을 받지 않는다 (화면만 막지 않고 서버에서 거부 · Owner 2026-11-10) */
  const launch = await loadDeliveryLaunchSettingsCached();
  if (launch.mode === "recruiting") {
    return NextResponse.json({ ok: false, error: DELIVERY_RECRUITING_ORDER_ERROR }, { status: 403 });
  }

  let body: PostBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const normalizedClientKey = normalizeStoreOrderClientKey(body.client_order_key);

  const storeId = String(body.store_id ?? "").trim();
  const items = Array.isArray(body.items) ? body.items : [];
  if (!storeId || items.length === 0) {
    return NextResponse.json({ ok: false, error: "store_and_items_required" }, { status: 400 });
  }

  const fulfillmentRaw = String(body.fulfillment_type ?? "pickup").trim();
  const fulfillment =
    fulfillmentRaw === "local_delivery" || fulfillmentRaw === "shipping"
      ? fulfillmentRaw
      : "pickup";

  const orderLines: StoreOrderLineInput[] = [];
  for (const raw of items) {
    const row = normalizeStoreOrderLineItem(raw);
    if (!row) {
      return NextResponse.json({ ok: false, error: "invalid_line" }, { status: 400 });
    }
    if (exceedsStoreOrderNoteMaxLength(row.line_note)) {
      return NextResponse.json(
        { ok: false, error: "line_note_too_long", product_id: row.product_id },
        { status: 400 }
      );
    }
    orderLines.push(row);
  }

  // Phase B D6: single store read — pass into validate (no second select)
  const { data: store, error: sErr } = await sb
    .from("stores")
    .select(
      "id, owner_user_id, approval_status, is_visible, store_name, is_open, point_commerce_blocked, business_hours_json, pickup_available, delivery_available, lat, lng, delivery_radius_km, delivery_service_area_authority"
    )
    .eq("id", storeId)
    .maybeSingle();

  if (sErr || !store || store.approval_status !== "approved" || !store.is_visible) {
    return NextResponse.json({ ok: false, error: "store_unavailable" }, { status: 400 });
  }

  const validated = await validateStoreOrderCheckout({
    sb,
    buyerId,
    storeId,
    fulfillment,
    items: orderLines,
    store: {
      id: String(store.id),
      owner_user_id: String(store.owner_user_id ?? ""),
      approval_status: String(store.approval_status ?? ""),
      is_visible: !!store.is_visible,
      is_open: (store.is_open as boolean | null) ?? null,
      point_commerce_blocked: (store as { point_commerce_blocked?: boolean | null })
        .point_commerce_blocked,
      business_hours_json: store.business_hours_json,
      pickup_available: store.pickup_available as boolean | null | undefined,
      delivery_available: store.delivery_available as boolean | null | undefined,
    },
  });
  if (!validated.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: validated.error,
        ...(validated.min_order_php != null ? { min_order_php: validated.min_order_php } : {}),
        ...(validated.product_id ? { product_id: validated.product_id } : {}),
      },
      { status: validated.status }
    );
  }

  const { lines, deliveryFeeAmount, paymentGrandTotal, paymentTotal, productsById } = validated;

  const couponCampaignId = String(body.coupon_campaign_id ?? "").trim();
  const userCouponId = String(body.user_coupon_id ?? "").trim();
  let discountAmount = 0;
  let storeFundedAmount = 0;
  let platformFundedAmount = 0;
  const commissionBaseAmount = Math.round(paymentGrandTotal);
  if (couponCampaignId) {
    // Canonical: Coupon Instance required — campaign-only checkout DELETED
    if (!userCouponId) {
      return NextResponse.json({ ok: false, error: "coupon_entitlement_required" }, { status: 400 });
    }
    const { data: ent } = await sb
      .from("coupon_user_entitlements")
      .select("id, status, campaign_id, buyer_user_id, expires_at")
      .eq("id", userCouponId)
      .maybeSingle();
    if (
      !ent ||
      String(ent.buyer_user_id) !== buyerId ||
      String(ent.campaign_id) !== couponCampaignId ||
      !["available", "restored"].includes(String(ent.status))
    ) {
      return NextResponse.json({ ok: false, error: "coupon_not_found" }, { status: 400 });
    }
    const heldExpiresAtMs = Date.parse(String(ent.expires_at ?? ""));
    const couponResult = await resolveStoreCouponCheckoutDiscount({
      sb,
      buyerUserId: buyerId,
      storeId,
      couponCampaignId,
      itemGrossPhp: Math.round(paymentTotal),
      heldUsableEntitlement: true,
      usageWindowEndMs: Number.isFinite(heldExpiresAtMs) ? heldExpiresAtMs : null,
    });
    if (!couponResult.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: couponResult.error,
          ...(couponResult.min_order_amount != null
            ? { min_order_amount: couponResult.min_order_amount }
            : {}),
        },
        { status: couponResult.status }
      );
    }
    discountAmount = couponResult.discountAmount;
    const { data: campFund } = await sb
      .from("store_coupon_campaigns")
      .select("funding_mode, store_funded_amount")
      .eq("id", couponCampaignId)
      .maybeSingle();
    const mode = String(campFund?.funding_mode ?? "STORE_FUNDED");
    const split = splitCouponFunding({
      discountPhp: discountAmount,
      fundingMode:
        mode === "PLATFORM_FUNDED" || mode === "SHARED_FUNDED" ? mode : "STORE_FUNDED",
      storeFundedPhp:
        campFund?.store_funded_amount == null ? null : Number(campFund.store_funded_amount),
    });
    storeFundedAmount = split.storeFundedAmount;
    platformFundedAmount = split.platformFundedAmount;
  }
  const paymentAfterDiscount = Math.max(0, Math.round(paymentGrandTotal - discountAmount));
  const amountBeforeGift = paymentAfterDiscount;
  let paymentAfterGift = amountBeforeGift;

  // G7 — gift instance ids only (amounts computed inside create_store_order_atomic).
  // Accept legacy gift_redemptions[].instance_id shape for clients; ignore client amounts.
  const giftInstanceIds: string[] = [];
  if (Array.isArray(body.gift_instance_ids)) {
    for (const raw of body.gift_instance_ids) {
      const id = String(raw ?? "").trim();
      if (id) giftInstanceIds.push(id);
    }
  } else if (Array.isArray(body.gift_redemptions)) {
    for (const raw of body.gift_redemptions) {
      if (!raw || typeof raw !== "object") {
        return NextResponse.json({ ok: false, error: "invalid_gift_redemption" }, { status: 400 });
      }
      const rec = raw as Record<string, unknown>;
      const instanceId = String(rec.instance_id ?? rec.instanceId ?? "").trim();
      if (!instanceId) {
        return NextResponse.json({ ok: false, error: "invalid_gift_redemption" }, { status: 400 });
      }
      giftInstanceIds.push(instanceId);
    }
  }
  if (giftInstanceIds.length > 1) {
    return NextResponse.json({ ok: false, error: "gift_max_one_per_order" }, { status: 400 });
  }
  // Read-only UX precheck (authoritative lock+debit is inside atomic RPC).
  if (giftInstanceIds.length === 1) {
    const gid = giftInstanceIds[0]!;
    const { data: giftRow, error: giftErr } = await sb
      .from("gift_certificate_instances")
      .select(
        "id, store_id, gift_scope, current_owner_user_id, remaining_balance, status, valid_from, valid_until"
      )
      .eq("id", gid)
      .maybeSingle();
    if (giftErr) {
      return internalErrorResponse("save_failed", "[/api/me/store-orders POST]", giftErr, 500);
    }
    if (!giftRow) {
      return NextResponse.json({ ok: false, error: "gift_instance_not_found" }, { status: 400 });
    }
    const row = giftRow as Record<string, unknown>;
    if (String(row.current_owner_user_id) !== buyerId) {
      return NextResponse.json({ ok: false, error: "gift_not_owner" }, { status: 403 });
    }
    const scope = isGiftScope(row.gift_scope) ? row.gift_scope : "STORE";
    const instanceStoreId =
      row.store_id == null || String(row.store_id).trim() === ""
        ? null
        : String(row.store_id);
    if (
      !giftInstanceAllowsCheckoutStore({
        giftScope: scope,
        instanceStoreId,
        checkoutStoreId: storeId,
      })
    ) {
      return NextResponse.json({ ok: false, error: "gift_store_mismatch" }, { status: 400 });
    }
    const status = String(row.status ?? "");
    // One-time contract: only pristine ACTIVE may redeem (historical PARTIAL never second-redeems).
    if (status !== "ACTIVE") {
      return NextResponse.json({ ok: false, error: "gift_invalid_status" }, { status: 400 });
    }
    // Validity window — mirrors SQL gift_certificate_instance_is_expired / valid_from (Asia/Manila date).
    const validityErr = giftInstanceValidityError({
      validFrom: row.valid_from == null ? null : String(row.valid_from),
      validUntil: row.valid_until == null ? null : String(row.valid_until),
    });
    if (validityErr) {
      return NextResponse.json({ ok: false, error: validityErr }, { status: 400 });
    }
    const giftRemaining = Math.trunc(Number(row.remaining_balance) || 0);
    if (giftRemaining <= 0) {
      return NextResponse.json({ ok: false, error: "gift_insufficient_remaining" }, { status: 400 });
    }
    paymentAfterGift = computeGiftRedemptionSplit({
      amountDueBeforeGift: amountBeforeGift,
      giftRemaining,
    }).remainingPayment;
  }

  const commerceExtras = parseCommerceExtrasFromHoursJson(store.business_hours_json);
  const deliveryCourierLabel =
    fulfillment === "local_delivery" && commerceExtras.deliveryCourierLabel?.trim()
      ? commerceExtras.deliveryCourierLabel.trim()
      : null;

  const allowedPaymentMethods = effectiveCheckoutPaymentMethodIdsForCart(
    store.business_hours_json
  );
  const paymentMethodRaw = String(body.payment_method ?? "").trim();
  if (!paymentMethodRaw) {
    return NextResponse.json({ ok: false, error: "payment_method_required" }, { status: 400 });
  }
  if (
    !isKnownCheckoutPaymentMethodId(paymentMethodRaw) ||
    !allowedPaymentMethods.includes(paymentMethodRaw as OrderCheckoutPaymentId)
  ) {
    return NextResponse.json({ ok: false, error: "payment_method_invalid" }, { status: 400 });
  }

  const buyerLang = await loadNotificationUserLanguage(sb, buyerId);
  const payCfgAtOrder = readPaymentMethodsFormValues(store.business_hours_json);
  const buyer_payment_method_detail =
    paymentMethodRaw === "other"
      ? payCfgAtOrder.payMethodOtherText.trim() || translate(buyerLang, "store_pay_label_other")
      : null;

  const orderNo = makeOrderNo();
  const buyer_note = String(body.buyer_note ?? "").trim() || null;
  if (exceedsStoreOrderNoteMaxLength(buyer_note)) {
    return NextResponse.json({ ok: false, error: "buyer_note_too_long" }, { status: 400 });
  }

  const phoneRaw = String(body.buyer_phone ?? "").trim();
  const buyer_phone_norm = phoneRaw ? normalizePhMobileDb(phoneRaw) : null;
  const requestedDeliveryUserAddressId = String(body.delivery_user_address_id ?? "").trim() || null;
  let masterCheckoutPayload: CheckoutDeliveryPayload | null = null;
  /** 주소 SSOT: 주문 시점 배달지 위치(대표 주소 그대로) — 주문 생성 뒤 같은 행에 기록 */
  let deliveryLocationColumns: {
    delivery_barangay: string | null;
    delivery_barangay_code: string | null;
    delivery_city_name: string | null;
    delivery_lgu_id: string | null;
    delivery_place_name: string | null;
    delivery_street: string | null;
    /** 세부(Unit/Floor) — 기존 칸 그대로(새 delivery_unit 칸 없음). 대표 주소에 세부가 없으면 덮어쓰지 않음 */
    delivery_detail_address?: string;
  } | null = null;

  /** L5: 배달 대표 주소 행 — 아래 배달지 스냅샷이 같은 행을 다시 읽지 않고 이 값을 쓴다(위치값도 주소 SSOT 로 채워진 값) */
  let deliveryMasterRow: ReturnType<typeof pickAddressRowForDeliveryRouting> = null;

  if (fulfillment === "local_delivery") {
    const masterRow = pickAddressRowForDeliveryRouting(await getUserAddressDefaults(sb, buyerId));
    deliveryMasterRow = masterRow;
    if (!masterRow?.id) {
      return NextResponse.json({ ok: false, error: "delivery_user_address_required" }, { status: 400 });
    }
    if (requestedDeliveryUserAddressId && requestedDeliveryUserAddressId !== masterRow.id) {
      return NextResponse.json({ ok: false, error: "delivery_user_address_not_master" }, { status: 400 });
    }
    masterCheckoutPayload = toCheckoutDeliveryPayload(masterRow);
    /**
     * 주소 단일 정의 2단계 (설계 §2 「주문도 같은 칸」 · D9): 대표 주소 칸을 주문 행에 칸별로 복사 —
     * 화면은 `addressRecordFromOrder` → `formatAddress` 로 그리고 한 줄 사본을 쉼표로 다시 자르지 않는다.
     */
    const rec = addressRecordFromUser(masterRow);
    const unit = (masterRow.unitFloorRoom ?? "").trim();
    deliveryLocationColumns = {
      delivery_barangay: rec?.barangay ?? null,
      delivery_barangay_code: rec?.barangayCode ?? null,
      delivery_city_name: formatAddress(rec, "public"),
      delivery_lgu_id: (masterRow.canonicalLguId ?? "").trim() || null,
      delivery_place_name: rec?.placeName ?? null,
      delivery_street: rec?.street ?? null,
      ...(unit ? { delivery_detail_address: unit } : {}),
    };
  }

  const addrSummaryRaw = String(masterCheckoutPayload?.summary_line ?? body.delivery_address_summary ?? "").trim();
  const addrDetailRaw = String(masterCheckoutPayload?.address_detail ?? body.delivery_address_detail ?? "").trim();
  const delivery_region_raw = String(masterCheckoutPayload?.app_region_id ?? body.delivery_region ?? "").trim();
  const delivery_city_raw = String(masterCheckoutPayload?.app_city_id ?? body.delivery_city ?? "").trim();

  const normDeliveryAddr = normalizeStoreAddressPh({
    region: delivery_region_raw || null,
    city: delivery_city_raw || null,
    address1: addrSummaryRaw || null,
    address2: addrDetailRaw || null,
  });
  /**
   * 대표 주소 배달은 ③ 전체 주소(주소 표시 SSOT)를 그대로 기록한다.
   * normalize 의 꼬리 지우기는 지역 칸(앱 동네 ID)을 단어로 지워 「…, Manila, 1003 Metro Manila」→「…, 1003 Metro」처럼
   * 시 이름을 잘랐다(운영 주문 확인 2026-11-09). 본문 입력(대표 주소 없는 경로)만 기존 normalize 를 쓴다.
   */
  const delivery_address_summary = masterCheckoutPayload
    ? addrSummaryRaw || null
    : normDeliveryAddr.address1;
  const delivery_address_detail = masterCheckoutPayload
    ? addrDetailRaw || null
    : normDeliveryAddr.address2;
  const delivery_region = normDeliveryAddr.region;
  const delivery_city = normDeliveryAddr.city;
  if (fulfillment === "local_delivery" || fulfillment === "shipping") {
    if (!buyer_phone_norm) {
      return NextResponse.json({ ok: false, error: "buyer_phone_required" }, { status: 400 });
    }
    if (!delivery_address_summary) {
      return NextResponse.json({ ok: false, error: "delivery_address_required" }, { status: 400 });
    }
    /**
     * H5 (2026-11-09): 대표 주소 배달은 시/군 LGU 가 기준 — 앱 동네 목록 ID 가 없어도(목록 밖 지역) 주문 가능.
     * 본문 입력 경로(대표 주소 아님)는 기존 조건 유지.
     */
    const hasLgu = Boolean(deliveryLocationColumns?.delivery_lgu_id);
    if ((!delivery_region || !delivery_city) && !hasLgu) {
      return NextResponse.json({ ok: false, error: "delivery_region_city_required" }, { status: 400 });
    }
  } else if (phoneRaw && !buyer_phone_norm) {
    return NextResponse.json({ ok: false, error: "invalid_buyer_phone" }, { status: 400 });
  }

  const storeRow = store as { lat?: number | null; lng?: number | null };
  const storeLat =
    storeRow.lat != null && Number.isFinite(Number(storeRow.lat)) ? Number(storeRow.lat) : null;
  const storeLng =
    storeRow.lng != null && Number.isFinite(Number(storeRow.lng)) ? Number(storeRow.lng) : null;
  const deliveryUserAddressId = masterCheckoutPayload?.user_address_id ?? requestedDeliveryUserAddressId;

  let deliveryAddressSnapshot: DeliveryAddressOrderSnapshot | null = null;

  if (fulfillment === "local_delivery" && !deliveryUserAddressId) {
    return NextResponse.json({ ok: false, error: "delivery_user_address_required" }, { status: 400 });
  }

  if (fulfillment === "local_delivery" && deliveryUserAddressId && deliveryMasterRow?.id === deliveryUserAddressId) {
    /**
     * 주소 SSOT 5단계 (L5 2026-11-09): 위에서 읽은 대표 주소 행을 그대로 쓴다 — 같은 행 DB 재조회 제거.
     * 시/군 LGU 도 주소 SSOT 값(저장값 없으면 조회 때 판정한 값)이라 배달 가능 판정·H5 검사·주문 위치 칸이 한 값.
     */
    const m = deliveryMasterRow;
    deliveryAddressSnapshot = {
      place_id: m.placeId ?? null,
      formatted_address: m.formattedAddress ?? null,
      detail_address: m.detailAddress ?? null,
      delivery_note: m.deliveryNote ?? null,
      latitude: m.latitude ?? null,
      longitude: m.longitude ?? null,
      city_municipality: m.cityMunicipality ?? null,
      province: m.province ?? null,
      canonical_lgu_id: m.canonicalLguId ?? null,
    };
  } else if (fulfillment === "local_delivery" && deliveryUserAddressId) {
    const { data: ownAddr, error: ownAddrErr } = await sb
      .from("user_addresses")
      .select(
        "id, place_id, formatted_address, detail_address, delivery_note, latitude, longitude, city_municipality, province, canonical_lgu_id"
      )
      .eq("id", deliveryUserAddressId)
      .eq("user_id", buyerId)
      .maybeSingle();
    if (ownAddrErr || !ownAddr) {
      return NextResponse.json({ ok: false, error: "delivery_user_address_invalid" }, { status: 400 });
    }
    deliveryAddressSnapshot = ownAddr as DeliveryAddressOrderSnapshot;
  }

  if (fulfillment === "local_delivery") {
    const deliveryDetail =
      String(deliveryAddressSnapshot?.detail_address ?? "").trim() ||
      String(delivery_address_detail ?? "").trim();
    if (!deliveryDetail) {
      return NextResponse.json({ ok: false, error: "delivery_detail_address_required" }, { status: 400 });
    }
  }

  let serviceabilitySnapshot: {
    checkout_store_latitude: number | null;
    checkout_store_longitude: number | null;
    checkout_serviceability_eligible: boolean;
    checkout_serviceability_max_km: number | null;
    checkout_serviceability_reason: string;
  } | null = null;

  if (fulfillment === "local_delivery") {
    let distanceSettings: Awaited<ReturnType<typeof loadDeliveryDistanceSettingsOrThrow>>;
    try {
      distanceSettings = await loadDeliveryDistanceSettingsOrThrow(sb);
    } catch (e) {
      // LOC-003: policy read error must not fall back to policy OFF on the order path.
      if (isDeliveryPolicyUnavailableError(e)) {
        return NextResponse.json({ ok: false, error: "delivery_policy_unavailable" }, { status: 503 });
      }
      throw e;
    }
    const policy = {
      ...distanceSettings.policy,
      enabled: DELIVERY_DISTANCE_POLICY_RUNTIME_ENABLED && distanceSettings.policy.enabled,
    };
    const authorityMode = (store as { delivery_service_area_authority?: unknown })
      .delivery_service_area_authority;
    const selectedLguIds =
      String(authorityMode ?? "").toLowerCase() === "v2_lgu"
        ? await loadStoreSelectedDeliveryLguIds(sb, storeId)
        : [];
    const memberLguId = resolveMemberCanonicalLguId({
      canonicalLguId: deliveryAddressSnapshot?.canonical_lgu_id,
      cityMunicipality: deliveryAddressSnapshot?.city_municipality,
      province: deliveryAddressSnapshot?.province,
    });
    const customerCoordsRoutable = isDeliveryRoutableCoords(
      deliveryAddressSnapshot?.latitude,
      deliveryAddressSnapshot?.longitude
    );
    const svc = evaluateDeliveryServiceArea({
      policy,
      overrides: distanceSettings.overrides,
      storeId,
      storeDeliveryRadiusKm: (store as { delivery_radius_km?: unknown }).delivery_radius_km,
      // LOC-010: same DELIVERY_ROUTABLE contract as GET …/delivery-serviceability (0,0 rejected).
      customerLat: customerCoordsRoutable ? deliveryAddressSnapshot?.latitude : null,
      customerLng: customerCoordsRoutable ? deliveryAddressSnapshot?.longitude : null,
      storeLat,
      storeLng,
      authorityMode,
      selectedLguIds,
      memberLguId,
    });
    serviceabilitySnapshot = {
      checkout_store_latitude: storeLat,
      checkout_store_longitude: storeLng,
      checkout_serviceability_eligible: svc.eligible,
      checkout_serviceability_max_km: svc.maxKm,
      checkout_serviceability_reason: svc.reason,
    };
    if (!svc.eligible) {
      const error =
        svc.reason === "missing_customer_coords"
          ? "delivery_customer_coords_required"
          : svc.reason === "missing_store_coords"
            ? "delivery_store_coords_required"
            : svc.reason === "missing_lgu_identity"
              ? "delivery_customer_lgu_unresolved"
              : "delivery_out_of_range";
      return NextResponse.json(
        {
          ok: false,
          error,
          distance_km: svc.distanceKm,
          max_km: svc.maxKm,
          reason: svc.reason,
          authority_mode: svc.authorityMode,
          member_lgu_id: svc.memberLguId,
        },
        { status: 400 }
      );
    }
  }

  const etaSnapshot = await computeStoreOrderCheckoutEtaSnapshot({
    sb,
    buyerUserId: buyerId,
    fulfillment,
    deliveryUserAddressId,
    deliverySnapshotLat: deliveryAddressSnapshot?.latitude ?? null,
    deliverySnapshotLng: deliveryAddressSnapshot?.longitude ?? null,
    storeLat,
    storeLng,
    business_hours_json: store.business_hours_json,
  });

  const atomic = await createStoreOrderAtomic(sb, {
    buyerUserId: buyerId,
    storeId,
    clientOrderKey: normalizedClientKey,
    order: {
      order_no: orderNo,
      total_amount: Math.round(paymentGrandTotal),
      discount_amount: Math.round(discountAmount),
      payment_amount: Math.round(paymentAfterGift),
      delivery_fee_amount: Math.round(deliveryFeeAmount),
      delivery_courier_label: deliveryCourierLabel,
      payment_status: "paid",
      fulfillment_type: fulfillment,
      buyer_note,
      buyer_phone: buyer_phone_norm,
      buyer_payment_method: paymentMethodRaw,
      buyer_payment_method_detail,
      delivery_address_summary,
      delivery_address_detail,
      delivery_region,
      delivery_city,
      delivery_place_id: deliveryAddressSnapshot?.place_id ?? null,
      delivery_formatted_address:
        deliveryAddressSnapshot?.formatted_address ?? delivery_address_summary,
      delivery_detail_address:
        deliveryAddressSnapshot?.detail_address ?? delivery_address_detail,
      delivery_note:
        String(body.delivery_note ?? deliveryAddressSnapshot?.delivery_note ?? "").trim() || null,
      delivery_latitude: deliveryAddressSnapshot?.latitude ?? null,
      delivery_longitude: deliveryAddressSnapshot?.longitude ?? null,
      delivery_user_address_id: deliveryUserAddressId,
      ...etaSnapshot,
      /** LOC-004: order-time serviceability evidence — stored by the RPC in the same INSERT */
      ...(serviceabilitySnapshot && STORE_ORDER_SERVICEABILITY_SNAPSHOT_READY ? serviceabilitySnapshot : {}),
      amount_before_gift: amountBeforeGift,
      ...(giftInstanceIds.length > 0 ? { gift_instance_ids: giftInstanceIds } : {}),
      ...(couponCampaignId && discountAmount > 0 && userCouponId
        ? {
            coupon_campaign_id: couponCampaignId,
            user_coupon_id: userCouponId,
            store_funded_amount: storeFundedAmount,
            platform_funded_amount: platformFundedAmount,
            commission_base_amount: commissionBaseAmount,
          }
        : {}),
    },
    lines: lines.map((line) => ({
      ...line,
      expected_options_json: productsById[line.product_id]?.options_json ?? null,
    })),
  });

  if (!atomic.ok) {
    if (atomic.error === "create_store_order_atomic_missing") {
      return NextResponse.json(
        {
          ok: false,
          error: "create_store_order_atomic_missing",
          hint: "Apply migration 20261022120000_create_store_order_atomic.sql",
        },
        { status: 503 }
      );
    }
    if (atomic.error.includes("order_status") || atomic.error.includes("check constraint")) {
      console.error("[/api/me/store-orders POST] order_status_schema_mismatch", atomic.error);
      return NextResponse.json(
        {
          ok: false,
          error: "order_status_schema_mismatch",
          allowed_order_status: [...STORE_ORDER_STATUS_LIST],
        },
        { status: 500 }
      );
    }
    if (atomic.httpStatus >= 500) {
      return internalErrorResponse("order_create_failed", "[/api/me/store-orders POST]", atomic.error, atomic.httpStatus);
    }
    return NextResponse.json(
      { ok: false, error: atomic.error },
      { status: atomic.httpStatus }
    );
  }

  const orderId = atomic.order.id;
  const resolvedOrderNo = atomic.order.order_no || orderNo;

  /**
   * 주소 SSOT: 배달지 위치 칸을 같은 주문 행에 기록. 주문 생성 함수는 그대로 두고, 실패해도 주문은 유지(기록만 남김).
   * store_orders 의 수수료·선물·완료 트리거는 `UPDATE OF order_status` 에만 동작한다.
   */
  if (deliveryLocationColumns && !atomic.idempotent) {
    const { error: locErr } = await sb.from("store_orders").update(deliveryLocationColumns).eq("id", orderId);
    if (locErr) console.error("[/api/me/store-orders POST] delivery_location_columns", locErr.message);
  }
  const paymentAmount = atomic.order.payment_amount;
  const giftRedemptionAmount = Math.max(0, Math.round(amountBeforeGift - paymentAmount));
  let orderChatAck = fallbackStoreOrderChatAck(orderId);

  try {
    const ens = await ensureStoreOrderMessengerRoom(sb as SupabaseClient<any>, {
      orderId,
      userId: buyerId,
    });
    if (ens.ok) {
      orderChatAck = {
        roomId: ens.roomId,
        chatHref: buildStoreOrderMessengerRoomHref(ens.roomId, {
          entryOrigin: "delivery",
          returnHref: buyerStoreOrderDetailHref(orderId),
        }),
        orderChatReady: true,
      };
    } else {
      console.error("[POST store-orders] ensure order chat", ens.error);
    }
  } catch (e) {
    console.error("[POST store-orders] ensure order chat", e);
  }

  // G7: gift redemption is inside create_store_order_atomic (same TX). No post-order redeem.

  /**
   * ORD-11: an idempotent replay returns what was STORED for the first request (prices/coupons may
   * have changed since) and writes nothing (the coupon display snapshot belongs to the first request).
   */
  if (atomic.idempotent) {
    const { data: stored } = await sb
      .from("store_orders")
      .select("order_no, total_amount, discount_amount, payment_amount, gift_redemption_amount, amount_before_gift")
      .eq("id", orderId)
      .maybeSingle();
    const row = (stored ?? {}) as Record<string, unknown>;
    const num = (v: unknown, fallback: number) => {
      const n = Number(v);
      return v != null && Number.isFinite(n) ? Math.round(n) : Math.round(fallback);
    };
    const storedPayment = num(row.payment_amount, paymentAmount);
    const storedGift = num(row.gift_redemption_amount, giftRedemptionAmount);
    return NextResponse.json({
      ok: true,
      order: {
        id: orderId,
        order_no: String(row.order_no ?? "").trim() || resolvedOrderNo,
        payment_amount: storedPayment,
        total_amount: num(row.total_amount, paymentGrandTotal),
        discount_amount: num(row.discount_amount, discountAmount),
        amount_before_gift: num(row.amount_before_gift, storedPayment + storedGift),
        gift_redemption_amount: storedGift,
      },
      roomId: orderChatAck.roomId,
      chatHref: orderChatAck.chatHref,
      order_chat_ready: orderChatAck.orderChatReady,
      idempotent: true,
    });
  }

  if (userCouponId && discountAmount > 0) {
    try {
      const { data: entSnap } = await sb
        .from("coupon_user_entitlements")
        .select("coupon_number, offer_snapshot, store_coupon_campaigns(title)")
        .eq("id", userCouponId)
        .maybeSingle();
      const snap = (entSnap as { offer_snapshot?: unknown } | null)?.offer_snapshot;
      let couponOfferTitle = "";
      if (snap && typeof snap === "object" && !Array.isArray(snap) && (snap as { title?: unknown }).title != null) {
        couponOfferTitle = String((snap as { title?: unknown }).title).trim();
      }
      if (!couponOfferTitle) {
        const campRaw = (entSnap as { store_coupon_campaigns?: unknown } | null)?.store_coupon_campaigns;
        const camp = Array.isArray(campRaw) ? campRaw[0] : campRaw;
        if (camp && typeof camp === "object" && (camp as { title?: unknown }).title != null) {
          couponOfferTitle = String((camp as { title?: unknown }).title).trim();
        }
      }
      const couponNumber =
        (entSnap as { coupon_number?: string | null } | null)?.coupon_number == null
          ? ""
          : String((entSnap as { coupon_number?: string }).coupon_number).trim();
      if (couponOfferTitle || couponNumber) {
        const { error: couponSnapErr } = await sb
          .from("store_orders")
          .update({
            ...(couponOfferTitle ? { coupon_offer_title: couponOfferTitle } : {}),
            ...(couponNumber ? { coupon_number: couponNumber } : {}),
          })
          .eq("id", orderId);
        if (couponSnapErr) {
          console.error("[POST /api/me/store-orders] coupon display snapshot", couponSnapErr.message);
        }
      }
    } catch (e) {
      console.error("[POST /api/me/store-orders] coupon display snapshot", e);
    }
  }

  if (deliveryUserAddressId) {
    await markUserAddressUsed(sb, buyerId, deliveryUserAddressId);
  }

  const rm = getAuditRequestMeta(req);
  void appendAuditLog(sb, {
    actor_type: "user",
    actor_id: buyerId,
    target_type: "store_order",
    target_id: orderId,
    action: "store_order.create",
    after_json: {
      store_id: storeId,
      order_no: resolvedOrderNo,
      payment_amount: Math.round(paymentAmount),
      delivery_fee_amount: Math.round(deliveryFeeAmount),
      line_count: lines.length,
      fulfillment_type: fulfillment,
      atomic: true,
    },
    ip: rm.ip,
    user_agent: rm.userAgent,
  });

  const ownerUserId =
    String(atomic.ownerUserId ?? store.owner_user_id ?? "").trim() ||
    String(store.owner_user_id ?? "").trim();
  const storeName = atomic.storeName ?? (store.store_name as string) ?? undefined;
  const ownerLang = ownerUserId ? await loadNotificationUserLanguage(sb, ownerUserId) : buyerLang;
  const notifyOwnerPayload = {
    storeId,
    orderId,
    orderNo: resolvedOrderNo,
    paymentAmount: Math.round(paymentAmount),
    lineCount: lines.length,
    storeName,
    paymentLabel: formatBuyerPaymentDisplay(
      paymentMethodRaw,
      buyer_payment_method_detail,
      ownerLang
    ),
    buyerNote: buyer_note,
  };

  const ownerNotifyTasks: Promise<void>[] = [];
  ownerNotifyTasks.push(
    notifyStoreOwnerNewOrder(sb, {
      ...notifyOwnerPayload,
      ...(atomic.orderCreatedEventId
        ? { storeOrderEventId: atomic.orderCreatedEventId }
        : {}),
    })
  );

  if (ownerUserId && atomic.soldOutProducts.length) {
    for (const sold of atomic.soldOutProducts) {
      ownerNotifyTasks.push(
        notifyStoreOwnerProductSoldOutFromOrder(sb, {
          storeId,
          orderId,
          orderNo: resolvedOrderNo,
          productId: sold.productId,
          productTitle: sold.productTitle,
          ownerUserId,
          storeName,
        })
      );
    }
  }

  if (ownerNotifyTasks.length > 0) {
    await Promise.allSettled(ownerNotifyTasks);
  }

  /** CRT-07 — 주문으로 재고 0 자동 품절된 상품이 있으면 소비자 메뉴 캐시 무효화 (오너 쓰기와 같은 경로) */
  if (atomic.soldOutProducts.length > 0) {
    invalidateStorePublicMenusAfterOrderStockChange(storeId, "store_menus_stock.auto_sold_out");
  }

  /** 연락처 주소(시험 계정 보조) — 대표 주소 배달이면 한 줄 단계, 본문 입력 경로는 입력 그대로 */
  const composedAddress =
    (deliveryMasterRow ? formatAddress(addressRecordFromUser(deliveryMasterRow), "oneLine") : null) ||
    [delivery_address_summary, delivery_address_detail].filter(Boolean).join(", ") ||
    null;
  const profilePatch: { contact_phone?: string; contact_address?: string } = {};
  if (buyer_phone_norm) profilePatch.contact_phone = buyer_phone_norm;
  if (composedAddress) profilePatch.contact_address = composedAddress;
  if (Object.keys(profilePatch).length) {
    void sb.from("test_users").update(profilePatch as never).eq("id", buyerId);
  }

  invalidateStoreOrderCountsCache(storeId, ownerUserId || undefined);
  if (ownerUserId) invalidateOwnerHubBadgeCache(ownerUserId);
  invalidateStoreOrderDetailSnapshot(orderId, buyerId, "order_created");
  invalidateBuyerStoreOrdersListSnapshot(buyerId, "order_created");

  // CUT G — attribution after committed boundary; never fails the order.
  // ADS-09 — after(): runs once the response is sent and the platform keeps the function alive until it finishes
  // (a bare `void promise` could be dropped when the serverless instance freezes). No added response latency.
  after(async () => {
    try {
      const r = await reconcileDeliveryAdAttributionForOrder(sb, {
        orderId,
        storeId,
        buyerUserId: buyerId,
      });
      if (!r.ok) console.error("[POST /api/me/store-orders] delivery-ad attribution", r.error);
    } catch (e) {
      console.error("[POST /api/me/store-orders] delivery-ad attribution", e);
    }
  });

  return NextResponse.json({
    ok: true,
    order: {
      id: orderId,
      order_no: resolvedOrderNo,
      payment_amount: paymentAmount,
      total_amount: Math.round(paymentGrandTotal),
      discount_amount: Math.round(discountAmount),
      amount_before_gift: Math.round(amountBeforeGift),
      gift_redemption_amount: giftRedemptionAmount,
    },
    roomId: orderChatAck.roomId,
    chatHref: orderChatAck.chatHref,
    order_chat_ready: orderChatAck.orderChatReady,
    idempotent: false,
  });
}

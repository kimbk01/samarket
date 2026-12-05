import { addressRecordFromOrder, formatAddress } from "@/lib/addresses/address-format";
import {
  formatBuyerPaymentDisplay,
  normalizeCheckoutPaymentMethodId,
} from "@/lib/stores/payment-methods-config";
import { orderLineOptionsSummary } from "@/lib/stores/product-line-options";
import { buyerOrderStatusLabel } from "@/lib/stores/buyer-order-status-labels";
import { isDeliveryFulfillment } from "@/lib/stores/order-status-transitions";
import { getRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { translate } from "@/lib/i18n/messages";
import {
  buildStoreOrderSummaryTimelineSteps,
  type StoreOrderSummaryTimelineStep,
} from "@/lib/store-order-chat/store-order-summary-timeline";
import { normalizeStoreOrderCancelKind } from "@/lib/stores/store-order-process-model";

export type StoreOrderChatCardItemView = {
  title: string;
  options: string;
  unitPrice: number;
  qty: number;
  subtotal: number;
};

export type StoreOrderChatCardView = {
  orderId: string;
  orderNo: string;
  storeName: string;
  status: string;
  statusLabel: string;
  fulfillmentType: string;
  fulfillmentLabel: string;
  isDelivery: boolean;
  createdAt: string | null;
  acceptedAt: string | null;
  estimatedPrepMinutes: number | null;
  estimatedReadyAt: string | null;
  addressLines: string[];
  buyerPhone: string | null;
  buyerNote: string | null;
  paymentMethodLabel: string | null;
  items: StoreOrderChatCardItemView[];
  totals: {
    itemsSubtotal: number;
    deliveryFee: number;
    discount: number;
    amountBeforeGift: number;
    giftRedemption: number;
    merchantRevenue: number;
    customerRemainingPayment: number;
    paymentTotal: number;
  };
  timeline: StoreOrderSummaryTimelineStep[];
};

export type StoreOrderChatCardInput = {
  order: Record<string, unknown>;
  items?: Array<Record<string, unknown>>;
  events?: Array<{ to_status?: string | null; created_at?: string | null }>;
  storeName?: string;
  storePickupAddressLines?: string[];
  /** 대체 라벨(상품·매장) 언어 — 없으면 화면 언어 */
  language?: AppLanguageCode;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function money(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function nullableText(value: unknown): string | null {
  const s = text(value);
  return s ? s : null;
}

function nullableInt(value: unknown): number | null {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function paymentMethodLabel(order: Record<string, unknown>): string | null {
  const method = text(order.buyer_payment_method);
  const detail = text(order.buyer_payment_method_detail);
  if (!method && !detail) return null;
  const normalized = normalizeCheckoutPaymentMethodId(method) ?? method;
  return formatBuyerPaymentDisplay(normalized, detail || null);
}

function buildAddressLines(input: StoreOrderChatCardInput, fulfillmentType: string): string[] {
  if (fulfillmentType === "pickup" && input.storePickupAddressLines?.length) {
    return input.storePickupAddressLines.filter(Boolean);
  }
  const order = input.order;
  /** 주소 단일 정의 2단계 (D9) — 주문 사본 칸 → 전체 단계 3줄 (예전 주문만 한 줄 사본) */
  const full = formatAddress(
    addressRecordFromOrder({
      delivery_country_code: text(order.delivery_country_code),
      delivery_lgu_id: text(order.delivery_lgu_id),
      delivery_city_name: text(order.delivery_city_name),
      delivery_barangay: text(order.delivery_barangay),
      delivery_barangay_code: text(order.delivery_barangay_code),
      delivery_street: text(order.delivery_street),
      delivery_place_name: text(order.delivery_place_name),
      delivery_detail_address: text(order.delivery_detail_address),
      delivery_address_detail: text(order.delivery_address_detail),
      delivery_address_summary: text(order.delivery_address_summary) || text(order.delivery_formatted_address),
    }),
    "full",
  );
  return [full.title, full.address, full.detail].filter((x): x is string => Boolean(x));
}

export function buildStoreOrderChatCardView(input: StoreOrderChatCardInput): StoreOrderChatCardView {
  const order = input.order;
  const lang = input.language ?? getRuntimeAppLanguage();
  const fulfillmentType = text(order.fulfillment_type) || "pickup";
  const status = text(order.order_status) || "pending";
  const items = (input.items ?? []).map((it) => {
    const unitPrice = money(it.price_snapshot);
    const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
    const subtotal = money(it.subtotal) || unitPrice * qty;
    return {
      title: text(it.product_title_snapshot) || translate(lang, "mypage_hub_product_fallback"),
      options: orderLineOptionsSummary(it.options_snapshot_json, lang),
      unitPrice,
      qty,
      subtotal,
    };
  });
  const itemsSubtotal = items.reduce((sum, it) => sum + it.subtotal, 0);
  const deliveryFee = money(order.delivery_fee_amount);
  const rawDiscount = money(order.discount_amount);
  const giftRedemption = money(order.gift_redemption_amount);
  const platformFunded = money(order.platform_funded_amount);
  const paymentTotal = money(order.payment_amount ?? order.total_amount);
  const amountBeforeGiftRaw = money(order.amount_before_gift);
  const inferredDiscount =
    amountBeforeGiftRaw > 0 ? Math.max(0, itemsSubtotal + deliveryFee - amountBeforeGiftRaw) : 0;
  const discount = rawDiscount > 0 ? rawDiscount : inferredDiscount;
  const amountBeforeGift = amountBeforeGiftRaw || Math.max(0, itemsSubtotal + deliveryFee - discount);
  const merchantRevenue = Math.max(0, paymentTotal + giftRedemption + platformFunded);
  const orderCreatedAt = nullableText(order.created_at);

  return {
    orderId: text(order.id),
    orderNo: text(order.order_no),
    storeName: input.storeName || text(order.store_name) || translate(lang, "my_store_orders_store_fallback"),
    status,
    statusLabel: buyerOrderStatusLabel(status, lang, fulfillmentType, order.cancel_kind),
    fulfillmentType,
    fulfillmentLabel: isDeliveryFulfillment(fulfillmentType) ? "배달" : "포장·픽업",
    isDelivery: isDeliveryFulfillment(fulfillmentType),
    createdAt: orderCreatedAt,
    acceptedAt: nullableText(order.accepted_at),
    estimatedPrepMinutes: nullableInt(order.estimated_prep_minutes),
    estimatedReadyAt: nullableText(order.estimated_ready_at),
    addressLines: buildAddressLines(input, fulfillmentType),
    buyerPhone: nullableText(order.buyer_phone),
    buyerNote: nullableText(order.buyer_note ?? order.delivery_note),
    paymentMethodLabel: paymentMethodLabel(order),
    items,
    totals: {
      itemsSubtotal,
      deliveryFee,
      discount,
      amountBeforeGift,
      giftRedemption,
      merchantRevenue,
      customerRemainingPayment: paymentTotal,
      paymentTotal,
    },
    timeline: buildStoreOrderSummaryTimelineSteps({
      fulfillmentType,
      orderStatus: status,
      orderCreatedAt,
      acceptedAt: nullableText(order.accepted_at),
      statusEvents: input.events ?? [],
      cancelKind: normalizeStoreOrderCancelKind(order.cancel_kind),
    }),
  };
}

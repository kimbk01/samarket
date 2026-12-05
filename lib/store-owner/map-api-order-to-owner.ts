import { addressRecordFromOrder, formatAddress } from "@/lib/addresses/address-format";
import { orderLineOptionsSummary } from "@/lib/stores/product-line-options";
import { formatPhMobileDisplay, parsePhMobileInput, telHrefFromPhDb09 } from "@/lib/utils/ph-mobile";
import { formatStoreOrderCheckoutEtaSummary } from "@/lib/stores/format-store-order-checkout-display";
import type { OwnerOrder, OwnerOrderItem, OwnerOrderStatus, OwnerOrderType } from "./types";

type ApiOrderItem = {
  id: string;
  product_title_snapshot: string;
  price_snapshot: number;
  qty: number;
  subtotal: number;
  options_snapshot_json?: unknown;
};

export type ApiStoreOrderRow = {
  id: string;
  order_no: string;
  buyer_user_id: string;
  total_amount: number;
  discount_amount?: number | null;
  amount_before_gift?: number | null;
  gift_redemption_amount?: number | null;
  platform_funded_amount?: number | null;
  payment_amount: number;
  delivery_fee_amount?: number | null;
  delivery_courier_label?: string | null;
  payment_status: string;
  order_status: string;
  fulfillment_type: string;
  buyer_note: string | null;
  buyer_phone?: string | null;
  buyer_payment_method?: string | null;
  buyer_payment_method_detail?: string | null;
  delivery_address_summary?: string | null;
  delivery_address_detail?: string | null;
  /** 주소 단일 정의 — 주문 배달 주소 칸별 사본 */
  delivery_street?: string | null;
  delivery_place_name?: string | null;
  delivery_barangay?: string | null;
  delivery_barangay_code?: string | null;
  delivery_city_name?: string | null;
  delivery_lgu_id?: string | null;
  delivery_detail_address?: string | null;
  created_at: string;
  auto_complete_at?: string | null;
  checkout_eta_minutes?: number | null;
  checkout_route_distance_meters?: number | null;
  /** store_orders FK — 주문↔메신저 연결 후 설정 */
  community_messenger_room_id?: string | null;
  items?: ApiOrderItem[];
};

/** 주소 단일 정의 2단계 (D9) — 주문 사본 칸 → 한 줄 단계 (예전 주문만 한 줄 사본) */
function formatDeliveryAddressForOwner(row: Parameters<typeof addressRecordFromOrder>[0]): string | null {
  return formatAddress(addressRecordFromOrder(row), "oneLine");
}

function fulfillmentToOrderType(ft: string): OwnerOrderType {
  if (ft === "local_delivery") return "delivery";
  if (ft === "shipping") return "shipping";
  return "pickup";
}

function mapItems(items: ApiOrderItem[] | undefined): OwnerOrderItem[] {
  return (items ?? []).map((it) => ({
    id: it.id,
    menu_name: it.product_title_snapshot,
    options_summary: orderLineOptionsSummary(it.options_snapshot_json),
    qty: it.qty,
    line_total: Number(it.subtotal) || 0,
  }));
}

/** Supabase store_orders 행 → 오너 UI용 (구매자 실명은 프로필 미연동 시 플레이스홀더) */
export function mapApiOrderToOwnerOrder(
  row: ApiStoreOrderRow,
  ctx: { storeId: string; storeSlug: string; storeName: string }
): OwnerOrder {
  const items = mapItems(row.items);
  const product_amount = items.reduce((s, i) => s + i.line_total, 0);
  const delivery_fee = Math.max(0, Math.round(Number(row.delivery_fee_amount) || 0));
  const customer_remaining_payment = Math.max(0, Math.round(Number(row.payment_amount) || 0));
  const gift_redemption_amount = Math.max(0, Math.round(Number(row.gift_redemption_amount) || 0));
  const platform_funded_amount = Math.max(0, Math.round(Number(row.platform_funded_amount) || 0));
  const amount_before_gift =
    row.amount_before_gift == null
      ? Math.max(
          0,
          Math.round(Number(row.total_amount) || product_amount + delivery_fee) -
            Math.max(0, Math.round(Number(row.discount_amount) || 0))
        )
      : Math.max(0, Math.round(Number(row.amount_before_gift) || 0));
  const merchant_revenue_amount = Math.max(
    0,
    customer_remaining_payment + gift_redemption_amount + platform_funded_amount
  );
  const total = merchant_revenue_amount || Number(row.total_amount) || product_amount + delivery_fee;

  const rawDigits = parsePhMobileInput(row.buyer_phone ?? "");
  const buyer_phone_tel_href = rawDigits.length === 11 ? telHrefFromPhDb09(rawDigits) : null;
  const buyer_phone =
    rawDigits.length === 11
      ? formatPhMobileDisplay(rawDigits)
      : row.buyer_phone?.trim()
        ? row.buyer_phone.trim()
        : "—";

  const etaM =
    row.checkout_eta_minutes != null && Number.isFinite(Number(row.checkout_eta_minutes))
      ? Math.round(Number(row.checkout_eta_minutes))
      : null;
  const distM =
    row.checkout_route_distance_meters != null &&
    Number.isFinite(Number(row.checkout_route_distance_meters))
      ? Math.round(Number(row.checkout_route_distance_meters))
      : null;

  return {
    id: row.id,
    order_no: row.order_no,
    store_id: ctx.storeId,
    store_slug: ctx.storeSlug,
    store_name: ctx.storeName,
    /** 언어 재감사 2026-11-27: 공개 이름이 없으면 빈 값 — 화면이 `store_buyer_public_label_fallback` 키로 그린다 */
    buyer_name: "",
    buyer_phone,
    buyer_phone_tel_href,
    order_type: fulfillmentToOrderType(String(row.fulfillment_type ?? "pickup")),
    order_status: row.order_status as OwnerOrderStatus,
    product_amount,
    option_amount: 0,
    delivery_fee,
    amount_before_gift,
    gift_redemption_amount,
    customer_remaining_payment,
    merchant_revenue_amount,
    total_amount: total,
    delivery_courier_label: row.delivery_courier_label?.trim() || null,
    request_message: row.buyer_note,
    delivery_address: formatDeliveryAddressForOwner(row),
    pickup_note: null,
    created_at: row.created_at,
    updated_at: row.created_at,
    items,
    logs: [],
    buyer_cancel_request: null,
    problem_memo: null,
    cancel_reason: null,
    payment_status: row.payment_status,
    buyer_payment_method: row.buyer_payment_method?.trim() || null,
    buyer_payment_method_detail: row.buyer_payment_method_detail?.trim() || null,
    fulfillment_type: String(row.fulfillment_type ?? "pickup"),
    community_messenger_room_id: row.community_messenger_room_id?.trim() || null,
    checkout_eta_minutes: etaM,
    checkout_route_distance_meters: distM,
    checkout_eta_summary: formatStoreOrderCheckoutEtaSummary({
      checkout_eta_minutes: etaM,
      checkout_route_distance_meters: distM,
    }),
  };
}

"use client";

import { networkFailureMessageKey } from "@/lib/net/network-health.client";
import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import Link from "next/link";
import { HistoryBackTextLink } from "@/components/navigation/HistoryBackTextLink";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { postNotificationThreadRead } from "@/lib/notifications/client/notification-event-read-client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { StoreCommerceOrderTimeline } from "@/components/stores/StoreCommerceOrderTimeline";
import { formatMoneyPhp } from "@/lib/utils/format";
import {
  formatPhMobileDisplay,
  parsePhMobileInput,
  telHrefFromPhDb09,
} from "@/lib/utils/ph-mobile";
import { buyerOrderStatusLabel } from "@/lib/stores/buyer-order-status-labels";
import { isStoreOrderChatDisabledForBuyer } from "@/lib/stores/order-status-transitions";
import { StoreOrderMessengerDeepLink } from "@/components/stores/StoreOrderMessengerDeepLink";
import { buildMessengerContextInputFromStoreOrderSnapshot } from "@/lib/community-messenger/store-order-messenger-context";
import { fetchMeStoreOrderDetailDeduped } from "@/lib/stores/store-delivery-api-client";
import { StoreProductThumbnail } from "@/components/stores/common/StoreProductThumbnail";
import { buyerStoreOrderDetailPath } from "@/lib/delivery/customer/buyer-store-order-routes";

type ItemRow = {
  id: string;
  product_title_snapshot: string;
  price_snapshot: number;
  qty: number;
  subtotal: number;
  options_snapshot_json?: unknown;
};

type OrderDetail = {
  id: string;
  order_no: string;
  store_id: string;
  store_name: string;
  store_slug: string;
  owner_user_id: string;
  buyer_user_id: string;
  total_amount: number;
  discount_amount?: number | null;
  payment_amount: number;
  amount_before_gift?: number | null;
  gift_redemption_amount?: number | null;
  delivery_fee_amount?: number | null;
  payment_status: string;
  order_status: string;
  fulfillment_type: string;
  buyer_note: string | null;
  buyer_phone?: string | null;
  created_at: string;
  updated_at?: string;
  community_messenger_room_id?: string | null;
};

function buyerFulfillmentLabel(
  fulfillmentType: string,
  t: ReturnType<typeof useI18n>["t"]
): string {
  if (fulfillmentType === "pickup") return t("common_pickup_label");
  if (fulfillmentType === "local_delivery" || fulfillmentType === "shipping") {
    return t("store_delivery_tab");
  }
  return fulfillmentType;
}

export function StoreCommerceOrderDetailClient({
  storeSlug,
  orderId,
}: {
  storeSlug: string;
  orderId: string;
}) {
  const { t, safeT, language } = useI18n();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ok"; order: OrderDetail; items: ItemRow[] }
  >({ kind: "loading" });

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) {
      setState((prev) => (prev.kind === "loading" ? prev : { kind: "loading" }));
    }
    try {
      const { status, json } = await fetchMeStoreOrderDetailDeduped(orderId);
      if (status === 401) {
        if (!silent) setState({ kind: "error", message: t("common_login_required") });
        return;
      }
      if (status === 404) {
        if (!silent) setState({ kind: "error", message: t("mypage_comp_order_not_found") });
        return;
      }
      const j = json as { ok?: boolean; order?: OrderDetail; items?: ItemRow[] };
      if (!j?.ok || !j.order) {
        if (!silent) setState({ kind: "error", message: t("store_order_info_unavailable") });
        return;
      }
      const ord = j.order as OrderDetail;
      if (ord.store_slug && ord.store_slug !== storeSlug) {
        if (!silent) setState({ kind: "error", message: t("store_order_wrong_store") });
        return;
      }
      setState({ kind: "ok", order: ord, items: j.items ?? [] });
    } catch (e) {
      if (!silent) setState({ kind: "error", message: t(networkFailureMessageKey(e)) });
    }
  }, [orderId, storeSlug, t]);

  useLayoutEffect(() => {
    void load();
  }, [load]);

  useRefetchOnPageShowRestore(() => void load({ silent: true }));

  /**
   * D6 (Owner 「D6 구현 승인」 2026-11-09): 주문 상세를 실제로 본 화면이 명시적으로 읽음 — 주문 상세 GET 이
   * 더 이상 읽음 처리를 하지 않으므로, 이전과 같이 이 화면을 보면 주문 알림이 읽음이 되도록 유지한다.
   */
  const notificationReadOnceRef = useRef<string | null>(null);
  const loaded = state.kind === "ok";
  useEffect(() => {
    if (!orderId || !loaded) return;
    if (notificationReadOnceRef.current === orderId) return;
    notificationReadOnceRef.current = orderId;
    void postNotificationThreadRead(orderId, {
      threadType: "order",
      readReason: "order_detail_opened",
    });
  }, [orderId, loaded]);

  if (state.kind === "loading") {
    return <DibayPendingSpinner layout="block" />;
  }
  if (state.kind === "error") {
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-sm text-sam-muted">{state.message}</p>
        <Link href={`/stores/${encodeURIComponent(storeSlug)}`} className="mt-4 inline-block text-sm text-signature">
          {t("store_back_to_store_aria")}
        </Link>
      </div>
    );
  }

  const { order, items } = state;
  const df = Number(order.delivery_fee_amount) || 0;
  const itemsSumPhp = items.reduce((sum, it) => sum + Math.max(0, Math.round(Number(it.subtotal) || 0)), 0);
  const sub = itemsSumPhp || Math.max(0, Math.round(Number(order.total_amount) || 0) - df);
  const discount = Math.max(0, Math.round(Number(order.discount_amount) || 0));
  const giftUsed = Math.max(0, Math.round(Number(order.gift_redemption_amount) || 0));
  const amountBeforeGift = Math.max(
    0,
    Math.round(Number(order.amount_before_gift) || Math.max(0, Math.round(Number(order.total_amount) || 0) - discount))
  );
  const orderChatDisabled = isStoreOrderChatDisabledForBuyer(order.order_status);
  const statusLabel = buyerOrderStatusLabel(order.order_status, language, order.fulfillment_type, (order as { cancel_kind?: unknown }).cancel_kind);
  const fulfillmentLabel = buyerFulfillmentLabel(order.fulfillment_type, t);

  return (
    <div className="min-h-screen bg-sam-app px-4 py-4 pb-12">
      <div className="mb-4">
        <HistoryBackTextLink
          fallbackHref={`/stores/${encodeURIComponent(storeSlug)}`}
          className="text-sm text-signature"
          aria-label={t("store_back_to_store_aria")}
        >
          {t("store_back_to_store_short")}
        </HistoryBackTextLink>
      </div>
      <h1 className="text-lg font-bold text-sam-fg">{t("store_order_detail_title")}</h1>
      <p data-copyable="" className="mt-1 font-mono text-sm text-sam-muted">{order.order_no}</p>
      <p className="mt-1 text-xs text-sam-muted">
        {t("store_order_status_line", { status: statusLabel, fulfillment: fulfillmentLabel })}
      </p>

      <section className="mt-4 rounded-ui-rect border border-sam-border-soft bg-sam-surface p-4 shadow-sm">
        <h2 className="text-sm font-bold text-sam-fg">{t("store_progress_status")}</h2>
        <p className="mt-1 text-xs text-sam-muted">{t("store_order_timeline_buyer_desc")}</p>
        <div className="mt-4">
          <StoreCommerceOrderTimeline
            variant="buyer_detail"
            fulfillmentType={order.fulfillment_type}
            orderStatus={order.order_status}
            cancelKind={(order as { cancel_kind?: unknown }).cancel_kind}
          />
        </div>
      </section>

      <section className="mt-4 rounded-ui-rect border border-sam-border-soft bg-sam-surface p-4 shadow-sm">
        <h2 className="text-sm font-bold text-sam-fg">{t("store_owner_order_progress_chat_title")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-sam-muted">{t("store_order_chat_buyer_hint")}</p>
        {orderChatDisabled ? (
          <span
            className="mt-3 block w-full cursor-not-allowed rounded-ui-rect border border-sam-border bg-sam-surface-muted py-3 text-center text-sm font-semibold text-sam-meta"
            aria-disabled
          >
            {t("store_open_store_inquiry")}
          </span>
        ) : (
          <Link
            href={`/orders/store/${encodeURIComponent(order.id)}/chat`}
            className="delivery-ui mt-3 block w-full rounded-[var(--delivery-radius)] border border-[color:var(--delivery-primary)] bg-[color:var(--delivery-primary-soft)] py-3 text-center text-sm font-bold text-[color:var(--delivery-primary)]"
          >
            {t("store_open_order_progress_chat")}
          </Link>
        )}
        {order.community_messenger_room_id ? (
          <div className="mt-3">
            <StoreOrderMessengerDeepLink
              roomId={order.community_messenger_room_id}
              context={buildMessengerContextInputFromStoreOrderSnapshot({
                orderId: order.id,
                storeName: order.store_name,
                orderNo: order.order_no,
                storeId: order.store_id,
                fulfillmentType: order.fulfillment_type,
                orderStatus: order.order_status,
                paymentAmount: order.payment_amount,
                firstLineProductTitle: items[0]?.product_title_snapshot ?? null,
                thumbnailUrl: null,
              })}
            />
          </div>
        ) : null}
      </section>

      <section className="mt-4 rounded-ui-rect border border-sam-border-soft bg-sam-surface p-4 shadow-sm">
        <h2 className="text-sm font-bold text-sam-fg">{t("store_order_info")}</h2>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-sam-muted">{t("store_order_vendor")}</dt>
            <dd>{order.store_name}</dd>
          </div>
          {order.buyer_note ? (
            <div>
              <dt className="text-sam-muted">{t("store_request_label")}</dt>
              <dd className="text-sam-fg">{order.buyer_note}</dd>
            </div>
          ) : null}
          {order.buyer_phone ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt className="text-sam-muted">{t("store_contact_optional")}</dt>
              <dd>
                {(() => {
                  const d = parsePhMobileInput(order.buyer_phone ?? "");
                  const href = d.length === 11 ? telHrefFromPhDb09(d) : null;
                  const label = d.length === 11 ? formatPhMobileDisplay(d) : order.buyer_phone;
                  return href ? (
                    <a href={href} className="font-medium text-signature">
                      {label}
                    </a>
                  ) : (
                    <span className="text-sam-fg">{label}</span>
                  );
                })()}
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="mt-4 rounded-ui-rect border border-sam-border-soft bg-sam-surface p-4 shadow-sm">
        <h2 className="text-sm font-bold text-sam-fg">{t("store_menu_section")}</h2>
        <ul className="mt-2 space-y-2 text-sm">
          {items.map((it) => (
            <li key={it.id} className="flex gap-3 border-b border-sam-border-soft pb-2 last:border-0">
              <StoreProductThumbnail src={null} size={56} roundedClassName="rounded-[10px]" />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-3 font-medium">
                  <span className="min-w-0">
                    {it.product_title_snapshot} ×{it.qty}
                  </span>
                  <span className="shrink-0">{formatMoneyPhp(it.subtotal)}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t border-sam-border-soft pt-3 text-sm">
          <div className="flex justify-between">
            <span className="text-sam-muted">{t("store_product_label")}</span>
            <span>{formatMoneyPhp(sub)}</span>
          </div>
          {discount > 0 ? (
            <div className="flex justify-between">
              <span className="text-sam-muted">{t("store_owner_order_coupon_discount")}</span>
              <span>-{formatMoneyPhp(discount)}</span>
            </div>
          ) : null}
          <div className="flex justify-between">
            <span className="text-sam-muted">{t("store_delivery_fee")}</span>
            <span>{formatMoneyPhp(df)}</span>
          </div>
          {giftUsed > 0 ? (
            <>
              <div className="flex justify-between">
                <span className="text-sam-muted">
                  {safeT("gift_u4_order_amount_before_gift")}
                </span>
                <span>{formatMoneyPhp(amountBeforeGift)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-sam-muted">
                  {safeT("gift_u4_order_gift_line")}
                </span>
                <span>-{formatMoneyPhp(giftUsed)}</span>
              </div>
            </>
          ) : null}
          <div className="flex justify-between font-bold">
            <span>
              {safeT("store_order_customer_remaining_payment")}
            </span>
            <span>{formatMoneyPhp(order.payment_amount)}</span>
          </div>
        </div>
      </section>

      <Link
        href={buyerStoreOrderDetailPath(order.id)}
        className="mt-4 block text-center text-sm text-signature underline"
      >
        {t("store_manage_in_my_orders")}
      </Link>
    </div>
  );
}

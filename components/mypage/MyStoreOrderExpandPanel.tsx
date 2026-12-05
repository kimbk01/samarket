"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { StoreOrderDeliveryAddressDisplay } from "@/components/addresses/StoreOrderDeliveryAddressDisplay";
import { StoreCommerceOrderTimeline } from "@/components/stores/StoreCommerceOrderTimeline";
import { storeOrderAwaitingFirstPayment } from "@/lib/stores/store-order-awaiting-payment";
import { canBuyerRequestStoreCancel, isStoreOrderChatDisabledForBuyer } from "@/lib/stores/order-status-transitions";
import {
  orderLineOptionsDetailLines,
  orderLineOptionsSummary,
} from "@/lib/stores/product-line-options";
import { formatMoneyPhp } from "@/lib/utils/format";
import {
  formatPhMobileDisplay,
  parsePhMobileInput,
  telHrefFromPhDb09,
} from "@/lib/utils/ph-mobile";
import { formatBuyerPaymentDisplay } from "@/lib/stores/payment-methods-config";
import {
  fetchMeStoreOrderDetailDeduped,
  fetchMeStoreOrderEventsDeduped,
  patchMeStoreOrder,
  peekMeStoreOrderDetailCache,
  peekMeStoreOrderEventsCache,
} from "@/lib/stores/store-delivery-api-client";
import { useCustomerStoreOrderRowRealtime } from "@/hooks/delivery-customer/useCustomerStoreOrderRowRealtime";
import { useSupabaseStoreOrderDeliveriesRealtime } from "@/hooks/useSupabaseStoreOrderDeliveriesRealtime";
import {
  buyerStoreOrderProgressCopy,
  lineDiscountDisplayI18n,
  storeOrderEventLabels,
} from "@/lib/mypage/store-order-detail-i18n";
import { buyerOrderStatusLabel } from "@/lib/stores/buyer-order-status-labels";
import {
  resolveStoreOrderMutationErrorKey,
  resolveStoreOrdersLoadErrorKey,
  storeOrdersLoadFailureDetail,
} from "@/lib/mypage/my-store-orders-ui";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import { SupportContextProvider } from "@/components/support/SupportContextProvider";
import { buildMemberSupportContext } from "@/lib/support/support-context";
import {
  SUPPORT_TICKET_STORE_ORDER_CATEGORY,
  SUPPORT_TICKET_STORE_ORDER_ISSUE,
} from "@/lib/support/support-ticket-form";
import { shouldEnableStoreOrderSupportFab } from "@/lib/support/store-order-support-fab";
import { postNotificationThreadRead } from "@/lib/notifications/client/notification-event-read-client";
/** 색 =`--sol-panel-*` 토큰 (배달 허브에서는 기존과 같은 값 — X19·C5) */
import "@/app/store-order-list-tokens.css";

type ItemRow = {
  id: string;
  product_id: string;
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
  total_amount: number;
  discount_amount: number;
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
  store_pickup_address_lines?: string[];
  created_at: string;
  auto_complete_at?: string | null;
  estimated_ready_at?: string | null;
};

type StoreOrderEventPublic = {
  id: string;
  actor_role: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  message: string | null;
  created_at: string;
  metadata?: Record<string, unknown> | null;
};

/** 목록 row — 펼침 직후 즉시 메뉴·금액 표시용 */
export type BuyerStoreOrderExpandListSeed = {
  id: string;
  order_no: string;
  store_id: string;
  store_name: string;
  store_slug?: string;
  total_amount: number;
  payment_amount: number;
  discount_amount?: number;
  payment_status?: string;
  order_status: string;
  fulfillment_type: string;
  buyer_note?: string | null;
  created_at: string;
  items?: {
    id?: string;
    product_id?: string;
    product_title_snapshot: string;
    price_snapshot?: number;
    qty: number;
    subtotal?: number;
    options_snapshot_json?: unknown;
  }[];
};

const ACTIVE_STATUSES = new Set([
  "pending",
  "accepted",
  "preparing",
  "delivering",
  "ready_for_pickup",
  "arrived",
]);

type PanelState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ok";
      order: OrderDetail;
      items: ItemRow[];
      orderEvents?: StoreOrderEventPublic[];
      /** 목록 seed만 있을 때 주소·연락처 등 보강 중 */
      hydratingDetail?: boolean;
    };

function parseEventsFromResponse(eventsRes: { status: number; json: unknown }): StoreOrderEventPublic[] | undefined {
  if (eventsRes.status !== 200) return undefined;
  const ej = eventsRes.json as { ok?: boolean; events?: unknown };
  if (ej?.ok !== true || !Array.isArray(ej.events)) return undefined;
  return ej.events as StoreOrderEventPublic[];
}

function parseDetailFromResponse(detailRes: {
  status: number;
  json: unknown;
}): { order: OrderDetail; items: ItemRow[] } | null {
  const data = detailRes.json as {
    ok?: boolean;
    order?: OrderDetail;
    items?: ItemRow[];
  };
  if (detailRes.status === 404 || !data?.ok || !data.order) return null;
  return {
    order: data.order as OrderDetail,
    items: (data.items ?? []) as ItemRow[],
  };
}

function panelStateFromCaches(orderId: string): PanelState | null {
  const detailHit = peekMeStoreOrderDetailCache(orderId);
  if (!detailHit) return null;
  const parsed = parseDetailFromResponse(detailHit);
  if (!parsed) return null;
  const eventsHit = peekMeStoreOrderEventsCache(orderId);
  const orderEvents = eventsHit ? parseEventsFromResponse(eventsHit) : undefined;
  return {
    kind: "ok",
    order: parsed.order,
    items: parsed.items,
    orderEvents,
    hydratingDetail: false,
  };
}

function mapListSeedItems(seed: BuyerStoreOrderExpandListSeed): ItemRow[] {
  return (seed.items ?? []).map((it, index) => {
    const price = Math.round(Number(it.price_snapshot) || 0);
    const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
    const subtotal =
      typeof it.subtotal === "number" && Number.isFinite(it.subtotal) ?
        Math.round(it.subtotal)
      : price * qty;
    return {
      id: String(it.id ?? `seed-${index}`),
      product_id: String(it.product_id ?? ""),
      product_title_snapshot: it.product_title_snapshot,
      price_snapshot: price,
      qty,
      subtotal,
      options_snapshot_json: it.options_snapshot_json,
    };
  });
}

function panelStateFromListSeed(seed: BuyerStoreOrderExpandListSeed): PanelState {
  const items = mapListSeedItems(seed);
  const itemsSum = items.reduce((s, it) => s + (Number(it.subtotal) || 0), 0);
  return {
    kind: "ok",
    order: {
      id: seed.id,
      order_no: seed.order_no,
      store_id: seed.store_id,
      store_name: seed.store_name,
      store_slug: String(seed.store_slug ?? "").trim(),
      total_amount: Math.round(Number(seed.total_amount) || itemsSum),
      discount_amount: Math.round(Number(seed.discount_amount) || 0),
      payment_amount: Math.round(Number(seed.payment_amount) || 0),
      delivery_fee_amount: null,
      payment_status: String(seed.payment_status ?? "paid"),
      order_status: seed.order_status,
      fulfillment_type: seed.fulfillment_type,
      buyer_note: seed.buyer_note ?? null,
      buyer_phone: null,
      buyer_payment_method: null,
      buyer_payment_method_detail: null,
      delivery_address_summary: null,
      delivery_address_detail: null,
      store_pickup_address_lines: undefined,
      created_at: seed.created_at,
    },
    items,
    hydratingDetail: true,
  };
}

function buildInitialPanelState(orderId: string, listSeed?: BuyerStoreOrderExpandListSeed | null): PanelState {
  const fromCache = panelStateFromCaches(orderId);
  if (fromCache) return fromCache;
  if (listSeed) return panelStateFromListSeed(listSeed);
  return { kind: "loading" };
}

function formatPrepClock(iso: string | null | undefined, locale: string): string | null {
  const s = typeof iso === "string" ? iso.trim() : "";
  if (!s) return null;
  const ms = new Date(s).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function BuyerContactLine({ phone }: { phone: string }) {
  const { t } = useI18n();
  const d = parsePhMobileInput(phone);
  const href = d.length === 11 ? telHrefFromPhDb09(d) : null;
  const label = d.length === 11 ? formatPhMobileDisplay(d) : phone;
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase text-[color:var(--sol-panel-muted)]">
        {t("mypage_comp_buyer_contact_heading")}
      </p>
      <p data-copyable="" className="mt-1 text-sm text-[color:var(--sol-panel-fg)]">
        {href ? (
          <a href={href} className="font-semibold text-signature underline">
            {label}
          </a>
        ) : (
          label
        )}
      </p>
    </div>
  );
}

function AddressHydratingPlaceholder() {
  const { t } = useI18n();
  return (
    <div className="animate-pulse space-y-2" aria-busy="true">
      <div className="h-3 w-24 rounded bg-[color:var(--sol-panel-bone)]" />
      <div className="h-4 w-full rounded bg-[color:var(--sol-panel-bone)]" />
      <div className="h-4 w-3/4 rounded bg-[color:var(--sol-panel-bone)]" />
      <p className="sr-only">{t("mypage_comp_loading_short")}</p>
    </div>
  );
}

/** `/orders` 목록 카드 펼침 — 진행·주소·주문내역·결제 (리뷰·채팅은 카드 본문) */
export function MyStoreOrderExpandPanel({
  orderId,
  listSeed = null,
  onOrderMutated,
  onRequestCancel,
  cancelBusy = false,
  onNotify,
}: {
  orderId: string;
  listSeed?: BuyerStoreOrderExpandListSeed | null;
  onOrderMutated?: () => void;
  /**
   * FLW-01 — 결제 전 취소는 목록과 같은 흐름(확인 시트 → PATCH → 실패/성공 토스트 → 목록 갱신)을 쓴다.
   * 패널 안에서 확인 없이 바로 취소하지 않는다.
   */
  onRequestCancel?: () => void;
  cancelBusy?: boolean;
  /** FLW-07 — 결과 알림 (목록 화면의 `notify`: 허브는 인라인 토스트, 내정보는 공통 토스트) */
  onNotify?: (message: string, tone: "success" | "error") => void;
}) {
  const { t, safeT, language } = useI18n();
  const dateLocale = language === "ko" ? "ko-KR" : "en-PH";

  const [state, setState] = useState<PanelState>(() => buildInitialPanelState(orderId, listSeed));
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [refundErr, setRefundErr] = useState<string | null>(null);

  const mergeEvents = useCallback((orderEvents: StoreOrderEventPublic[] | undefined) => {
    if (!orderEvents?.length) return;
    setState((prev) => {
      if (prev.kind !== "ok") return prev;
      return { ...prev, orderEvents };
    });
  }, []);

  const loadEvents = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!orderId) return;
      try {
        const eventsRes = await fetchMeStoreOrderEventsDeduped(orderId);
        const orderEvents = parseEventsFromResponse(eventsRes);
        if (orderEvents) mergeEvents(orderEvents);
      } catch {
        if (!opts?.silent) {
          /* 이벤트는 보조 */
        }
      }
    },
    [mergeEvents, orderId]
  );

  const load = useCallback(
    async (opts?: { silent?: boolean; force?: boolean }) => {
      const silent = opts?.silent === true;
      const force = opts?.force === true;
      if (!orderId) return;
      if (!silent) {
        setState((prev) => (prev.kind === "ok" ? prev : { kind: "loading" }));
      }
      try {
        const detailRes = await fetchMeStoreOrderDetailDeduped(orderId, { force });
        const parsed = parseDetailFromResponse(detailRes);
        if (!parsed) {
          if (!silent) {
            const data = detailRes.json as { error?: string };
            setState({
              kind: "error",
              message: typeof data?.error === "string" ? data.error : "load_failed",
            });
          }
          return;
        }
        setState((prev) => ({
          kind: "ok",
          order: parsed.order,
          items: parsed.items,
          orderEvents: prev.kind === "ok" ? prev.orderEvents : undefined,
          hydratingDetail: false,
        }));
        void loadEvents({ silent: true });
      } catch {
        if (!silent) setState({ kind: "error", message: "network_error" });
      }
    },
    [loadEvents, orderId]
  );

  const listSeedRef = useRef(listSeed);
  listSeedRef.current = listSeed;

  /**
   * D6 (Owner 「D6 구현 승인」 2026-11-09): 사용자가 펼침 패널을 실제로 열어 주문을 보면 그때 읽음 — 주문 상세 페이지
   * (`MyStoreOrderDetailView`)와 같은 명시적 경로. 주문 상세 GET 은 더 이상 읽음 처리를 하지 않는다
   * (마우스 올림·포커스 미리받기로 읽음이 되던 결함). 패널은 펼침(클릭·`?expand=` 진입) 때만 마운트된다.
   */
  const notificationReadOnceRef = useRef<string | null>(null);
  useEffect(() => {
    if (!orderId || state.kind !== "ok") return;
    if (notificationReadOnceRef.current === orderId) return;
    notificationReadOnceRef.current = orderId;
    void postNotificationThreadRead(orderId, {
      threadType: "order",
      readReason: "order_detail_opened",
    });
  }, [orderId, state.kind]);

  useEffect(() => {
    const initial = buildInitialPanelState(orderId, listSeedRef.current);
    setState(initial);
    void load({ silent: initial.kind === "ok" });
  }, [orderId, load]);

  /** FLW-01 — 목록에서 취소 등으로 상태가 바뀌면 패널도 즉시 최신 상세로 맞춘다 (Realtime 지연 대비) */
  const seedStatus = listSeed?.order_status ?? null;
  const panelStatus = state.kind === "ok" ? state.order.order_status : null;
  useEffect(() => {
    if (!seedStatus || !panelStatus || seedStatus === panelStatus) return;
    void load({ silent: true, force: true });
  }, [seedStatus, panelStatus, load]);

  useCustomerStoreOrderRowRealtime(orderId, {
    debounceMs: 350,
    onChange: () => void load({ silent: true, force: true }),
  });

  useSupabaseStoreOrderDeliveriesRealtime(
    orderId ? { kind: "order", orderId } : null,
    { debounceMs: 420, onChange: () => void load({ silent: true, force: true }) }
  );

  if (state.kind === "loading") {
    return (
      <div className="border-t border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-bg)] px-3 py-4 text-center text-sm text-[color:var(--sol-panel-muted)]">
        {t("mypage_comp_loading_short")}
      </div>
    );
  }

  if (state.kind === "error") {
    // DSC-06 · S3-04 — 오류 코드 노출 금지, i18n 문구 + [다시 시도] (공용 상태 화면 `MyStateView`)
    return (
      <div className="border-t border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-bg)]">
        <MyStateView
          kind="error"
          error={{
            message: t(
              resolveStoreOrdersLoadErrorKey(state.message) === "mypage_oa_orders_load_failed"
                ? "mypage_order_detail_load_failed"
                : "mypage_comp_orders_supabase_unconfigured"
            ),
            detail: storeOrdersLoadFailureDetail(resolveStoreOrdersLoadErrorKey(state.message), t),
            onRetry: () => load({ force: true }),
          }}
        />
      </div>
    );
  }

  const { order, items, orderEvents, hydratingDetail } = state;
  const orderStatusLabel = (status: string) => buyerOrderStatusLabel(status, language, order.fulfillment_type, (order as { cancel_kind?: unknown }).cancel_kind);
  const prepClock = formatPrepClock(order.estimated_ready_at, dateLocale);
  const buyerProg = buyerStoreOrderProgressCopy(t, order, orderStatusLabel, prepClock);
  const isActive = ACTIVE_STATUSES.has(order.order_status);
  const payDisplay = formatBuyerPaymentDisplay(
    order.buyer_payment_method,
    order.buyer_payment_method_detail
  );
  const dash = t("mypage_comp_placeholder_dash");
  const itemsSumPhp = items.reduce((s, it) => s + (Number(it.subtotal) || 0), 0);
  const deliveryFeePhp = Math.max(0, Math.round(Number(order.delivery_fee_amount) || 0));
  const canBuyerCancel = storeOrderAwaitingFirstPayment(order);
  const canRefundRequest = canBuyerRequestStoreCancel(order.order_status, order.payment_status);
  const refundPending = order.order_status === "refund_requested";
  const cancelRequestPending = order.order_status === "cancel_requested";
  const eventLabels = storeOrderEventLabels(t);
  const hasDeliveryAddress =
    Boolean(order.delivery_address_summary?.trim()) || Boolean(order.delivery_address_detail?.trim());
  const hasPickupAddress = Boolean(order.store_pickup_address_lines?.length);
  const showAddressHydrating =
    hydratingDetail && !hasDeliveryAddress && !hasPickupAddress;

  async function requestRefund() {
    setRefundErr(null);
    setRefundBusy(true);
    try {
      // 진행 중 취소 요청 — 매장이 승인·반려 (사유 필수)
      const { json } = await patchMeStoreOrder(orderId, {
        request_cancel: true,
        cancel_reason: refundReason.trim(),
      });
      const j = json as { ok?: boolean; error?: string };
      if (!j?.ok) {
        const code = typeof j.error === "string" ? j.error : "cancel_request_failed";
        setRefundErr(t(resolveStoreOrderMutationErrorKey("request_cancel", code)));
        return;
      }
      // FLW-07 — 내정보 상세와 같은 성공 안내 + 입력 초기화
      setRefundReason("");
      onNotify?.(t("mypage_oa_cancel_request_sent"), "success");
      await load({ silent: true, force: true });
      onOrderMutated?.();
    } catch {
      setRefundErr(t("mypage_comp_network_error"));
    } finally {
      setRefundBusy(false);
    }
  }

  /**
   * FLW-05 — 주문 단위 고객센터 진입(ORDER · STORE_ORDER)은 내정보 상세와 같은 조건으로 정식 패널에도 둔다.
   * 알림·구 상세 리다이렉트·채팅 「돌아가기」가 모두 이 패널로 온다.
   */
  const supportContext = buildMemberSupportContext({
    enabled:
      shouldEnableStoreOrderSupportFab(order) || refundPending || canRefundRequest || canBuyerCancel,
    // 접수형 2단계(Owner 2026-11-10): 주문 문제는 매장에 먼저(주문 채팅) — 고객센터는 신고 › 매장 신고(주문 분쟁)
    category: SUPPORT_TICKET_STORE_ORDER_CATEGORY,
    issueType: SUPPORT_TICKET_STORE_ORDER_ISSUE,
    sourceSurface: "orders_hub_store_order_expand",
    referenceType: "STORE_ORDER",
    referenceId: String(order.id ?? orderId),
    // 실기(2026-11-10): 매장명 먼저 — 긴 주문번호에 매장명이 잘리지 않게
    referenceTitle: [order.store_name, order.order_no].filter(Boolean).join(" · "),
    storeChatHref: isStoreOrderChatDisabledForBuyer(String(order.order_status ?? ""))
      ? undefined
      : `/orders/store/${encodeURIComponent(String(order.id ?? orderId))}/chat`,
  });

  return (
    <SupportContextProvider value={supportContext}>
    <div className="border-t border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-bg)] px-3 py-3 sm:px-4">
      {isActive ? (
        <div className="mb-3 rounded-ui-rect border border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-card-bg)] px-3 py-3">
          <p className="text-[12px] font-bold text-[color:var(--delivery-primary)]">
            {buyerProg.headline}
          </p>
          {buyerProg.lines.length ? (
            <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-[12px] leading-snug text-[color:var(--sol-panel-muted)]">
              {buyerProg.lines.map((line, i) => (
                <li key={`${i}:${line}`}>{line}</li>
              ))}
            </ul>
          ) : null}
          <div className="mt-3">
            <StoreCommerceOrderTimeline
              variant="buyer_detail"
              fulfillmentType={order.fulfillment_type}
              orderStatus={order.order_status}
              cancelKind={(order as { cancel_kind?: unknown }).cancel_kind}
          />
          </div>
        </div>
      ) : null}

      <div className="space-y-3 rounded-ui-rect border border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-card-bg)] p-3">
        {showAddressHydrating ?
          <AddressHydratingPlaceholder />
        : order.fulfillment_type === "pickup" ?
          order.store_pickup_address_lines && order.store_pickup_address_lines.length > 0 ?
            <div className="text-sm text-[color:var(--sol-panel-fg)]">
              <p className="text-[11px] font-semibold uppercase text-[color:var(--sol-panel-muted)]">
                {t("mypage_comp_address_pickup_heading")}
              </p>
              {order.store_pickup_address_lines.map((line, i) => (
                <p key={i} className={i === 0 ? "mt-1 font-medium" : "text-[color:var(--sol-panel-muted)]"}>
                  {line}
                </p>
              ))}
            </div>
          : null
        : hasDeliveryAddress ?
          <div>
            <p className="text-[11px] font-semibold uppercase text-[color:var(--sol-panel-muted)]">
              {t("mypage_comp_address_delivery_heading")}
            </p>
            <div className="mt-1 text-sm text-[color:var(--sol-panel-fg)]">
              <StoreOrderDeliveryAddressDisplay
                summary={order.delivery_address_summary}
                detail={order.delivery_address_detail}
                showDetailLabel={false}
              />
            </div>
          </div>
        : null}

        {order.buyer_phone?.trim() ?
          <BuyerContactLine phone={order.buyer_phone.trim()} />
        : null}

        {items.length > 0 ? (
          <div>
            <p className="text-[11px] font-semibold uppercase text-[color:var(--sol-panel-muted)]">
              {t("mypage_comp_order_lines_heading")}
            </p>
            <ul className="mt-2 space-y-2">
              {items.map((it) => {
                const optLines = orderLineOptionsDetailLines(it.options_snapshot_json);
                const optSum = orderLineOptionsSummary(it.options_snapshot_json);
                return (
                  <li
                    key={it.id}
                    className="rounded-ui-rect border border-[color:var(--sol-panel-line)] bg-[color:var(--sol-panel-line-bg)] px-2.5 py-2 text-sm"
                  >
                    <div className="flex justify-between gap-2">
                      <span className="min-w-0 font-medium text-[color:var(--sol-panel-fg)]">
                        {it.product_title_snapshot}
                      </span>
                      <span className="shrink-0 text-[color:var(--sol-panel-muted)]">× {it.qty}</span>
                    </div>
                    {optLines.length > 0 ? (
                      <ul className="mt-1 space-y-0.5 text-[12px] text-[color:var(--sol-panel-muted)]">
                        {optLines.map((row, i) => (
                          <li key={i}>{row.title}</li>
                        ))}
                      </ul>
                    ) : optSum ? (
                      <p className="mt-1 text-[12px] text-[color:var(--sol-panel-muted)]">{optSum}</p>
                    ) : null}
                    <div className="mt-1 flex justify-between text-[12px]">
                      <span className="text-[color:var(--sol-panel-muted)]">
                        {lineDiscountDisplayI18n(
                          t,
                          Number(it.price_snapshot) || 0,
                          Number(it.qty) || 0,
                          Number(it.subtotal) || 0
                        )}
                      </span>
                      <span className="font-semibold tabular-nums text-[color:var(--sol-panel-fg)]">
                        {formatMoneyPhp(Number(it.subtotal) || 0)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="border-t border-[color:var(--sol-panel-line)] pt-3 text-sm">
          <div className="flex justify-between gap-2 text-[color:var(--sol-panel-muted)]">
            <span>{t("mypage_comp_items_subtotal")}</span>
            <span>{formatMoneyPhp(itemsSumPhp)}</span>
          </div>
          {Math.round(Number(order.discount_amount) || 0) > 0 ? (
            <div className="mt-1 flex justify-between gap-2 text-[color:var(--sol-panel-danger)]" data-order-coupon-discount="1">
              <span>
                {t("store_owner_order_coupon_discount")}
                {[
                  (order as { coupon_offer_title?: string | null }).coupon_offer_title,
                  (order as { coupon_number?: string | null }).coupon_number,
                ]
                  .filter(Boolean)
                  .length > 0 ? (
                  <span className="mt-0.5 block text-xs font-normal text-sam-muted">
                    {[
                      (order as { coupon_offer_title?: string | null }).coupon_offer_title,
                      (order as { coupon_number?: string | null }).coupon_number,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </span>
              <span>−{formatMoneyPhp(Math.round(Number(order.discount_amount) || 0))}</span>
            </div>
          ) : null}
          {Math.round(Number((order as { gift_redemption_amount?: number }).gift_redemption_amount) || 0) >
          0 ? (
            <div className="mt-1 flex justify-between gap-2 text-[color:var(--sol-panel-danger)]" data-order-gift-redemption="1">
              <span>
                {safeT("gift_u4_order_gift_line")}
              </span>
              <span>
                −
                {formatMoneyPhp(
                  Math.round(
                    Number((order as { gift_redemption_amount?: number }).gift_redemption_amount) || 0
                  )
                )}
              </span>
            </div>
          ) : null}
          {(() => {
            const giftUsed = Math.round(
              Number((order as { gift_redemption_amount?: number }).gift_redemption_amount) || 0
            );
            const st = String(order.order_status ?? "").toLowerCase();
            const refunded =
              st === "refunded" || st === "cancelled" || String(order.payment_status ?? "") === "refunded";
            if (!giftUsed || !refunded) return null;
            return (
              <div className="mt-1 flex justify-between gap-2 text-[color:var(--sol-panel-success)]" data-order-gift-restored="1">
                <span>
                  {safeT("gift_u4_order_gift_restored")}
                </span>
                <span>+{formatMoneyPhp(giftUsed)}</span>
              </div>
            );
          })()}
          <div className="mt-1 flex justify-between gap-2 text-[color:var(--sol-panel-muted)]">
            <span>{t("mypage_comp_delivery_fee")}</span>
            <span>
              {deliveryFeePhp > 0 ? formatMoneyPhp(deliveryFeePhp) : t("mypage_comp_currency_zero")}
            </span>
          </div>
          <div className="mt-2 flex justify-between gap-2 border-t border-[color:var(--sol-panel-line)] pt-2 font-bold text-[color:var(--sol-panel-fg)]">
            <span>{t("mypage_comp_grand_total")}</span>
            <span>{formatMoneyPhp(order.payment_amount)}</span>
          </div>
          {payDisplay !== dash ? (
            <p className="mt-2 text-[12px] text-[color:var(--sol-panel-muted)]">
              {t("mypage_comp_payment_method_label", { method: payDisplay })}
            </p>
          ) : null}
          <p className="mt-1 text-[12px] text-[color:var(--sol-panel-muted)]">
            {t("mypage_comp_order_date_line", {
              datetime: new Date(order.created_at).toLocaleString(dateLocale),
            })}
          </p>
        </div>
      </div>

      {orderEvents && orderEvents.length > 0 ? (
        <div className="mt-3 rounded-ui-rect border border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-card-bg)] p-3">
          <p className="text-[11px] font-semibold uppercase text-[color:var(--sol-panel-muted)]">
            {t("mypage_comp_order_history_heading")}
          </p>
          <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
            {orderEvents.slice(0, 8).map((ev) => (
              <li key={ev.id} className="text-[12px] text-[color:var(--sol-panel-muted)]">
                <span className="font-medium text-[color:var(--sol-panel-fg)]">
                  {eventLabels[ev.event_type] ?? ev.event_type}
                </span>
                {" · "}
                {new Date(ev.created_at).toLocaleString(dateLocale)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {order.store_slug ?
        <div className="mt-3">
          <Link
            href={`/stores/${encodeURIComponent(order.store_slug)}`}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-ui-rect border border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-card-bg)] px-3 text-sm font-semibold text-[color:var(--sol-panel-fg)]"
          >
            {t("mypage_comp_view_store")}
          </Link>
        </div>
      : null}

      {canBuyerCancel && onRequestCancel ?
        <button
          type="button"
          disabled={cancelBusy}
          onClick={onRequestCancel}
          className="mt-2 w-full rounded-ui-rect border border-[color:var(--sol-panel-danger-border)] bg-[color:var(--sol-panel-card-bg)] py-2.5 text-sm font-semibold text-[color:var(--sol-panel-danger)] disabled:opacity-50"
        >
          {cancelBusy ? t("mypage_comp_processing") : t("mypage_comp_cancel_order")}
        </button>
      : null}

      {refundPending || cancelRequestPending ?
        <p className="mt-2 rounded-ui-rect bg-[color:var(--sol-panel-info-bg)] px-3 py-2 text-sm text-[color:var(--sol-panel-info-fg)]">
          {t(cancelRequestPending ? "mypage_comp_cancel_req_pending_notice" : "mypage_comp_refund_pending_notice")}
        </p>
      : null}

      {canRefundRequest ?
        <div className="mt-2 rounded-ui-rect border border-[color:var(--sol-panel-border)] bg-[color:var(--sol-panel-card-bg)] p-3">
          <textarea
            className="w-full rounded-ui-rect border border-[color:var(--sol-panel-border)] px-2 py-1.5 text-sm"
            rows={2}
            maxLength={500}
            value={refundReason}
            onChange={(ev) => setRefundReason(ev.target.value)}
            placeholder={t("mypage_comp_cancel_req_reason_placeholder")}
          />
          {refundErr ? <p className="mt-1 text-sm text-[color:var(--sol-panel-danger)]">{refundErr}</p> : null}
          <button
            type="button"
            disabled={refundBusy || refundReason.trim().length < 2}
            onClick={() => void requestRefund()}
            className="mt-2 w-full rounded-ui-rect border border-[color:var(--sol-panel-border)] py-2 text-sm font-medium disabled:opacity-50"
          >
            {refundBusy ? t("mypage_comp_processing") : t("mypage_comp_cancel_req_submit")}
          </button>
        </div>
      : null}
    </div>
    </SupportContextProvider>
  );
}

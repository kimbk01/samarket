"use client";

import Link from "next/link";
import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { AppBackButton } from "@/components/navigation/AppBackButton";
import { SectorHeaderBar } from "@/components/layout/sector-header/SectorHeaderBar";
import { SectorHeaderTitle } from "@/components/layout/sector-header/SectorHeaderTitle";
import { formatMoneyPhp } from "@/lib/utils/format";
import {
  formatPhMobileDisplay,
  parsePhMobileInput,
  telHrefFromPhDb09,
} from "@/lib/utils/ph-mobile";
import { buyerOrderStatusLabel } from "@/lib/stores/buyer-order-status-labels";
import { orderLineOptionsSummary } from "@/lib/stores/product-line-options";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { StoreOrderDeliveryAddressDisplay } from "@/components/addresses/StoreOrderDeliveryAddressDisplay";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { useRegisterOpenOverlay } from "@/lib/ui/use-register-open-overlay";
import { useOverlayHardwareBack } from "@/lib/ui/overlay-back-stack";

export type StoreOrderBuyerOrderPayload = {
  order_no?: string;
  order_status: string;
  payment_status: string;
  store_name: string;
  fulfillment_type?: string;
  /** 픽업 시 매장 등록 주소 */
  store_pickup_address_lines?: string[];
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
  buyer_phone?: string | null;
  buyer_note?: string | null;
  payment_amount: number;
  discount_amount?: number | null;
  delivery_fee_amount?: number | null;
  buyer_payment_method?: string | null;
  buyer_payment_method_detail?: string | null;
  created_at?: string | null;
  accepted_at?: string | null;
  estimated_prep_minutes?: number | null;
  estimated_ready_at?: string | null;
};

export type StoreOrderBuyerItemPayload = {
  product_title_snapshot: string;
  price_snapshot: number;
  qty: number;
  subtotal?: number | null;
  options_snapshot_json?: unknown;
};

type Props = {
  backHref: string;
  title: string;
  orderId: string;
  order: StoreOrderBuyerOrderPayload | null;
  items: StoreOrderBuyerItemPayload[];
  orderLoading: boolean;
  orderError: string | null;
  canCancel: boolean;
  cancelBusy: boolean;
  onCancel: () => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
  moreMenuPanel: React.ReactNode;
  onMoreMenuClick: () => void;
  chatRoomId: string;
  /** 패널을 열 때 아직 미전송이면 매장으로 확인 문구 자동 전송, 성공 시 true */
  onSendOrderMatchAck: () => Promise<boolean>;
  buyerChatSoundOn: boolean;
  onBuyerChatSoundOnChange: (on: boolean) => void;
};

export function StoreOrderBuyerChatTop({
  backHref,
  title,
  orderId,
  order,
  items,
  orderLoading,
  orderError,
  canCancel,
  cancelBusy,
  onCancel,
  menuRef,
  moreMenuPanel,
  onMoreMenuClick,
  chatRoomId,
  onSendOrderMatchAck,
  buyerChatSoundOn,
  onBuyerChatSoundOnChange,
}: Props) {
  const { t, language } = useI18n();
  const [statusBannerVisible, setStatusBannerVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useRegisterOpenOverlay(drawerOpen);
  // S4 (Owner 승인 2026-11-18): 떠 있는 동안 ◁ = 이 창만 닫음(Android PopupWindow·Dialog 와 같음, 기존 닫기 재사용).
  useOverlayHardwareBack(drawerOpen, () => setDrawerOpen(false));
  const [mounted, setMounted] = useState(false);
  const [matchAcked, setMatchAcked] = useState(false);
  const ackDoneRef = useRef(false);
  const ackSendingRef = useRef(false);
  const matchAckStorageKey = `kasama.storeOrder.matchAck.v1:${chatRoomId}`;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(matchAckStorageKey)) {
        ackDoneRef.current = true;
        setMatchAcked(true);
      }
    } catch {
      /* ignore */
    }
  }, [matchAckStorageKey]);

  const runMatchAckIfNeeded = useCallback(async () => {
    if (ackDoneRef.current || ackSendingRef.current) return;
    ackSendingRef.current = true;
    const ok = await onSendOrderMatchAck();
    ackSendingRef.current = false;
    if (ok) {
      ackDoneRef.current = true;
      try {
        sessionStorage.setItem(matchAckStorageKey, "1");
      } catch {
        /* ignore */
      }
      setMatchAcked(true);
    }
  }, [matchAckStorageKey, onSendOrderMatchAck]);

  useEffect(() => {
    if (!drawerOpen) return;
    void runMatchAckIfNeeded();
  }, [drawerOpen, runMatchAckIfNeeded]);

  useEffect(() => {
    if (!drawerOpen || typeof document === "undefined") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen || typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const statusLabel = order != null ? buyerOrderStatusLabel(order.order_status, language, order.fulfillment_type ?? "local_delivery", (order as { cancel_kind?: unknown }).cancel_kind) : "";

  const phone09 =
    order?.buyer_phone != null && String(order.buyer_phone).trim()
      ? parsePhMobileInput(String(order.buyer_phone))
      : "";
  const phoneDisplay = phone09 ? formatPhMobileDisplay(phone09) : "";
  const phoneHref = phone09 ? telHrefFromPhDb09(phone09) : null;

  const orderBody = (
    <>
      {orderLoading ? (
        <p className="text-center sam-text-body font-normal leading-[1.34] tracking-[-0.01em] text-muted">
          {t("store_order_info_loading")}
        </p>
      ) : orderError ? (
        <p className="text-center sam-text-body font-normal leading-[1.34] text-red-600">{orderError}</p>
      ) : order == null ? (
        <p className="text-center sam-text-body font-normal leading-[1.34] tracking-[-0.01em] text-muted">
          {t("store_order_info_unavailable")}
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-ui-rect bg-[var(--sub-bg)] px-3.5 py-3.5 shadow-none ring-1 ring-sam-border">
          {statusBannerVisible && statusLabel ? (
            <div className="mb-3 flex items-start justify-end gap-1">
              <span className="inline-flex max-w-[85%] items-center gap-1 rounded-full bg-amber-100 px-3 py-1.5 sam-text-helper font-semibold leading-tight text-amber-900 ring-1 ring-amber-200/80">
                {statusLabel}
                <button
                  type="button"
                  onClick={() => setStatusBannerVisible(false)}
                  className="rounded p-0.5 text-amber-800 hover:bg-amber-200/50"
                  aria-label={t("store_status_banner_dismiss_aria")}
                >
                  ×
                </button>
              </span>
            </div>
          ) : null}

          <ul className="space-y-2.5 sam-text-body font-normal leading-[1.34] tracking-[-0.01em] text-foreground">
            {order.fulfillment_type === "pickup" &&
            order.store_pickup_address_lines &&
            order.store_pickup_address_lines.length > 0 ?
              <li className="flex gap-2">
                <span className="shrink-0" aria-hidden>
                  🏪
                </span>
                <span className="min-w-0">
                  <span className="block sam-text-helper font-semibold text-muted">
                    {t("store_pickup_address_heading")}
                  </span>
                  {order.store_pickup_address_lines.map((line, i) => (
                    <span key={i} className="mt-0.5 block">
                      {line}
                    </span>
                  ))}
                </span>
              </li>
            : null}
            {order.fulfillment_type !== "pickup" &&
            (order.delivery_address_summary?.trim() || order.delivery_address_detail?.trim()) ?
              <li className="flex gap-2">
                <span className="shrink-0" aria-hidden>
                  🗺️
                </span>
                <span className="min-w-0">
                  <span className="block sam-text-helper font-semibold text-muted">
                    {t("store_delivery_address_heading")}
                  </span>
                  <StoreOrderDeliveryAddressDisplay
                    className="mt-0.5"
                    order={order}
                  />
                </span>
              </li>
            : null}
            {phoneDisplay ? (
              <li className="flex gap-2">
                <span className="shrink-0" aria-hidden>
                  📞
                </span>
                {phoneHref != null ? (
                  <a href={phoneHref} className="min-w-0 font-medium text-signature underline">
                    {phoneDisplay}
                  </a>
                ) : (
                  <span className="min-w-0">{phoneDisplay}</span>
                )}
              </li>
            ) : null}
            {items.map((it, idx) => {
              const opt = orderLineOptionsSummary(it.options_snapshot_json);
              const titleLine = [it.product_title_snapshot, opt].filter(Boolean).join(" · ");
              return (
                <li key={idx} className="flex gap-2">
                  <span className="shrink-0" aria-hidden>
                    🍲
                  </span>
                  <span className="min-w-0">
                    {titleLine} {formatMoneyPhp(it.price_snapshot)} × {it.qty}
                  </span>
                </li>
              );
            })}
            {order.fulfillment_type !== "pickup" &&
            order.delivery_fee_amount != null &&
            Number(order.delivery_fee_amount) > 0 ?
              <li className="pl-7 sam-text-body-secondary text-muted">
                {t("store_delivery_fee_line", { amount: formatMoneyPhp(order.delivery_fee_amount) })}
              </li>
            : null}
            <li className="pl-7 sam-text-body font-semibold leading-[1.34] tracking-[-0.02em] text-foreground">
              {t("store_order_payment_total_line", { amount: formatMoneyPhp(order.payment_amount) })}
            </li>
            {order.buyer_note?.trim() ? (
              <li className="flex gap-2 border-t border-sam-border pt-2.5 sam-text-body text-foreground">
                <span className="shrink-0 sam-text-helper font-semibold text-muted">{t("store_request_label")}</span>
                <span className="min-w-0">{order.buyer_note.trim()}</span>
              </li>
            ) : null}
          </ul>
        </div>
      )}
    </>
  );

  const drawer =
    mounted && typeof document !== "undefined"
      ? createPortal(
          <>
            <button
              type="button"
              className={`${OverlayUi.backdrop} !fixed z-[60] transition-opacity duration-300 ease-out ${
                drawerOpen ? "pointer-events-auto !opacity-100" : "pointer-events-none !opacity-0"
              }`}
              onClick={() => setDrawerOpen(false)}
              aria-label={t("common_close")}
              aria-hidden={!drawerOpen}
            />
            <div
              className={`fixed top-0 right-0 z-[70] flex h-[100dvh] w-[min(100vw,22rem)] flex-col bg-sam-surface shadow-[-6px_0_24px_rgba(0,0,0,0.12)] transition-transform duration-300 ease-out ${
                drawerOpen ? "translate-x-0" : "translate-x-full"
              }`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="store-order-drawer-title"
            >
              <div className="flex shrink-0 items-center gap-2 border-b border-sam-border px-3 py-3">
                <h2
                  id="store-order-drawer-title"
                  className="min-w-0 flex-1 sam-text-body-lg font-semibold leading-[21px] tracking-[-0.02em] text-foreground"
                >
                  {t("store_order_history_drawer_title")}
                </h2>
                <div className="relative flex shrink-0 items-center" ref={menuRef}>
                  <button
                    type="button"
                    onClick={onMoreMenuClick}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full sam-text-page-title font-normal leading-none text-foreground hover:bg-black/[0.05]"
                    aria-label={t("store_order_drawer_menu_aria")}
                  >
                    ⋯
                  </button>
                  {moreMenuPanel}
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full sam-text-hero font-light leading-none text-foreground hover:bg-black/[0.05]"
                  aria-label={t("common_close")}
                >
                  ×
                </button>
              </div>
              <div className="shrink-0 border-b border-sam-border px-3 py-2.5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!canCancel || cancelBusy}
                    onClick={onCancel}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-red-200/90 bg-sam-surface px-3.5 sam-text-body font-normal leading-[18px] tracking-[-0.01em] text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-red-300 sam-text-body-secondary font-normal leading-none">
                      ×
                    </span>
                    <span className="flex items-center">{t("store_order_cancel_btn")}</span>
                  </button>
                  <Link
                    href={`/my/store-orders/${encodeURIComponent(orderId)}`}
                    onClick={() => setDrawerOpen(false)}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-sam-border bg-sam-surface px-3.5 sam-text-body font-normal leading-[18px] tracking-[-0.01em] text-foreground"
                  >
                    <DocIcon className="h-[18px] w-[18px] shrink-0 text-muted" />
                    <span className="flex items-center">{t("store_order_view_detail_btn")}</span>
                  </Link>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">{orderBody}</div>
            </div>
          </>,
          document.body
        )
      : null;

  return (
    <>
      {/* 헤더 SSOT 4단계 — 공통 줄 부품(높이 52 · 뒤로 48@x4 · 제목 17px/600 가운데 · 아이콘 48/24) */}
      <div className="border-b border-sam-border bg-[color:var(--dibay-domain-surface)]">
        <SectorHeaderBar
          left={<AppBackButton preferHistoryBack backHref={backHref} />}
          center={<SectorHeaderTitle as="h1">{title}</SectorHeaderTitle>}
          right={
            <div className="flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={`sector-header-action ${
                  !matchAcked ? "ring-2 ring-amber-400/80 ring-offset-2 ring-offset-white" : ""
                }`}
                aria-expanded={drawerOpen}
                aria-label={
                  drawerOpen ? t("store_order_history_panel_close_aria") : t("store_order_history_panel_open_aria")
                }
              >
                <span className={`${!matchAcked ? "animate-pulse" : ""}`} aria-hidden>
                  <svg
                    className="h-5 w-5 text-sam-fg"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onBuyerChatSoundOnChange(!buyerChatSoundOn)}
                className="sector-header-action"
                aria-label={buyerChatSoundOn ? t("store_chat_notify_on_aria") : t("store_chat_notify_off_aria")}
                aria-pressed={buyerChatSoundOn}
              >
                {buyerChatSoundOn ? (
                  <svg
                    className="h-[22px] w-[22px] text-sam-fg"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                    />
                  </svg>
                ) : (
                  <span className="relative inline-flex h-6 w-6 items-center justify-center" aria-hidden>
                    <svg
                      className="h-[22px] w-[22px] text-sam-muted"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                      />
                    </svg>
                    <span className="pointer-events-none absolute -bottom-0.5 -right-1 sam-text-body-secondary leading-none">
                      🔇
                    </span>
                  </span>
                )}
              </button>
            </div>
          }
        />
      </div>

      {drawer}
    </>
  );
}

function DocIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
      />
    </svg>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatPhtDisplayDateTime } from "@/lib/time/format-pht-display";
import { OWNER_STORE_STACK_Y_CLASS } from "@/lib/business/owner-store-stack";
import { DibayBottomSheet } from "@/components/ui/dibay-overlay";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { useOwnerAdminBottomSheetKeyboard } from "@/lib/business/use-owner-admin-bottom-sheet-keyboard";
import { DELIVERY_AD_OWNER_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { DeliveryAdOwnerPartnerStepProgress } from "@/components/stores/advertising/DeliveryAdOwnerPartnerStepProgress";
import { DELIVERY_AD_OWNER_PRIMARY_BTN_CLASS } from "@/lib/stores/advertising/delivery-ad-owner-ui-presentation";
import { OwnerIosCashPurchaseNotice } from "@/components/business/owner/OwnerIosCashPurchaseNotice";
import { ownerPartnerErrorKey } from "@/lib/stores/advertising/owner-ad-error-copy";
import {
  dibayShellRequestHeaders,
  useIosAppDigitalPurchaseBlocked,
} from "@/lib/apple-iap/use-ios-digital-purchase-blocked";
import { DELIVERY_AD_PARTNER_PERIOD_DAYS_DEFAULT } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  resolvePartnerWithdrawConfirmCopy,
  resolvePartnerWithdrawDoneCopy,
  type PartnerWithdrawCopy,
} from "@/lib/stores/advertising/owner-partner-withdraw-copy";

/** P7 — 가입 버튼 대신 보여 줄 안내 (already_open 은 상태 줄이 이미 보이므로 없음) */
const PARTNER_APPLY_BLOCKED_KEY: Partial<Record<string, MessageKey>> = {
  store_not_approved: "owner_ads_error_store_not_approved",
  store_suspended: "owner_ads_error_store_suspended",
  not_accepting: "owner_ads_error_not_accepting",
  config_disabled: "owner_ads_error_unavailable",
  fee_not_configured: "owner_ads_error_unavailable",
};

type PartnerPayload = {
  ok?: boolean;
  error?: string;
  payment?: { status: string };
  config?: {
    enabled: boolean;
    acceptingNewMembers: boolean;
    monthlyFeeMinor: number | null;
    monthlyFeeLabel: string | null;
    advertisingDiscountPercent: number;
  } | null;
  membership?: {
    id: string;
    status: string;
    periodStart: string | null;
    periodEnd: string | null;
    feeSnapshotLabel: string | null;
    advertisingDiscountPercentSnapshot: number;
    /** ADS-05 — server read-time derivation (ACTIVE past period end). */
    periodExpired?: boolean;
  } | null;
  canApply?: boolean;
  /** P7 — 가입 버튼을 숨긴 이유 */
  applyBlockedReason?: string | null;
  canRequestCancel?: boolean;
  /** P5 — 가입 대기 중 신청 취소 가능 */
  canWithdraw?: boolean;
  /** D6 — 신청 취소 시 돌려줄 이용료 (null = 읽기 실패·가입 대기 아님) */
  withdrawRefund?: { fundingSecured: boolean; feeMinor: number | null } | null;
};

type HubStore = {
  id: string;
  storeName: string;
  profileImageUrl: string | null;
};

export function OwnerDeliveryAdPartnerView() {
  const { t, language } = useI18n();
  const iosCashPurchaseBlocked = useIosAppDigitalPurchaseBlocked();
  const searchParams = useSearchParams();
  const storeIdParam = searchParams.get("storeId")?.trim() || "";
  const [stores, setStores] = useState<HubStore[]>([]);
  const [storeId, setStoreId] = useState(storeIdParam);
  const [storeSheetOpen, setStoreSheetOpen] = useState(false);
  const { contentPaddingBottomPx } = useOwnerAdminBottomSheetKeyboard(storeSheetOpen);
  const [data, setData] = useState<PartnerPayload | null>(null);
  const [busy, setBusy] = useState(false);
  /** ADS-04 — one idempotency key per apply attempt; kept across retries until the apply succeeds. */
  const applyRequestIdRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** P14② — 매장 목록을 다 불러왔는지 (0곳이면 빈 상태 안내) */
  const [storesLoaded, setStoresLoaded] = useState(false);
  const [storesFailed, setStoresFailed] = useState(false);
  const [confirm, setConfirm] = useState<"cancel_request" | "withdraw" | null>(null);
  /** D6 — 신청 취소 완료 안내 (서버가 실제로 돌려준 금액) */
  const [doneNotice, setDoneNotice] = useState<PartnerWithdrawCopy | null>(null);

  const loadStores = useCallback(async () => {
    let json: {
      ok?: boolean;
      stores?: Array<{ id: string; storeName: string; profileImageUrl?: string | null }>;
    } = {};
    let resOk = false;
    try {
      const res = await fetch("/api/me/delivery-ads", { credentials: "include" });
      resOk = res.ok;
      json = (await res.json().catch(() => ({}))) as typeof json;
    } catch {
      resOk = false;
    }
    setStoresLoaded(true);
    setStoresFailed(!(resOk && json.ok));
    if (resOk && json.ok) {
      const list = (json.stores ?? []).map((s) => ({
        id: s.id,
        storeName: s.storeName,
        profileImageUrl: s.profileImageUrl ?? null,
      }));
      setStores(list);
      if (!storeId && list[0]) setStoreId(list[0].id);
      else if (storeIdParam && list.some((s) => s.id === storeIdParam)) {
        setStoreId(storeIdParam);
      }
    }
  }, [storeId, storeIdParam]);

  const load = useCallback(async (sid: string) => {
    if (!sid) return;
    setError(null);
    try {
      const res = await fetch(
        `/api/me/delivery-ads/partner?storeId=${encodeURIComponent(sid)}`,
        { credentials: "include" }
      );
      const json = (await res.json()) as PartnerPayload;
      if (!res.ok || !json.ok) {
        setError(json.error ?? "load_failed");
        setData(null);
        return;
      }
      setData(json);
    } catch {
      setError("network");
    }
  }, []);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  useEffect(() => {
    if (storeId) void load(storeId);
  }, [storeId, load]);

  const selectedStore = useMemo(
    () => stores.find((s) => s.id === storeId) ?? null,
    [stores, storeId]
  );

  const statusCopy = useMemo(() => {
    const st = data?.membership?.status;
    if (!st) return null;
    if (data?.membership?.periodExpired) return t("stores_expired");
    if (st === "PENDING_REVIEW") return t("owner_ads_partner_status_pending");
    if (st === "ACTIVE") return t("owner_ads_partner_status_active");
    if (st === "CANCEL_PENDING") return t("owner_ads_partner_status_cancel_pending");
    // P5 — 가입 대기에서 사장님이 취소한 행 = ENDED + 시작 없음
    if (st === "ENDED" && !data?.membership?.periodStart) return t("owner_ads_partner_status_withdrawn");
    if (st === "ENDED") return t("owner_ads_partner_status_ended");
    if (st === "REJECTED") return t("owner_ads_status_rejected");
    return t("owner_ads_partner_status_none");
  }, [data, t]);

  const run = async (op: "apply" | "cancel_request" | "withdraw") => {
    if (!storeId) return;
    setBusy(true);
    setError(null);
    setDoneNotice(null);
    if (op === "apply" && !applyRequestIdRef.current) {
      applyRequestIdRef.current =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `partner_apply_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    }
    try {
      const res = await fetch("/api/me/delivery-ads/partner", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...dibayShellRequestHeaders() },
        body: JSON.stringify({
          op,
          storeId,
          membershipId: data?.membership?.id,
          requestId: op === "apply" ? applyRequestIdRef.current : undefined,
          /** C-DB SA-09: 화면에 보인 회비 — 바뀌었으면 서버가 차감 없이 막는다 */
          expectedFeeMinor: op === "apply" ? (data?.config?.monthlyFeeMinor ?? undefined) : undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; amountMinor?: number };
      if (!res.ok || !json.ok) {
        /** 회비가 바뀌었으면 새 회비를 다시 불러와 보여 준다(다시 누르면 새 회비·새 키로 신청) — 불러오기가 오류를 지우므로 그 뒤에 표시 */
        if (json.error === "price_changed") {
          applyRequestIdRef.current = null;
          await load(storeId);
        }
        // P7 — 그 사이 상태가 바뀌었으면 화면을 새로 불러온다 (불러오기가 오류를 지우므로 그 뒤에 표시)
        if (json.error === "illegal_transition" || json.error === "not_found") {
          await load(storeId);
        }
        setError(json.error ?? "action_failed");
        return;
      }
      if (op === "apply") applyRequestIdRef.current = null;
      await load(storeId);
      if (op === "withdraw") setDoneNotice(resolvePartnerWithdrawDoneCopy(json.amountMinor));
    } catch {
      setError("network");
    } finally {
      setBusy(false);
    }
  };

  const activePartnerStep = useMemo((): 1 | 2 | 3 | 4 => {
    const st = data?.membership?.status;
    if (st === "ACTIVE" && !data?.membership?.periodExpired) return 4;
    if (st === "PENDING_REVIEW" || st === "CANCEL_PENDING") return 3;
    if (data?.canApply) return 2;
    return 1;
  }, [data]);

  const withdrawConfirmCopy = resolvePartnerWithdrawConfirmCopy({
    fundingSecured: data?.withdrawRefund?.fundingSecured,
    feeMinor: data?.withdrawRefund?.feeMinor,
  });

  const discountPercent =
    data?.membership?.advertisingDiscountPercentSnapshot ??
    data?.config?.advertisingDiscountPercent ??
    0;

  return (
    <div
      className={`${OWNER_STORE_STACK_Y_CLASS} mx-auto w-full max-w-[min(100%,42rem)] md:max-w-[min(100%,52rem)] px-4 pb-8 pt-4`}
      data-owner-ads-partner="design-board"
    >
      <DeliveryAdOwnerPartnerStepProgress activeStep={activePartnerStep} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[18px] font-bold text-sam-fg">{t("owner_ads_partner_title")}</h1>
        </div>
        <Link
          href={DELIVERY_AD_OWNER_ROUTES.hub}
          className="shrink-0 text-[13px] font-medium text-signature"
        >
          {t("owner_ads_partner_back")}
        </Link>
      </div>

      {stores.length > 0 ? (
        <button
          type="button"
          className="mt-3 flex w-full items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-app p-3 text-left"
          onClick={() => stores.length > 1 && setStoreSheetOpen(true)}
          data-owner-ads-store-trigger="1"
          disabled={stores.length <= 1}
        >
          {selectedStore?.profileImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={selectedStore.profileImageUrl}
              alt=""
              className="h-12 w-12 rounded-ui-rect object-cover"
            />
          ) : (
            <div className="h-12 w-12 rounded-ui-rect bg-sam-surface" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-semibold text-sam-fg">
              {selectedStore?.storeName ?? t("owner_ads_select_store_hint")}
            </p>
          </div>
          {stores.length > 1 ? (
            <span className="shrink-0 text-[12px] font-medium text-signature">
              {t("owner_ads_change_store")}
            </span>
          ) : null}
        </button>
      ) : null}

      <section
        className="mt-3 rounded-ui-rect border border-sam-primary/30 bg-sam-primary/5 p-4"
        data-owner-ads-partner-benefits="1"
      >
        <p className="text-[15px] font-bold text-sam-fg">{t("owner_ads_partner_benefits_title")}</p>
        <ul className="mt-2 space-y-1.5 text-[13px] text-sam-fg">
          <li>
            · {t("owner_ads_partner_discount_label")}: {discountPercent}%
          </li>
          {data?.config?.monthlyFeeLabel ? (
            <li>
              · {t("owner_ads_partner_fee_label")}: {data.config.monthlyFeeLabel}
              <span className="mt-0.5 block pl-2.5 text-[12px] text-sam-muted" data-owner-partner-fee-period="1">
                {t("owner_ads_partner_fee_period_note", { days: String(DELIVERY_AD_PARTNER_PERIOD_DAYS_DEFAULT) })}
              </span>
            </li>
          ) : null}
          <li>· {t("owner_ads_partner_desc")}</li>
        </ul>
      </section>

      {error === "ios_digital_purchase_unavailable" ? (
        <OwnerIosCashPurchaseNotice className="mt-3" />
      ) : error === "price_changed" ? (
        <p className="mt-3 text-[13px] text-sam-danger" role="alert" data-owner-partner-price-changed="1">
          {t("owner_ads_partner_price_changed")}
        </p>
      ) : error ? (
        <p className="mt-3 text-[13px] text-sam-danger" role="alert">
          {/* 언어 재감사 2026-11-27: 오류 코드를 괄호로 붙이지 않는다 — 코드별 키 */}
          {t(ownerPartnerErrorKey(error) ?? "owner_ads_error_generic")}
        </p>
      ) : doneNotice ? (
        <p className="mt-3 text-[13px] text-sam-fg" role="status" data-owner-partner-withdraw-done="1">
          {t(doneNotice.key, doneNotice.params)}
        </p>
      ) : null}

      {storesLoaded && stores.length === 0 ? (
        <div className="mt-3 space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-owner-partner-no-store="1">
          <p className="text-[13px] text-sam-muted">
            {storesFailed ? t("owner_ads_error_generic") : t("owner_ads_partner_no_store")}
          </p>
          <Link
            href={DELIVERY_AD_OWNER_ROUTES.hub}
            className="inline-flex min-h-[44px] items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg"
          >
            {t("owner_ads_partner_back")}
          </Link>
        </div>
      ) : !data ? (
        <p className="mt-3 text-[13px] text-sam-muted">{t("owner_ads_loading")}</p>
      ) : (
        <div className="mt-3 space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <div>
            <p className="text-[12px] text-sam-muted">{t("owner_ads_partner_status_label")}</p>
            <p className="mt-0.5 text-[15px] font-semibold text-sam-fg">
              {statusCopy ?? t("owner_ads_partner_status_none")}
            </p>
          </div>

          {data.membership?.periodEnd ? (
            <p className="text-[12px] text-sam-muted">
              {t("owner_ads_partner_period_label")}
              {": "}
              {data.membership.periodStart
                ? formatPhtDisplayDateTime(data.membership.periodStart, language === "en" ? "en" : "ko")
                : "—"}{" "}
              ~ {formatPhtDisplayDateTime(data.membership.periodEnd, language === "en" ? "en" : "ko")}
            </p>
          ) : null}

          <p
            className="rounded-ui-rect bg-sam-app px-3 py-2 text-[12px] text-sam-muted"
            data-partner-payment="BUSINESS_CASH_SECURE_REQUIRED"
          >
            {t("owner_ads_partner_payment_note")}
          </p>

          {data.canApply && iosCashPurchaseBlocked ? (
            <OwnerIosCashPurchaseNotice />
          ) : data.canApply ? (
            <button
              type="button"
              disabled={busy}
              className={`${DELIVERY_AD_OWNER_PRIMARY_BTN_CLASS} min-h-[44px] w-full text-[14px] font-semibold`}
              data-owner-partner-apply="1"
              onClick={() => void run("apply")}
            >
              {t("owner_ads_partner_apply_cta")}
            </button>
          ) : data.applyBlockedReason && PARTNER_APPLY_BLOCKED_KEY[data.applyBlockedReason] ? (
            <p className="text-[13px] text-sam-muted" data-owner-partner-apply-blocked={data.applyBlockedReason}>
              {t(PARTNER_APPLY_BLOCKED_KEY[data.applyBlockedReason]!)}
            </p>
          ) : null}

          {data.canWithdraw ? (
            <button
              type="button"
              disabled={busy}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg"
              data-owner-partner-withdraw="1"
              onClick={() => setConfirm("withdraw")}
            >
              {t("owner_ads_partner_withdraw_cta")}
            </button>
          ) : null}

          {data.canRequestCancel ? (
            <button
              type="button"
              disabled={busy}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg"
              data-owner-partner-cancel="1"
              onClick={() => setConfirm("cancel_request")}
            >
              {t("owner_ads_partner_cancel_cta")}
            </button>
          ) : null}
        </div>
      )}

      {/* P5 — 해지·신청 취소 확인 시트 (해지 = 환불 없음 · 신청 취소 = 이용료 Cash 환불) */}
      <DibayBottomSheet
        open={confirm != null}
        onClose={() => setConfirm(null)}
        title={
          confirm === "withdraw"
            ? t("owner_ads_partner_withdraw_confirm_title")
            : t("owner_ads_partner_cancel_confirm_title")
        }
        ariaLabel={
          confirm === "withdraw"
            ? t("owner_ads_partner_withdraw_confirm_title")
            : t("owner_ads_partner_cancel_confirm_title")
        }
        footer={
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              className={`${DELIVERY_AD_OWNER_PRIMARY_BTN_CLASS} min-h-[44px] w-full text-[14px] font-semibold`}
              data-owner-partner-confirm={confirm ?? ""}
              onClick={() => {
                const op = confirm;
                setConfirm(null);
                if (op) void run(op);
              }}
            >
              {confirm === "withdraw" ? t("owner_ads_partner_withdraw_cta") : t("owner_ads_partner_cancel_cta")}
            </button>
            <button
              type="button"
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg"
              onClick={() => setConfirm(null)}
            >
              {t("owner_ads_partner_keep_btn")}
            </button>
          </div>
        }
      >
        <p className="text-[14px] text-sam-fg" data-owner-partner-confirm-body="1">
          {confirm === "withdraw"
            ? t(withdrawConfirmCopy.key, withdrawConfirmCopy.params)
            : t("owner_ads_partner_cancel_confirm_body", {
                date: formatPhtDisplayDateTime(data?.membership?.periodEnd, language),
              })}
        </p>
      </DibayBottomSheet>

      <DibayBottomSheet
        open={storeSheetOpen}
        onClose={() => setStoreSheetOpen(false)}
        title={t("owner_ads_select_store")}
        ariaLabel={t("owner_ads_select_store")}
        contentPaddingBottomPx={contentPaddingBottomPx}
      >
        <ul className="mt-3 space-y-2">
          {stores.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => {
                  setStoreId(s.id);
                  setDoneNotice(null);
                  setStoreSheetOpen(false);
                }}
                data-selected={storeId === s.id ? "true" : undefined}
                className={OverlayUi.selectCard}
              >
                {s.profileImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={s.profileImageUrl}
                    alt=""
                    className="h-12 w-12 rounded-[length:var(--overlay-radius-sm)] object-cover"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-[length:var(--overlay-radius-sm)] bg-[color:var(--overlay-secondary)]" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-[length:var(--overlay-body-1-size)] font-semibold text-[color:var(--overlay-text-primary)]">{s.storeName}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </DibayBottomSheet>
    </div>
  );
}

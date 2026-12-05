"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { OwnerStoreAdminDashSection } from "@/components/business/owner/OwnerStoreAdminDashSection";
import { OwnerStoreAdminConfirmModal } from "@/components/business/owner/OwnerStoreAdminConfirmModal";
import { OWNER_STORE_STACK_Y_CLASS } from "@/lib/business/owner-store-stack";
import {
  OWNER_STORE_ADMIN_FOOTER_ACTIONS_ROW_CLASS,
  OWNER_STORE_ADMIN_FOOTER_CANCEL_BTN_CLASS,
  OWNER_STORE_ADMIN_FOOTER_INNER_CLASS,
  OWNER_STORE_ADMIN_FOOTER_PRIMARY_BTN_CLASS,
} from "@/lib/business/owner-admin-footer-actions";
import {
  useOwnerAdminFormKeyboard,
  useOwnerFooterAboveNavPresence,
} from "@/lib/business/use-owner-admin-form-keyboard";
import { BodyPortal } from "@/components/layout/BodyPortal";
import { DELIVERY_AD_OWNER_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { deliveryAdPlacementI18nKeys } from "@/lib/stores/advertising/delivery-ad-placement-language";
import {
  getOwnerDeliveryAdRequiredActionPresentation,
  ownerDeliveryAdNextActions,
  type DeliveryAdOwnerProductKind,
  type OwnerNextAction,
} from "@/lib/stores/advertising/delivery-ad-owner-next-action";
import {
  ownerLifecycleStatusI18nKey,
  type OwnerCampaignAction,
} from "@/lib/stores/advertising/owner-store-sponsored-contract";
import type { OwnerSponsoredCampaignRow } from "@/lib/stores/advertising/owner-store-sponsored-writer";
import { DeliveryAdPerformancePanel } from "@/components/stores/advertising/DeliveryAdPerformancePanel";
import type {
  DeliveryAdAnalyticsDateRange,
  DeliveryAdPerformancePayload,
} from "@/lib/stores/advertising/analytics/delivery-ad-analytics-contract";
import type { MessageKey } from "@/lib/i18n/messages";
import { DeliveryAdCampaignPlacementPreviews } from "@/components/stores/advertising/DeliveryAdCampaignPlacementPreviews";
import type { DeliveryAdPlacementPreviewPayload } from "@/lib/stores/advertising/load-delivery-ad-placement-preview-bundle";
import { decodeOwnerAdPackagePricingModel } from "@/lib/stores/advertising/owner-delivery-ad-commercial-bind";
import { formatDeliveryAdPhpMinor } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import {
  OWNER_ADS_R1_OPERATIONS_PANEL_ENABLED,
  ownerAdsDetailPanelsForLifecycle,
  ownerAdsShouldShowFundingPanel,
} from "@/lib/stores/advertising/owner-delivery-ad-r1-presentation";
import {
  OWNER_ADS_R2_OPERATIONS_PANEL_ENABLED,
  ownerAdsShouldMountOperationsPanel,
  ownerAdsShouldShowContactAdminCta,
  type OwnerAdsOpsBackendCapability,
} from "@/lib/stores/advertising/owner-delivery-ad-r2-operations";
import { DeliveryAdOperationsPanel } from "@/components/stores/advertising/DeliveryAdOperationsPanel";
import { DELIVERY_AD_OWNER_PRIMARY_BTN_CLASS } from "@/lib/stores/advertising/delivery-ad-owner-ui-presentation";
import { OwnerIosCashPurchaseNotice } from "@/components/business/owner/OwnerIosCashPurchaseNotice";
import {
  dibayShellRequestHeaders,
  useIosAppDigitalPurchaseBlocked,
} from "@/lib/apple-iap/use-ios-digital-purchase-blocked";
import { ownerAdHistoryActionKey, ownerAdHistoryActorKey } from "@/lib/stores/advertising/owner-ad-history-copy";
import { ownerAdErrorKey } from "@/lib/stores/advertising/owner-ad-error-copy";
import { ownerDetailSubmitRoute } from "@/lib/stores/advertising/owner-detail-submit-route";
import { formatPhtDisplayDateTime } from "@/lib/time/format-pht-display";

const OWNER_DETAIL_SECONDARY_BTN_CLASS =
  "inline-flex min-h-[44px] w-full items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg";

type HistoryItem = {
  action: string;
  reason: string | null;
  createdAt: string;
  actorType?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};

type CommercialSnapshotSoft = {
  packageDisplayName?: string | null;
  durationDays?: number | null;
  basePriceMinor?: number | null;
  partnerDiscountPercent?: number | null;
  finalPayableMinor?: number | null;
  basePriceDisplay?: string | null;
  finalPayableDisplay?: string | null;
};

type DetailCampaign = OwnerSponsoredCampaignRow & {
  productKind?: DeliveryAdOwnerProductKind;
  commercialSnapshot?: CommercialSnapshotSoft | null;
  storeName?: string | null;
};

function requiredActionToneClass(
  tone: ReturnType<typeof getOwnerDeliveryAdRequiredActionPresentation>["tone"]
): string {
  switch (tone) {
    case "urgent":
      return "border-sam-warning/50 bg-sam-warning-soft text-sam-fg";
    case "warning":
      return "border-sam-warning/30 bg-sam-warning-soft text-sam-fg";
    case "info":
      return "border-sam-border bg-sam-app text-sam-fg";
    default:
      return "border-sam-border bg-sam-surface text-sam-fg";
  }
}

function draftEditHref(productKind: DeliveryAdOwnerProductKind, storeId: string, campaignId: string) {
  const base =
    productKind === "banner"
      ? DELIVERY_AD_OWNER_ROUTES.createBanner
      : DELIVERY_AD_OWNER_ROUTES.createStoreSponsored;
  return `${base}?${new URLSearchParams({ storeId, campaignId }).toString()}`;
}

export function OwnerDeliveryAdDetailView({ campaignId }: { campaignId: string }) {
  const { t, safeT, language } = useI18n();
  const iosCashPurchaseBlocked = useIosAppDigitalPurchaseBlocked();
  const router = useRouter();
  const sp = useSearchParams();
  const storeIdQ = sp.get("storeId")?.trim() ?? "";
  const productQ = sp.get("product")?.trim() === "banner" ? "banner" : null;
  const { formPadStyle, footerPadStyle, footerFixedClassName, aboveBottomNav } = useOwnerAdminFormKeyboard({
    aboveBottomNav: true,
    footerAlwaysShown: false,
  });
  const [storeId, setStoreId] = useState(storeIdQ);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [campaign, setCampaign] = useState<DetailCampaign | null>(null);
  const [productKind, setProductKind] = useState<DeliveryAdOwnerProductKind>(
    productQ ?? "store_sponsored"
  );
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<OwnerCampaignAction | "delete" | null>(null);
  const [perfRange, setPerfRange] = useState<DeliveryAdAnalyticsDateRange>("last_30d");
  const [performance, setPerformance] = useState<DeliveryAdPerformancePayload | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);
  const [placementPreview, setPlacementPreview] =
    useState<DeliveryAdPlacementPreviewPayload | null>(null);
  /** SA-11: 환불 금액·시각 (환불 원장 기준) */
  const [refundAmountMinor, setRefundAmountMinor] = useState<number | null>(null);
  const [refundedAt, setRefundedAt] = useState<string | null>(null);
  const [fundingStatus, setFundingStatus] = useState<
    "UNFUNDED" | "FUNDED" | "REFUNDED" | null
  >(null);
  const [cashBalanceMinor, setCashBalanceMinor] = useState<number | null>(null);
  const [fundedAt, setFundedAt] = useState<string | null>(null);
  const [opsCapability, setOpsCapability] =
    useState<OwnerAdsOpsBackendCapability>("unknown");
  const [focusOperations, setFocusOperations] = useState(false);

  useEffect(() => {
    const focus = sp.get("focus")?.trim() ?? "";
    if (focus === "operations" || focus === "ops") {
      setFocusOperations(true);
    }
  }, [sp]);

  const load = useCallback(async () => {
    if (!storeId) {
      const hub = await fetch("/api/me/delivery-ads", { credentials: "include" });
      const hubJson = (await hub.json()) as {
        ok?: boolean;
        campaigns?: DetailCampaign[];
        stores?: Array<{ id: string; storeName: string }>;
      };
      const found = (hubJson.campaigns ?? []).find((c) => c.id === campaignId);
      if (!found) {
        setError("forbidden");
        setLoaded(true);
        return;
      }
      setStoreId(found.storeId);
      const sn = (hubJson.stores ?? []).find((s) => s.id === found.storeId)?.storeName;
      if (sn) setStoreName(sn);
      setCampaign(found);
      if (found.productKind === "banner") setProductKind("banner");
      if (found.lifecycleStatus === "DRAFT") {
        router.replace(draftEditHref(found.productKind === "banner" ? "banner" : "store_sponsored", found.storeId, found.id));
        return;
      }
      setLoaded(true);
      const res = await fetch(
        `/api/me/stores/${encodeURIComponent(found.storeId)}/delivery-ads/${encodeURIComponent(campaignId)}`,
        { credentials: "include" }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        campaign?: DetailCampaign;
        history?: HistoryItem[];
        meta?: { productKind?: DeliveryAdOwnerProductKind };
        placementPreview?: DeliveryAdPlacementPreviewPayload | null;
      };
      if (res.ok && json.ok && json.campaign) {
        if (json.campaign.lifecycleStatus === "DRAFT") {
          router.replace(
            draftEditHref(
              json.meta?.productKind === "banner" ? "banner" : "store_sponsored",
              found.storeId,
              campaignId
            )
          );
          return;
        }
        setCampaign(json.campaign);
        setHistory(json.history ?? []);
        setPlacementPreview(json.placementPreview ?? null);
        if (json.meta?.productKind === "banner") setProductKind("banner");
        else if (json.meta?.productKind === "store_sponsored") setProductKind("store_sponsored");
      }
      return;
    }

    const res = await fetch(
      `/api/me/stores/${encodeURIComponent(storeId)}/delivery-ads/${encodeURIComponent(campaignId)}`,
      { credentials: "include" }
    );
    const json = (await res.json()) as {
      ok?: boolean;
      campaign?: DetailCampaign;
      history?: HistoryItem[];
      meta?: { productKind?: DeliveryAdOwnerProductKind };
      placementPreview?: DeliveryAdPlacementPreviewPayload | null;
      error?: string;
    };
    if (!res.ok || !json.ok || !json.campaign) {
      setError(json.error || "forbidden");
      setLoaded(true);
      return;
    }
    const pk =
      json.meta?.productKind === "banner"
        ? "banner"
        : json.meta?.productKind === "store_sponsored"
          ? "store_sponsored"
          : productKind;
    if (json.campaign.lifecycleStatus === "DRAFT") {
      router.replace(draftEditHref(pk, storeId, campaignId));
      return;
    }
    setCampaign(json.campaign);
    setHistory(json.history ?? []);
    setPlacementPreview(json.placementPreview ?? null);
    setProductKind(pk);
    setLoaded(true);
  }, [campaignId, storeId, productKind, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const panels = useMemo(
    () =>
      campaign
        ? ownerAdsDetailPanelsForLifecycle(campaign.lifecycleStatus)
        : new Set<string>(),
    [campaign]
  );

  const snap = campaign?.commercialSnapshot ?? null;
  const showFunding = Boolean(
    campaign &&
      ownerAdsShouldShowFundingPanel({
        lifecycleStatus: campaign.lifecycleStatus,
        hasPricedSnapshot: Boolean(snap && (snap.finalPayableMinor ?? 0) > 0),
        finalPayableMinor: snap?.finalPayableMinor,
      })
  );

  useEffect(() => {
    if (!showFunding || !loaded) return;
    let cancelled = false;
    const run = async () => {
      try {
        const res = await fetch(
          `/api/me/delivery-ads/${encodeURIComponent(campaignId)}/funding?product=${encodeURIComponent(productKind)}`,
          { credentials: "include" }
        );
        const json = (await res.json()) as {
          ok?: boolean;
          funding?: {
            status?: "UNFUNDED" | "FUNDED" | "REFUNDED";
            fundingStatus?: "UNFUNDED" | "FUNDED" | "REFUNDED";
            fundedAt?: string | null;
            refundAmountMinor?: number | null;
            refundedAt?: string | null;
          };
          businessCash?: { balanceMinor?: number };
        };
        if (cancelled || !res.ok || !json.ok) return;
        setFundingStatus(json.funding?.status ?? json.funding?.fundingStatus ?? "UNFUNDED");
        setFundedAt(json.funding?.fundedAt ?? null);
        setRefundAmountMinor(typeof json.funding?.refundAmountMinor === "number" ? json.funding.refundAmountMinor : null);
        setRefundedAt(json.funding?.refundedAt ?? null);
        setCashBalanceMinor(
          typeof json.businessCash?.balanceMinor === "number"
            ? json.businessCash.balanceMinor
            : 0
        );
      } catch {
        /* optional until ready */
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [campaignId, productKind, loaded, showFunding]);

  useEffect(() => {
    if (!campaign || !panels.has("performance")) return;
    let cancelled = false;
    setPerfLoading(true);
    void fetch(
      `/api/me/delivery-ads/${encodeURIComponent(campaignId)}/performance?range=${encodeURIComponent(perfRange)}`,
      { credentials: "include" }
    )
      .then(async (res) => {
        const json = (await res.json()) as {
          ok?: boolean;
          performance?: DeliveryAdPerformancePayload;
        };
        if (cancelled) return;
        if (res.ok && json.ok && json.performance) setPerformance(json.performance);
        else setPerformance(null);
      })
      .catch(() => {
        if (!cancelled) setPerformance(null);
      })
      .finally(() => {
        if (!cancelled) setPerfLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [campaign, campaignId, perfRange, panels]);

  const nextActions = useMemo((): OwnerNextAction[] => {
    if (!campaign || !storeId) return [];
    return ownerDeliveryAdNextActions({
      lifecycleStatus: campaign.lifecycleStatus,
      productKind,
      storeId,
      campaignId: campaign.id,
    });
  }, [campaign, productKind, storeId]);

  const requiredAction = useMemo(() => {
    if (!campaign || !storeId) return null;
    return getOwnerDeliveryAdRequiredActionPresentation({
      lifecycleStatus: campaign.lifecycleStatus,
      productKind,
      storeId,
      campaignId: campaign.id,
    });
  }, [campaign, productKind, storeId]);

  const isCashSubmitAction = (a: OwnerNextAction) =>
    a.kind === "action" && (a.action === "submit" || a.action === "resubmit");
  const iosCashSubmitHidden = iosCashPurchaseBlocked && nextActions.some(isCashSubmitAction);
  const actionCtas = nextActions.filter(
    (a): a is Extract<OwnerNextAction, { kind: "action" }> =>
      a.kind === "action" && !(iosCashPurchaseBlocked && isCashSubmitAction(a))
  );
  /** 하단 바는 실행할 동작이 있을 때만 — 그때만 사장님 탭 스크롤 숨김 끔 */
  useOwnerFooterAboveNavPresence(aboveBottomNav && actionCtas.length > 0);
  const primaryAction = actionCtas[0] ?? null;
  const secondaryActions = actionCtas.slice(1);

  const runAction = async (action: OwnerCampaignAction | "delete") => {
    if (!campaign || !storeId) return;
    /**
     * R-73: 「신청하기·다시 신청」은 요금·기간을 보여 주고 확인받는 신청 화면에서만 — 상세 화면은 금액·기간 없이 바로 차감하지 않는다.
     * (서버도 캐시 확보 전 제출에 화면 금액·기간이 없으면 거절)
     */
    /**
     * R-75: 단 **이미 결제(FUNDED)한 재신청**은 예전처럼 바로 보낸다 — 서버가 묶인 금액을 그대로 쓰고(새 결제 없음)
     * 신청 화면의 잔액·지금 견적 검사에 걸려 「이미 냈는데 캐시 부족」이 되지 않게.
     */
    let funded = fundingStatus === "FUNDED";
    if (action === "resubmit" && fundingStatus == null) {
      /** 결제 상태를 아직 못 읽었으면(패널 조건 밖) 그 자리에서 한 번 읽는다 — 모르면 신청 화면으로(안전) */
      try {
        const fr = await fetch(
          `/api/me/delivery-ads/${encodeURIComponent(campaign.id)}/funding?product=${encodeURIComponent(productKind)}`,
          { credentials: "include" }
        );
        const fj = (await fr.json().catch(() => ({}))) as {
          ok?: boolean;
          funding?: { status?: string; fundingStatus?: string };
        };
        funded = fr.ok && fj.ok === true && (fj.funding?.status ?? fj.funding?.fundingStatus) === "FUNDED";
      } catch {
        funded = false;
      }
    }
    if ((action === "submit" || action === "resubmit") && ownerDetailSubmitRoute(action, funded) === "create_screen") {
      router.push(draftEditHref(productKind, storeId, campaign.id));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (action === "delete") {
        const res = await fetch(
          `/api/me/stores/${encodeURIComponent(storeId)}/delivery-ads/${encodeURIComponent(campaign.id)}`,
          { method: "DELETE", credentials: "include" }
        );
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) {
          setError("generic");
          return;
        }
        router.push(DELIVERY_AD_OWNER_ROUTES.hub);
        return;
      }
      const res = await fetch(
        `/api/me/stores/${encodeURIComponent(storeId)}/delivery-ads/${encodeURIComponent(campaign.id)}/actions`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...dibayShellRequestHeaders() },
          body: JSON.stringify({ action, productKind }),
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        campaign?: DetailCampaign;
      };
      if (!res.ok || !json.ok || !json.campaign) {
        /** R-66: 거절 이유별 문구(신청 화면과 같은 `ownerAdErrorKey`) — 홈·업종 꺼짐·확인 못 함·캐시 부족 등 */
        setError(json.error || "generic");
        return;
      }
      setCampaign(json.campaign);
      await load();
    } catch {
      setError("generic");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const confirmCopy =
    confirm === "pause"
      ? /** SA-07: 멈춰도 기간은 흐른다(운영 함수: 다시 시작해도 종료일 그대로) — 누르기 전에 알린다 */
        { title: t("popup_q_pause_ad"), body: t("owner_ads_pause_period_runs_note"), confirmLabel: t("popup_btn_pause") }
      : confirm === "resume"
        ? { title: t("popup_q_resume_ad"), body: null, confirmLabel: t("popup_btn_restart") }
        : confirm === "end"
          ? {
              title: t("popup_q_end_ad"),
              /** SA-07: 사장님 종료는 환불 없음(운영 함수) — 종료 안내 + 환불 안내 */
              body: t("owner_ads_end_no_refund_note"),
              confirmLabel: t("popup_cta_end"),
            }
          : confirm === "delete"
            ? {
                title: t("popup_q_delete_ad_draft"),
                body: t("popup_note_cannot_restore"),
                confirmLabel: t("common_delete"),
              }
            : null;

  const productTitle =
    productKind === "banner"
      ? t("owner_ads_product_banner")
      : t("owner_ads_product_store_sponsored");

  const packageId = campaign
    ? decodeOwnerAdPackagePricingModel(campaign.pricingModel)
    : null;

  if (!loaded && !campaign) {
    return (
      <div className={`${OWNER_STORE_STACK_Y_CLASS} px-4 pt-4`} data-owner-ads-detail="r1">
        <p className="text-[13px] text-sam-muted">{t("owner_ads_loading")}</p>
      </div>
    );
  }

  if (!campaign) {
    return (
      <div className={`${OWNER_STORE_STACK_Y_CLASS} px-4 pt-4`} data-owner-ads-detail="r1">
        <p className="text-[13px] text-sam-danger" role="alert">
          {safeT("owner_ads_error_generic")}
        </p>
      </div>
    );
  }

  void OWNER_ADS_R1_OPERATIONS_PANEL_ENABLED;
  void OWNER_ADS_R2_OPERATIONS_PANEL_ENABLED;
  const showOpsPanel = ownerAdsShouldMountOperationsPanel(campaign.lifecycleStatus);
  const showContactAdmin = ownerAdsShouldShowContactAdminCta({
    lifecycleStatus: campaign.lifecycleStatus,
    opsCapability,
  });

  return (
    <div
      className={`${OWNER_STORE_STACK_Y_CLASS} mx-auto w-full max-w-[min(100%,42rem)] md:max-w-[min(100%,52rem)] px-4 pt-4`}
      style={actionCtas.length ? formPadStyle : { paddingBottom: 24 }}
      data-owner-ads-detail="r1"
      data-owner-ads-lifecycle={campaign.lifecycleStatus}
      data-owner-ads-detail-layout="lifecycle-native"
    >
      {panels.has("required_action") && requiredAction ? (
        <section
          className={`rounded-ui-rect border p-4 ${requiredActionToneClass(requiredAction.tone)}`}
          data-owner-ads-detail-section="required-action"
        >
          <p className="text-[16px] font-bold">{t(requiredAction.titleKey)}</p>
          <p className="mt-2 text-[13px] leading-snug">{t(requiredAction.bodyKey)}</p>
          {requiredAction.primaryHref ? (
            <Link
              href={requiredAction.primaryHref.href}
              className={`${DELIVERY_AD_OWNER_PRIMARY_BTN_CLASS} mt-3 flex min-h-[44px] w-full items-center justify-center px-4 text-[14px] font-semibold`}
              data-owner-ads-required-cta="edit"
            >
              {t(requiredAction.primaryHref.labelKey)}
            </Link>
          ) : null}
          {requiredAction.guidanceHref ? (
            <Link
              href={requiredAction.guidanceHref.href}
              className={`${OWNER_DETAIL_SECONDARY_BTN_CLASS} mt-3`}
            >
              {t(requiredAction.guidanceHref.labelKey)}
            </Link>
          ) : null}
          {showContactAdmin && !campaign.reviewNotes ? (
            <button
              type="button"
              className={`${OWNER_DETAIL_SECONDARY_BTN_CLASS} mt-3`}
              data-owner-ads-contact-admin="1"
              onClick={() => {
                setFocusOperations(true);
                const el = document.getElementById("delivery-ad-operations");
                el?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {safeT("owner_ads_contact_admin_cta")}
            </button>
          ) : null}
        </section>
      ) : null}

      <h1 className="text-[18px] font-bold text-sam-fg">
        {t(ownerLifecycleStatusI18nKey(campaign.lifecycleStatus))}
      </h1>

      {iosCashSubmitHidden ? <OwnerIosCashPurchaseNotice className="mt-2" /> : null}

      {error && error !== "ios_digital_purchase_unavailable" ? (
        <p className="mt-2 text-[13px] text-sam-danger" role="alert">
          {t(ownerAdErrorKey(error) ?? "owner_ads_error_generic")}
        </p>
      ) : null}

      {panels.has("identity") ? (
        <section
          className="rounded-ui-rect border border-sam-border bg-sam-surface p-4"
          data-owner-ads-detail-section="identity"
        >
          <p className="text-[12px] font-medium text-sam-muted">{productTitle}</p>
          <p className="mt-1 text-[16px] font-bold text-sam-fg break-words">
            {storeName || campaign.storeName || campaign.title?.trim() || productTitle}
          </p>
          <p className="mt-2 text-[13px] text-sam-muted">
            {deliveryAdPlacementI18nKeys(campaign.inventoryKeys ?? [])
              .map((k) => t(k as MessageKey))
              .join(" · ") || "—"}
          </p>
          <p className="mt-1 text-[12px] text-sam-muted">
            {t("owner_ads_period")}: {formatPhtDisplayDateTime(campaign.startAt, language === "en" ? "en" : "ko")} ~{" "}
            {formatPhtDisplayDateTime(campaign.endAt, language === "en" ? "en" : "ko")}
          </p>
        </section>
      ) : null}

      {panels.has("admin_reason") && campaign.reviewNotes ? (
        <OwnerStoreAdminDashSection title={t("owner_ads_admin_response")}>
          <div data-owner-ads-detail-section="admin-reason">
            <p className="whitespace-pre-wrap break-words text-[13px] text-sam-fg">
              {campaign.reviewNotes}
            </p>
            {showContactAdmin ? (
              <button
                type="button"
                className={`${OWNER_DETAIL_SECONDARY_BTN_CLASS} mt-3`}
                data-owner-ads-contact-admin="1"
                onClick={() => {
                  setFocusOperations(true);
                  const el = document.getElementById("delivery-ad-operations");
                  el?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                {safeT("owner_ads_contact_admin_cta")}
              </button>
            ) : null}
          </div>
        </OwnerStoreAdminDashSection>
      ) : null}

      {panels.has("commercial_summary") ? (
        <div data-owner-ads-detail-section="commercial">
          <OwnerStoreAdminDashSection title={t("owner_ads_commercial_facts_title")}>
            {!packageId && !snap ? (
              <p className="text-[13px] text-sam-muted">{t("owner_ads_price_unset")}</p>
            ) : (
              <>
                {/* SA-05: DB 패키지 이름(영문 「7 days」)은 보이지 않는다 — 아래 기간 줄(키 + 기간)이 같은 뜻 */}
                {snap?.durationDays != null ? (
                  <p className="mt-1 text-[12px] text-sam-muted">
                    {t("owner_ads_period_duration_days", { days: snap.durationDays })}
                  </p>
                ) : null}
                {snap?.finalPayableDisplay || snap?.finalPayableMinor != null ? (
                  <p className="mt-2 text-[15px] font-bold text-sam-fg">
                    {t("owner_ads_price_total")}:{" "}
                    {snap.finalPayableDisplay ??
                      formatDeliveryAdPhpMinor(snap.finalPayableMinor ?? 0)}
                  </p>
                ) : null}
              </>
            )}
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {panels.has("preview") ? (
        <div data-owner-ads-detail-section="preview">
          <OwnerStoreAdminDashSection title={t("owner_ads_section_preview")}>
            <DeliveryAdCampaignPlacementPreviews
              productKind={productKind}
              inventoryKeys={campaign.inventoryKeys ?? []}
              renderContext="owner_preview"
              placementPreview={placementPreview}
              bannerCreative={
                productKind === "banner" && campaign.imageUrl
                  ? {
                      assetUrl: campaign.imageUrl,
                      headline: campaign.headline ?? campaign.title ?? null,
                      subcopy: null,
                      alt: campaign.title || "banner",
                    }
                  : null
              }
              ctaLabel={productKind === "banner" ? t("owner_ads_banner_cta_store") : null}
            />
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {showFunding ? (
        <div data-owner-ads-detail-section="funding">
          <OwnerStoreAdminDashSection title={t("owner_ads_funding_section")}>
            {cashBalanceMinor != null ? (
              <p className="text-[12px] text-sam-muted">
                {t("owner_ads_funding_balance")}: {formatDeliveryAdPhpMinor(cashBalanceMinor)}
              </p>
            ) : null}
            {snap?.finalPayableMinor != null ? (
              <p className="mt-1 text-[13px] text-sam-fg">
                {t("owner_ads_price_total")}:{" "}
                {snap.finalPayableDisplay ?? formatDeliveryAdPhpMinor(snap.finalPayableMinor)}
              </p>
            ) : null}
            {fundingStatus === "FUNDED" ? (
              <p className="mt-2 text-[13px] font-semibold text-sam-fg">
                {t("owner_ads_funding_done")}
                {fundedAt ? ` · ${formatPhtDisplayDateTime(fundedAt, language === "en" ? "en" : "ko")}` : ""}
              </p>
            ) : fundingStatus === "REFUNDED" ? (
              <p className="mt-2 text-[13px] text-sam-muted" data-owner-ads-refunded="1">
                {refundAmountMinor != null && refundedAt
                  ? t("owner_ads_funding_refunded_detail", {
                      amount: formatDeliveryAdPhpMinor(refundAmountMinor),
                      at: formatPhtDisplayDateTime(refundedAt, language === "en" ? "en" : "ko"),
                    })
                  : t("owner_ads_funding_refunded")}
              </p>
            ) : (
              <>
                <p className="mt-2 text-[13px] font-semibold text-sam-fg">
                  {t("owner_ads_funding_needed")}
                </p>
                {(() => {
                  const need = snap?.finalPayableMinor ?? 0;
                  const bal = cashBalanceMinor ?? 0;
                  const shortage = Math.max(0, need - bal);
                  return (
                    <>
                      {shortage > 0 ? (
                        <>
                          <p className="mt-1 text-[12px] font-medium text-sam-danger" data-owner-ads-fund-shortage="1">
                            {t("owner_ads_funding_insufficient")} ·{" "}
                            {safeT("owner_ads_cash_shortage_amount")}{" "}
                            {formatDeliveryAdPhpMinor(shortage)}
                          </p>
                          <p className="mt-1 text-[12px] text-sam-muted">
                            {safeT("owner_ads_cash_grant_ask_admin")}
                          </p>
                          <Link
                            href={`${OwnerRoutes.finance(campaign.storeId || "")}#cash-manage`}
                            className={`${OWNER_DETAIL_SECONDARY_BTN_CLASS} mt-3 inline-flex items-center justify-center`}
                            data-owner-ads-fund-bc-link="1"
                          >
                            {safeT("owner_bc_go_finance")}
                          </Link>
                          {showContactAdmin ? (
                            <button
                              type="button"
                              className={`${OWNER_DETAIL_SECONDARY_BTN_CLASS} mt-3`}
                              data-owner-ads-contact-admin="fund"
                              onClick={() => {
                                setFocusOperations(true);
                                document
                                  .getElementById("delivery-ad-operations")
                                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
                              }}
                            >
                              {safeT("owner_ads_contact_admin_cta")}
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <p className="mt-1 text-[12px] text-sam-muted" data-owner-ads-fund-business-cash="1">
                          {safeT("owner_ads_business_cash_pays_ads")}
                        </p>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {panels.has("performance") ? (
        <div data-owner-ads-detail-section="performance">
          <OwnerStoreAdminDashSection title={t("delivery_ads_perf_section_title")}>
            <DeliveryAdPerformancePanel
              performance={performance}
              loading={perfLoading}
              range={perfRange}
              onRangeChange={setPerfRange}
              compact
            />
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {panels.has("history") && history.length > 0 ? (
        <div data-owner-ads-detail-section="history">
          <OwnerStoreAdminDashSection title={t("owner_ads_history")}>
            <ul className="space-y-2 text-[12px] text-sam-muted">
              {history.map((h, i) => {
                const afterEnd =
                  h.after && typeof h.after.end_at === "string" ? String(h.after.end_at) : null;
                const beforeEnd =
                  h.before && typeof h.before.end_at === "string" ? String(h.before.end_at) : null;
                const amountMinor =
                  h.after && typeof h.after.amount_minor === "number"
                    ? Number(h.after.amount_minor)
                    : null;
                const currency =
                  h.after && typeof h.after.currency === "string"
                    ? String(h.after.currency)
                    : null;
                return (
                  <li key={`${h.createdAt}-${i}`} data-owner-ads-history-action={h.action}>
                    {/* SA-11: 동작·주체 = 키 · 시각 = PHT (코드·UTC 원문 금지) */}
                    <span className="font-medium text-sam-fg">{t(ownerAdHistoryActionKey(h.action))}</span>
                    {ownerAdHistoryActorKey(h.actorType) ? ` · ${t(ownerAdHistoryActorKey(h.actorType)!)}` : ""}
                    {" · "}
                    {formatPhtDisplayDateTime(h.createdAt, language === "en" ? "en" : "ko")}
                    {h.reason ? (
                      <div className="mt-0.5 text-sam-fg">
                        {safeT("owner_ads_history_reason")}
                        : {h.reason}
                      </div>
                    ) : null}
                    {h.action === "extended" && (beforeEnd || afterEnd) ? (
                      <div className="mt-0.5 text-sam-fg">
                        {beforeEnd
                          ? `${formatPhtDisplayDateTime(beforeEnd, language === "en" ? "en" : "ko")} → `
                          : ""}
                        {afterEnd ? formatPhtDisplayDateTime(afterEnd, language === "en" ? "en" : "ko") : "—"}
                        {amountMinor != null && currency
                          ? ` · ${Math.round(amountMinor / 100).toLocaleString("en-PH")} ${currency}`
                          : ""}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {showOpsPanel && storeId ? (
        <div data-owner-ads-detail-section="operations">
          <OwnerStoreAdminDashSection title={t("delivery_ad_ops_ui_section_title")}>
            <DeliveryAdOperationsPanel
              actorRole="owner"
              productKind={productKind}
              campaignId={campaign.id}
              storeId={storeId}
              hideHeading
              focusOperations={focusOperations}
              onCapabilityChange={setOpsCapability}
            />
          </OwnerStoreAdminDashSection>
        </div>
      ) : null}

      {actionCtas.length > 0 ? (
        <BodyPortal>
          <footer
            className={footerFixedClassName}
            style={footerPadStyle}
            data-owner-ads-footer="owner-admin-ssot"
          >
            <div className={OWNER_STORE_ADMIN_FOOTER_INNER_CLASS}>
              <div className={OWNER_STORE_ADMIN_FOOTER_ACTIONS_ROW_CLASS}>
                <button
                  type="button"
                  className={OWNER_STORE_ADMIN_FOOTER_CANCEL_BTN_CLASS}
                  disabled={busy}
                  onClick={() => router.push(DELIVERY_AD_OWNER_ROUTES.hub)}
                >
                  {t("owner_ads_back_hub")}
                </button>
                {primaryAction ? (
                  <button
                    type="button"
                    className={OWNER_STORE_ADMIN_FOOTER_PRIMARY_BTN_CLASS}
                    disabled={busy}
                    onClick={() => {
                      if (
                        primaryAction.action === "pause" ||
                        primaryAction.action === "end" ||
                        primaryAction.action === "resume"
                      ) {
                        setConfirm(primaryAction.action);
                      } else {
                        void runAction(primaryAction.action);
                      }
                    }}
                  >
                    {t(primaryAction.labelKey)}
                  </button>
                ) : null}
              </div>
              {secondaryActions.length > 0 ? (
                <div className="mt-2 flex flex-wrap justify-center gap-3">
                  {secondaryActions.map((a) => (
                    <button
                      key={a.action}
                      type="button"
                      className="text-[12px] font-medium text-sam-muted underline"
                      disabled={busy}
                      onClick={() => {
                        if (a.action === "pause" || a.action === "end" || a.action === "resume") {
                          setConfirm(a.action);
                        } else {
                          void runAction(a.action);
                        }
                      }}
                    >
                      {t(a.labelKey)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </footer>
        </BodyPortal>
      ) : null}

      {confirm && confirmCopy ? (
        <OwnerStoreAdminConfirmModal
          open
          titleId="owner-ads-confirm"
          title={confirmCopy.title}
          description={confirmCopy.body}
          confirmLabel={confirmCopy.confirmLabel}
          cancelLabel={t("common_cancel")}
          busy={busy}
          confirmTone={confirm === "delete" ? "danger" : "primary"}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void runAction(confirm)}
        />
      ) : null}
    </div>
  );
}

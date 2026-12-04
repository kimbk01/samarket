"use client";

import Link from "next/link";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { deliveryAdsAdminHubHref } from "@/lib/stores/advertising/delivery-ad-placement-language";
import type { PolicyCampaignCounts } from "@/lib/stores/advertising/delivery-ad-policy-campaign-counts";
import type { HomePaidPlacementPolicySummary } from "@/lib/stores/advertising/delivery-ad-home-placement-policy";
import { resolveHomePaidPlacementPolicySummary } from "@/lib/stores/advertising/delivery-ad-home-placement-policy";
import type { StoresCompositionSectionContract } from "@/lib/stores/composition/stores-composition-contract";
import { DeliveryAdPolicySlotPreview } from "@/components/stores/advertising/DeliveryAdPolicySlotPreview";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

/** DS-01 — `{n}` 자리표시 문구는 번역 함수에 값을 넘겨야 한다(값 없이 부르면 안전 대체 문구 「내용을 불러올 수 없습니다」). */
function policyNumberVar(n: number | null | undefined): { n: string | number } {
  return { n: n == null || !Number.isFinite(n) ? "—" : n };
}

export function AdminDeliveryAdHomePolicyPanel({
  restShelfAdIntegration,
  feedCounts,
}: {
  restShelfAdIntegration: string | null | undefined;
  /**
   * v4 PERF-18 — 허브가 이미 받은 STORES_HOME_FEED 집행 수 (같은 GET 공유).
   * `undefined` 면 이 패널이 직접 조회한다 (단독 화면 호환).
   */
  feedCounts?: PolicyCampaignCounts | null;
}) {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const [summary, setSummary] = useState<HomePaidPlacementPolicySummary | null>(null);
  const [ownCounts, setOwnCounts] = useState<PolicyCampaignCounts | null>(null);
  const [bannerEnabled, setBannerEnabled] = useState<boolean | null>(null);
  const [bannerRevision, setBannerRevision] = useState<number | null>(null);
  const [bannerSaving, setBannerSaving] = useState(false);
  /** v4 UI-07 — 조회·저장 실패를 화면에 표시 (예전: 실패해도 조용히 「불러오는 중」·체크 원복) */
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  const toast = useAdminToast();
  /**
   * 재감사 v2 §4-5 — 배달 화면 구성(관리자 전원 화면) 안의 쓰기 스위치. 저장 API(`stores-home-before-rest-banner` PUT)는
   * business 키 — 접근표 `/admin/delivery-ads` action(business)으로 끄고 이유를 보인다.
   */
  const bannerWriteGuard = useAdminWriteGuard("/admin/delivery-ads");
  const [reloadKey, setReloadKey] = useState(0);
  const shareFeedCounts = feedCounts !== undefined;
  const counts = shareFeedCounts ? feedCounts : ownCounts;

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    (async () => {
      try {
        const [compRes, adsRes, bannerRes] = await Promise.all([
          fetch("/api/admin/stores-composition-policy?surface=home", {
            credentials: "include",
            cache: "no-store",
          }),
          shareFeedCounts
            ? Promise.resolve(null)
            : fetch(
                `/api/admin/delivery-ads?${new URLSearchParams({
                  inventory: "STORES_HOME_FEED",
                  view: "all",
                  offset: "0",
                  limit: "1",
                  product: "store_sponsored",
                }).toString()}`,
                { credentials: "include", cache: "no-store" }
              ),
          fetch("/api/admin/stores-home-before-rest-banner", {
            credentials: "include",
            cache: "no-store",
          }),
        ]);
        const compJson = (await compRes.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          rows?: StoresCompositionSectionContract[];
        };
        const adsJson = adsRes
          ? ((await adsRes.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
              policyCounts?: PolicyCampaignCounts | null;
            })
          : null;
        const bannerJson = (await bannerRes.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          enabled?: boolean;
          revision?: number;
        };
        if (cancelled) return;
        let firstError: { code: string; status?: number } | null = null;
        if (compRes.ok && compJson.ok && compJson.rows) {
          setSummary(
            resolveHomePaidPlacementPolicySummary({
              compositionRows: compJson.rows,
              restShelfAdIntegration,
            })
          );
        } else {
          setSummary(null);
          firstError ??= { code: compJson.error || "load_failed", status: compRes.status };
        }
        if (adsRes && adsJson) {
          if (adsRes.ok && adsJson.ok && adsJson.policyCounts) {
            setOwnCounts(adsJson.policyCounts);
          } else {
            setOwnCounts(null);
            firstError ??= { code: adsJson.error || "load_failed", status: adsRes.status };
          }
        }
        if (bannerRes.ok && bannerJson.ok) {
          setBannerEnabled(bannerJson.enabled === true);
          setBannerRevision(typeof bannerJson.revision === "number" ? bannerJson.revision : null);
        } else {
          setBannerEnabled(null);
          setBannerRevision(null);
          firstError ??= { code: bannerJson.error || "load_failed", status: bannerRes.status };
        }
        setLoadError(firstError);
      } catch {
        if (!cancelled) {
          setSummary(null);
          setOwnCounts(null);
          setBannerEnabled(null);
          setLoadError({ code: "network_error" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restShelfAdIntegration, shareFeedCounts, reloadKey]);

  const hubHref = deliveryAdsAdminHubHref({ inventory: "STORES_HOME_FEED" });
  const bannerHubHref = deliveryAdsAdminHubHref({ inventory: "STORES_HOME_INLINE_1" });

  const onToggleBanner = async (next: boolean) => {
    if (bannerRevision == null || bannerSaving || !bannerWriteGuard.allowed) return;
    setBannerSaving(true);
    try {
      const res = await fetch("/api/admin/stores-home-before-rest-banner", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next, expectedRevision: bannerRevision }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        enabled?: boolean;
        revision?: number;
      };
      if (res.ok && json.ok) {
        setBannerEnabled(json.enabled === true);
        if (typeof json.revision === "number") setBannerRevision(json.revision);
      } else {
        toast.error(adminOperatorErrorMessage(json.error || "update_failed", ko));
      }
    } catch {
      toast.error(adminOperatorErrorMessage("network_error", ko));
    } finally {
      setBannerSaving(false);
    }
  };

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-app p-3">
      <p className="text-[13px] font-bold text-sam-fg">{t("admin_delivery_ads_home_policy_title")}</p>
      <p className="mt-1 text-[12px] text-sam-muted">{t("admin_delivery_ads_browse_policy_authority")}</p>
      {loadError ? (
        <div className="mt-2" data-admin-home-policy-load-error="1">
          <AdminErrorState
            ko={ko}
            code={loadError.code}
            httpStatus={loadError.status}
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        </div>
      ) : null}
      {summary ? (
        <dl className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3">
          <div>
            <dt className="text-sam-muted">{t("admin_delivery_ads_home_policy_enabled")}</dt>
            <dd className="font-semibold text-sam-fg">
              {summary.enabled
                ? t("admin_delivery_ads_home_policy_enabled_on")
                : t("admin_delivery_ads_home_policy_enabled_off")}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_delivery_ads_browse_policy_interval", { n: "" }).split(":")[0]}</dt>
            <dd className="font-semibold text-sam-fg">
              {t("admin_delivery_ads_home_policy_interval", policyNumberVar(summary.intervalEveryN))}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_delivery_ads_browse_policy_max")}</dt>
            <dd className="font-semibold text-sam-fg">
              {t("admin_delivery_ads_home_policy_max", policyNumberVar(summary.max))}
            </dd>
          </div>
        </dl>
      ) : loadError ? null : (
        <p className="mt-2 text-[12px] text-sam-muted">{t("admin_delivery_ads_loading")}</p>
      )}
      {summary ? (
        <div className="mt-3">
          <DeliveryAdPolicySlotPreview
            intervalEveryN={summary.intervalEveryN}
            maxInsertion={summary.max}
            surfaceEnabled={summary.enabled}
          />
        </div>
      ) : null}
      {counts ? (
        <ul className="mt-3 flex flex-wrap gap-3 text-[12px] text-sam-fg">
          <li>
            {t("admin_delivery_ads_count_linked")}:{" "}
            <span className="font-semibold">{counts.linked}</span>
          </li>
          <li>
            {t("admin_delivery_ads_count_exposable")}:{" "}
            <span className="font-semibold">{counts.exposable_now}</span>
          </li>
          <li>
            {t("admin_delivery_ads_count_under_review")}:{" "}
            <span className="font-semibold">{counts.under_review}</span>
          </li>
        </ul>
      ) : null}
      <div className="mt-4 rounded-ui-rect border border-dashed border-sam-border p-3">
        <p className="text-[13px] font-bold text-sam-fg">
          {safeT("admin_delivery_ads_home_banner_slot_title")}
        </p>
        <p className="mt-1 text-[12px] text-sam-muted">
          {safeT("admin_delivery_ads_home_banner_slot_hint")}
        </p>
        <label className="mt-3 flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium text-sam-fg">
            {safeT("admin_delivery_ads_home_banner_slot_enable")}
          </span>
          <input
            type="checkbox"
            className="h-4 w-4"
            disabled={bannerEnabled == null || bannerSaving || bannerRevision == null || bannerWriteGuard.buttonProps.disabled}
            title={bannerWriteGuard.buttonProps.title}
            data-admin-permission-denied={bannerWriteGuard.buttonProps["data-admin-permission-denied"]}
            checked={bannerEnabled === true}
            onChange={(e) => void onToggleBanner(e.target.checked)}
            data-admin-home-before-rest-banner-toggle="1"
          />
        </label>
        {bannerWriteGuard.buttonProps.title ? (
          <p className="mt-1 text-[12px] text-sam-muted" data-admin-permission-reason="1">
            {bannerWriteGuard.buttonProps.title}
          </p>
        ) : null}
        <Link href={bannerHubHref} className="mt-2 inline-block text-[12px] font-semibold text-signature underline">
          {safeT("admin_delivery_ads_open_banner_campaigns")}
        </Link>
      </div>
      <Link href={hubHref} className="mt-3 inline-block text-[13px] font-semibold text-signature underline">
        {t("admin_delivery_ads_open_campaigns")}
      </Link>
      <p className="mt-2 text-[12px] text-sam-muted">
        {safeT("admin_delivery_ads_home_policy_switch_hint")}
      </p>
      <Link
        href="/admin/stores-home-shelves"
        className="mt-1 inline-block text-[12px] font-medium text-signature underline"
        data-admin-home-paid-insertion-switch-link="1"
      >
        {safeT("admin_delivery_ads_home_policy_open_shelves")}
      </Link>
      <Link
        href="/admin/stores-category-policy"
        className="mt-1 block text-[12px] font-medium text-signature underline"
        data-admin-ads-crossnav-category-policy="1"
      >
        {safeT("admin_delivery_ads_open_category_policy")}
      </Link>
    </div>
  );
}

export function AdminDeliveryAdBrowsePolicyPanel({
  primarySlug,
  subSlug,
  adEnabled,
  maxInsertion,
  intervalEveryN,
}: {
  primarySlug: string;
  subSlug: string | null;
  adEnabled: boolean;
  maxInsertion: number | null;
  intervalEveryN: number;
}) {
  const { t } = useI18n();
  const [counts, setCounts] = useState<PolicyCampaignCounts | null>(null);

  useEffect(() => {
    if (!primarySlug.trim()) {
      setCounts(null);
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({
      inventory: "STORES_CATEGORY_FEED",
      bucket: "all",
      product: "store_sponsored",
      primarySlug: primarySlug.trim(),
      limit: "500",
    });
    if (subSlug?.trim()) qs.set("subSlug", subSlug.trim());
    (async () => {
      try {
        const res = await fetch(`/api/admin/delivery-ads?${qs.toString()}`, {
          credentials: "include",
          cache: "no-store",
        });
        const json = (await res.json()) as {
          ok?: boolean;
          policyCounts?: PolicyCampaignCounts | null;
        };
        if (cancelled) return;
        if (res.ok && json.ok && json.policyCounts) setCounts(json.policyCounts);
        else setCounts(null);
      } catch {
        if (!cancelled) setCounts(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [primarySlug, subSlug]);

  const hubHref = deliveryAdsAdminHubHref({
    inventory: "STORES_CATEGORY_FEED",
    primarySlug,
    subSlug,
  });

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-app p-3">
      <p className="text-[13px] font-bold text-sam-fg">{t("admin_delivery_ads_browse_policy_title")}</p>
      <p className="mt-1 text-[12px] text-sam-muted">{t("admin_delivery_ads_browse_policy_authority")}</p>
      <dl className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3">
        <div>
          <dt className="text-sam-muted">{t("admin_delivery_ads_browse_policy_enabled")}</dt>
          <dd className="font-semibold text-sam-fg">
            {adEnabled
              ? t("admin_delivery_ads_home_policy_enabled_on")
              : t("admin_delivery_ads_home_policy_enabled_off")}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_delivery_ads_browse_policy_max")}</dt>
          <dd className="font-semibold text-sam-fg">
            {maxInsertion == null ? "—" : `${maxInsertion}`}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">
            {t("admin_delivery_ads_browse_policy_interval", { n: "" }).split(":")[0]}
          </dt>
          <dd className="font-semibold text-sam-fg">
            {intervalEveryN > 0
              ? t("admin_delivery_ads_browse_policy_interval", policyNumberVar(intervalEveryN))
              : "—"}
          </dd>
        </div>
      </dl>
      <div className="mt-3">
        <DeliveryAdPolicySlotPreview
          intervalEveryN={intervalEveryN > 0 ? intervalEveryN : 1}
          maxInsertion={maxInsertion}
          surfaceEnabled={adEnabled}
        />
      </div>
      {counts ? (
        <ul className="mt-3 flex flex-wrap gap-3 text-[12px] text-sam-fg">
          <li>
            {t("admin_delivery_ads_count_linked")}:{" "}
            <span className="font-semibold">{counts.linked}</span>
          </li>
          <li>
            {t("admin_delivery_ads_count_exposable")}:{" "}
            <span className="font-semibold">{counts.exposable_now}</span>
          </li>
          <li>
            {t("admin_delivery_ads_count_under_review")}:{" "}
            <span className="font-semibold">{counts.under_review}</span>
          </li>
        </ul>
      ) : null}
      <Link href={hubHref} className="mt-3 inline-block text-[13px] font-semibold text-signature underline">
        {t("admin_delivery_ads_open_campaigns")}
      </Link>
    </div>
  );
}

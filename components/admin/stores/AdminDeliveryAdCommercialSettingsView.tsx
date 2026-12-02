"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminDeliveryCmsChrome } from "@/components/admin/shell/AdminDeliveryCmsChrome";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminDeliveryAdsSectionNav } from "@/components/admin/stores/AdminDeliveryAdsSectionNav";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { adminFetch } from "@/lib/admin/admin-fetch-client";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import {
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { confirmBigAdPriceChange } from "@/lib/admin/ads-commercial/confirm-big-ad-price-change";
import { formatAdPriceRatio, isBigAdPriceChange } from "@/lib/admin/ads-commercial/ad-price-change-guard";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import type { DeliveryAdCommercialCatalogReadModel } from "@/lib/stores/advertising/delivery-ad-commercial-catalog";
import type { DeliveryAdPackageRow } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import {
  DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT,
} from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import {
  deliveryAdCommercialPlacementLabel,
  deliveryAdMinorToWholePhpInput,
  formatDeliveryAdPhpMinor,
  parseDeliveryAdPhpMajorToMinor,
} from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import type { DeliveryAdProductKey } from "@/lib/stores/advertising/delivery-ad-product-registry";
import {
  R3_COMMERCIAL_MATRIX_DURATIONS,
  R3_COMMERCIAL_MATRIX_PRODUCTS,
  R3_COMMERCIAL_MATRIX_SEED_CODES,
  adminDeliveryAdProductHumanLabel,
  formatAdminDeliveryAdPriceOrUnset,
  isAdminDeliveryAdPriceUnset,
} from "@/lib/stores/advertising/delivery-ad-admin-r3-presentation";
import {
  DELIVERY_AD_OPEN_EVENT_COMMERCIAL,
  countUnsetSellablePackageSlots,
} from "@/lib/stores/advertising/delivery-ad-open-event-commercial";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { translateBy } from "@/lib/i18n/translate-by";
import { adminConflictReloadedCode } from "@/lib/admin/operator-ux/operator-labels";

type Catalog = DeliveryAdCommercialCatalogReadModel;

export function AdminDeliveryAdCommercialSettingsView() {
  const { t, language, safeT } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  /** SA-01④: 배달 홈 홍보 노출 자리 켜짐 여부 (null = 확인 못 함) */
  const [homeFeedSellable, setHomeFeedSellable] = useState<boolean | null>(null);
  /** D8 (2026-11-30): 매장 모집 모드 — 홈 상단 배너·홈 매장 홍보는 팔리지 않음 */
  const [deliveryRecruiting, setDeliveryRecruiting] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customProduct, setCustomProduct] = useState<DeliveryAdProductKey>("store_sponsored");
  const [customInventory, setCustomInventory] = useState("STORES_HOME_FEED");

  const load = useCallback(async () => {
    setError(null);
    const res = await adminFetch("/api/admin/delivery-ads/commercial", {
      credentials: "include",
      cache: "no-store",
    });
    const j = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      catalog?: Catalog;
      homeFeedSellable?: boolean | null;
      deliveryRecruiting?: boolean | null;
      error?: string;
    };
    if (!res.ok || !j.ok || !j.catalog) {
      setError(j.error ?? "load_failed");
      setCatalog(null);
      return;
    }
    setCatalog(j.catalog);
    setHomeFeedSellable(typeof j.homeFeedSellable === "boolean" ? j.homeFeedSellable : null);
    setDeliveryRecruiting(typeof j.deliveryRecruiting === "boolean" ? j.deliveryRecruiting : null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * D-13: 가격 저장 확인에 「이전 → 새 금액 (×배수)」 줄 · 3배 이상 바뀐 줄은 한 번 더 확인.
   * 이전 금액 = 화면이 읽은 카탈로그의 그 기간 상품 금액.
   */
  const priceChangeLines = (bodies: Array<Record<string, unknown>>) => {
    const lines: string[] = [];
    const bigLines: string[] = [];
    for (const b of bodies) {
      if (b.op !== "update_package" || typeof b.priceAmountMinor !== "number") continue;
      const pkg = catalog?.packages.find((x) => x.id === b.packageId);
      const before = pkg?.priceAmountMinor ?? null;
      const after = b.priceAmountMinor;
      if (before === after) continue;
      const line = t("admin_ads_price_change_line", {
        label: pkg ? `${deliveryAdCommercialPlacementLabel(pkg.inventoryKey, lang)} ${pkg.durationDays}${translateBy(lang, "admin_d")}` : "",
        before: isAdminDeliveryAdPriceUnset(before) ? "—" : formatDeliveryAdPhpMinor(before as number),
        after: formatDeliveryAdPhpMinor(after),
        ratio: formatAdPriceRatio(before, after) ?? "",
      });
      lines.push(line);
      if (isBigAdPriceChange(before, after)) bigLines.push(line);
    }
    return { lines, bigLines };
  };

  /** 재감사 S-2 (H-4): 배달 광고 상업 설정 저장 = business 키 */
  const writeGuard = useAdminWriteGuard("/admin/delivery-ads");
  const patch = async (body: Record<string, unknown>) => {
    if (!writeGuard.guard()) return;
    const ko = lang !== "en";
    const op = String(body.op ?? "");
    const title =
      op === "create_package"
        ? t("admin_stores_create_this_custom_package")
        : op === "update_extension"
          ? t("admin_stores_save_extension_policy")
          : op === "update_product" || op === "update_placement"
            ? t("admin_stores_save_sales_setting")
            : t("admin_stores_save_ad_price");
    const priceLines = priceChangeLines([body]);
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title,
      description: [...priceLines.lines, t("admin_stores_applies_to_new_applications_only_approved")].join(" — "),
      confirmLabel: adminCta(op === "create_package" ? "create" : "save", ko),
    });
    if (!confirmed.ok) return;
    if (!(await confirmBigAdPriceChange({ ko, t, bigLines: priceLines.bigLines }))) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await adminFetch("/api/admin/delivery-ads/commercial", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        catalog?: Catalog;
        error?: string;
      };
      if (!res.ok || !j.ok || !j.catalog) {
        /** R-10: 충돌이면 새 값을 다시 읽은 **뒤** 「저장 안 됨 · 다른 관리자가 먼저 수정」 안내 (load 가 오류를 지우므로 순서 고정) */
        if (j.error === "stale_updated_at") {
          await load();
          setError(adminConflictReloadedCode(j.error));
          return;
        }
        setError(j.error ?? "save_failed");
        return;
      }
      setCatalog(j.catalog);
      setMsg(translateBy(lang, "admin_saved"));
    } finally {
      setBusy(false);
    }
  };

  /**
   * 가격표 한 행(지면)의 바뀐 기간 칸들을 한 번에 저장 — R7 버튼 배치(행당 버튼 1개).
   * 확인 단계는 칸별 저장과 같은 `save` 1회(대상·변경 내용 표시), 요청은 패키지마다 기존 `update_package` 그대로.
   * 하나라도 실패하면 거기서 멈추고 오류를 보인다 (앞서 저장된 칸은 서버 카탈로그로 반영).
   */
  const patchPackages = async (targetLabel: string, bodies: Array<{ label: string; body: Record<string, unknown> }>) => {
    if (!writeGuard.guard()) return;
    if (bodies.length === 0) return;
    const ko = lang !== "en";
    const priceLines = priceChangeLines(bodies.map((b) => b.body));
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_stores_save_ad_price"),
      description: `${targetLabel} · ${bodies.map((b) => b.label).join(", ")} — ${[
        ...priceLines.lines,
        t("admin_stores_applies_to_new_applications_only_approved"),
      ].join(" — ")}`,
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    if (!(await confirmBigAdPriceChange({ ko, t, bigLines: priceLines.bigLines }))) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      for (const { body } of bodies) {
        const res = await adminFetch("/api/admin/delivery-ads/commercial", {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          catalog?: Catalog;
          error?: string;
        };
        if (!res.ok || !j.ok || !j.catalog) {
          /** SA-12·R-10: 다른 관리자가 먼저 저장 → 새 값을 다시 읽은 **뒤** 충돌 안내(덮어쓰지 않음) */
          if (j.error === "stale_updated_at") {
            await load();
            setError(adminConflictReloadedCode(j.error));
            return;
          }
          setError(j.error ?? "save_failed");
          return;
        }
        setCatalog(j.catalog);
      }
      setMsg(translateBy(lang, "admin_saved"));
    } finally {
      setBusy(false);
    }
  };

  const packageIndex = useMemo(() => {
    const map = new Map<string, DeliveryAdPackageRow>();
    if (!catalog) return map;
    for (const pkg of catalog.packages) {
      map.set(`${pkg.productKind}:${pkg.inventoryKey}:${pkg.durationDays}`, pkg);
      map.set(`${pkg.productKind}:${pkg.inventoryKey}:${pkg.code}`, pkg);
    }
    return map;
  }, [catalog]);

  const unsetMatrixSlotCount = useMemo(() => {
    if (!catalog) return 0;
    const packages: Array<{ priceAmountMinor: number | null; enabled: boolean }> = [];
    for (const product of R3_COMMERCIAL_MATRIX_PRODUCTS) {
      const placements = DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT[product];
      for (const inv of placements) {
        for (let i = 0; i < R3_COMMERCIAL_MATRIX_DURATIONS.length; i++) {
          const days = R3_COMMERCIAL_MATRIX_DURATIONS[i]!;
          const code = R3_COMMERCIAL_MATRIX_SEED_CODES[i]!;
          const pkg =
            packageIndex.get(`${product}:${inv}:${days}`) ??
            packageIndex.get(`${product}:${inv}:${code}`) ??
            null;
          packages.push(
            pkg
              ? { priceAmountMinor: pkg.priceAmountMinor, enabled: pkg.enabled }
              : { priceAmountMinor: null, enabled: false }
          );
        }
      }
    }
    return countUnsetSellablePackageSlots({ packages });
  }, [catalog, packageIndex]);

  return (
    <AdminDeliveryCmsChrome>
      <div
        className="space-y-4 pb-10"
        data-admin-delivery-ads-commercial="design-board"
      >
        <div>
          <p className="text-[12px] text-sam-muted">Delivery › Ads › Settings</p>
          <AdminPageHeader
            titleKey="admin_menu_delivery_ads_commercial"
            description={safeT("admin_delivery_ads_commercial_subtitle")}
          />
        </div>

        <AdminDeliveryAdsSectionNav />
        <p className="mb-1 text-[12px]">
          <Link
            href="/admin/stores-home-shelves"
            className="font-medium text-sam-muted hover:text-sam-primary"
          >
            {safeT("admin_delivery_ads_exposure_policy_link")}
          </Link>
        </p>

        {error && catalog ? (
          <div className="mb-3">
            <AdminResultBanner
              ko={lang !== "en"}
              result={{ ok: false, code: error }}
              onClose={() => setError(null)}
            />
          </div>
        ) : null}
        {msg ? (
          <div className="mb-3">
            <AdminResultBanner
              ko={lang !== "en"}
              result={{ ok: true, message: msg }}
              onClose={() => setMsg(null)}
            />
          </div>
        ) : null}

        {!catalog ? (
          error ? (
            <AdminErrorState ko={lang !== "en"} code={error} onRetry={() => void load()} />
          ) : (
            <AdminLoadingState
              ko={lang !== "en"}
              label={safeT("admin_delivery_ads_loading")}
            />
          )
        ) : (
          <div className="space-y-4">
            <div
              className="rounded-ui-rect border border-sam-primary/35 bg-sam-primary/5 px-3 py-3"
              data-commercial-open-event-notice="1"
            >
              <p className="text-[14px] font-bold text-sam-fg">
                {lang === "en"
                  ? DELIVERY_AD_OPEN_EVENT_COMMERCIAL.labelEn
                  : DELIVERY_AD_OPEN_EVENT_COMMERCIAL.labelKo}
              </p>
              <p className="mt-1 text-[12px] text-sam-muted">
                {lang === "en"
                  ? DELIVERY_AD_OPEN_EVENT_COMMERCIAL.changeableEn
                  : DELIVERY_AD_OPEN_EVENT_COMMERCIAL.changeableKo}
              </p>
              <p className="mt-1 text-[12px] font-medium text-sam-fg">
                {lang === "en"
                  ? DELIVERY_AD_OPEN_EVENT_COMMERCIAL.grandfatherEn
                  : DELIVERY_AD_OPEN_EVENT_COMMERCIAL.grandfatherKo}
              </p>
            </div>

            {unsetMatrixSlotCount > 0 ? (
              <p
                className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] font-semibold text-sam-fg"
                role="status"
                data-commercial-unset-warning-count={unsetMatrixSlotCount}
              >
                {safeT("admin_delivery_ads_unset_price_summary", { vars: { count: unsetMatrixSlotCount } })}
              </p>
            ) : null}

            {/* UI-2 — price matrix primary */}
            <AdminCard titleKey="admin_delivery_ads_commercial_matrix_title">
              <div data-commercial-matrix="1">
              <p className="mb-3 text-[12px] text-sam-warning">
                {safeT("admin_delivery_ads_commercial_price_warn")}
              </p>
              {R3_COMMERCIAL_MATRIX_PRODUCTS.map((product) => {
                const placements = DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT[product];
                return (
                  <div
                    key={product}
                    className="mb-5 last:mb-0"
                    data-commercial-matrix-product={product}
                  >
                    <h3 className="mb-2 text-[14px] font-semibold text-sam-fg">
                      {adminDeliveryAdProductHumanLabel(product, lang)}
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[480px] border-collapse text-[12px]" data-commercial-matrix-table="design-board" data-admin-table="grid">
                        <thead>
                          <tr className="bg-sam-surface-muted text-left text-sam-muted">
                            <th className="border border-sam-border p-2 font-semibold">
                              {translateBy(lang, "admin_delivery_ads_queue_col_placement")}
                            </th>
                            {R3_COMMERCIAL_MATRIX_DURATIONS.map((d) => (
                              <th
                                key={d}
                                className="border border-sam-border p-2 font-semibold tabular-nums"
                              >
                                {d}
                                {translateBy(lang, "admin_d")}
                              </th>
                            ))}
                            <th className="border border-sam-border p-2 font-semibold">
                              <span className="sr-only">{adminCta("save", lang !== "en")}</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {placements.map((inv) => (
                            <MatrixRow
                              key={inv}
                              label={deliveryAdCommercialPlacementLabel(inv, lang)}
                              pkgs={R3_COMMERCIAL_MATRIX_DURATIONS.map((days, i) => {
                                const code = R3_COMMERCIAL_MATRIX_SEED_CODES[i];
                                return (
                                  packageIndex.get(`${product}:${inv}:${days}`) ??
                                  packageIndex.get(`${product}:${inv}:${code}`) ??
                                  null
                                );
                              })}
                              busy={busy}
                              lang={lang}
                              onSave={(changes) =>
                                void patchPackages(
                                  `${adminDeliveryAdProductHumanLabel(product, lang)} · ${deliveryAdCommercialPlacementLabel(inv, lang)}`,
                                  changes.map(({ pkg, body }) => ({
                                    label: `${pkg.durationDays}${translateBy(lang, "admin_d")}`,
                                    body: {
                                      op: "update_package",
                                      packageId: pkg.id,
                                      reason: "admin_package_settings",
                                      /** SA-12: 화면이 읽은 수정 시각 — 그 사이 다른 관리자가 저장했으면 409(덮어쓰기 없음) */
                                      expectedUpdatedAt: pkg.updatedAt,
                                      ...body,
                                    },
                                  }))
                                )
                              }
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
              </div>
            </AdminCard>

            <AdminActionButton
              variant="secondary"
              className="!h-auto min-h-10 w-full !justify-between !whitespace-normal py-2 text-left"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              data-commercial-advanced-toggle="1"
            >
              {safeT("admin_delivery_ads_commercial_advanced")}
              <span aria-hidden>{advancedOpen ? "−" : "+"}</span>
            </AdminActionButton>

            {advancedOpen ? (
            <>
            {/* Product acceptingApplications ON/OFF */}
            <AdminCard titleKey="admin_delivery_ads_commercial_products">
              <div className="space-y-3" data-commercial-product-accepting="1">
                {catalog.products.map((p) => (
                  <div
                    key={p.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
                  >
                    <div className="text-[13px] font-medium text-sam-fg">
                      {adminDeliveryAdProductHumanLabel(p.key, lang)}
                    </div>
                    <label className="flex items-center gap-2 text-[12px]">
                      <input
                        type="checkbox"
                        checked={p.acceptingApplications}
                        disabled={busy}
                        onChange={(e) =>
                          void patch({
                            op: "update_product",
                            productKey: p.key,
                            reason: "admin_product_settings",
                            displayName: p.displayName,
                            description: p.description,
                            enabled: p.enabled,
                            acceptingApplications: e.target.checked,
                          })
                        }
                      />
                      {safeT("admin_delivery_ads_commercial_accepting")}
                    </label>
                  </div>
                ))}
              </div>
            </AdminCard>

            <AdminCard titleKey="admin_delivery_ads_commercial_placements">
              <p className="mb-2 text-[12px] text-sam-muted">
                {safeT("admin_delivery_ads_commercial_placement_note")}
              </p>
              <ul className="space-y-2">
                {catalog.placements.map((pl) => (
                  <li
                    key={`${pl.productKind}:${pl.inventoryKey}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
                  >
                    <div className="min-w-0 text-[13px]">
                      <div className="font-medium text-sam-fg">
                        {deliveryAdCommercialPlacementLabel(pl.inventoryKey, lang)}
                      </div>
                      <div className="text-[12px] text-sam-muted">
                        {adminDeliveryAdProductHumanLabel(pl.productKind, lang)}
                      </div>
                      {deliveryRecruiting === true &&
                      (pl.inventoryKey === "STORES_HOME_FEED" || pl.inventoryKey === "STORES_HOME_HERO") ? (
                        <div className="mt-1 text-[12px] font-medium text-sam-warning" data-commercial-home-recruiting-off="1">
                          {t("admin_ads_home_recruiting_off")}{" "}
                          <Link href="/admin/delivery-screens?tab=launch" className="underline">
                            {t("admin_ads_home_recruiting_link")}
                          </Link>
                        </div>
                      ) : pl.inventoryKey === "STORES_HOME_FEED" && homeFeedSellable === false ? (
                        <div className="mt-1 text-[12px] font-medium text-sam-warning" data-commercial-home-feed-off="1">
                          {t("admin_ads_home_feed_exposure_off")}{" "}
                          <Link href="/admin/stores-home-shelves" className="underline">
                            {safeT("admin_delivery_ads_exposure_policy_link")}
                          </Link>
                        </div>
                      ) : null}
                    </div>
                    {/* SA-13: 사장님 신청 화면에 없는 지면(검색 상단 등)은 체크해도 팔리지 않는다 — 잠그고 이유 표시 */}
                    {!(DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT[pl.productKind] as readonly string[]).includes(pl.inventoryKey) ? (
                      <span className="text-[12px] text-sam-muted" data-commercial-placement-unsupported="1">
                        {translateBy(lang, "admin_ads_sell_unsupported")}
                      </span>
                    ) : (
                    <label className="flex items-center gap-2 text-[12px]">
                      <input
                        type="checkbox"
                        checked={pl.sellable}
                        disabled={busy}
                        onChange={(e) =>
                          void patch({
                            op: "update_placement",
                            productKey: pl.productKind,
                            inventoryKey: pl.inventoryKey,
                            sellable: e.target.checked,
                            reason: "admin_placement_sellable",
                          })
                        }
                      />
                      {translateBy(lang, "admin_ads_sellable")}
                    </label>
                    )}
                  </li>
                ))}
              </ul>
            </AdminCard>

            <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-commercial-custom-package="1">
              <AdminActionButton
                variant="secondary"
                size="sm"
                aria-expanded={customOpen}
                onClick={() => setCustomOpen((v) => !v)}
              >
                {safeT("admin_delivery_ads_commercial_custom_package")}
              </AdminActionButton>
              {customOpen ? (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <select
                      className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
                      value={customProduct}
                      disabled={busy}
                      onChange={(e) => {
                        const p = e.target.value as DeliveryAdProductKey;
                        setCustomProduct(p);
                        setCustomInventory(
                          DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT[p][0] ?? "STORES_HOME_FEED"
                        );
                      }}
                    >
                      {R3_COMMERCIAL_MATRIX_PRODUCTS.map((p) => (
                        <option key={p} value={p}>
                          {adminDeliveryAdProductHumanLabel(p, lang)}
                        </option>
                      ))}
                    </select>
                    <select
                      className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
                      value={customInventory}
                      disabled={busy}
                      onChange={(e) => setCustomInventory(e.target.value)}
                    >
                      {DELIVERY_AD_COMMERCIAL_INVENTORY_BY_PRODUCT[customProduct].map((inv) => (
                        <option key={inv} value={inv}>
                          {deliveryAdCommercialPlacementLabel(inv, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <CreatePackageRow
                    product={customProduct}
                    inventory={customInventory}
                    busy={busy}
                    lang={lang}
                    onCreate={(body) =>
                      void patch({
                        op: "create_package",
                        productKey: customProduct,
                        inventoryKey: customInventory,
                        reason: "admin_create_package",
                        ...body,
                      })
                    }
                  />
                  {/*
                    * SA-14: 7·15·30일 표 밖의 사용자 지정 상품 — 예전에는 만들면 enabled=false 로 고정되고 어디에도 안 보여 켤 수 없었다.
                    * 판매 켜기는 서버가 가격 없으면 거부(price_required_to_enable).
                  */}
                  {(() => {
                    const custom = catalog.packages.filter(
                      (p) => !(R3_COMMERCIAL_MATRIX_SEED_CODES as readonly string[]).includes(p.code)
                    );
                    if (custom.length === 0) return null;
                    return (
                      <ul className="space-y-1.5 pt-2" data-commercial-custom-list="1">
                        {custom.map((p) => (
                          <li
                            key={p.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[12px]"
                          >
                            <span className="text-sam-fg">
                              {adminDeliveryAdProductHumanLabel(p.productKind, lang)} ·{" "}
                              {deliveryAdCommercialPlacementLabel(p.inventoryKey, lang)} ·{" "}
                              {translateBy(lang, "owner_ads_period_duration_days", { days: p.durationDays })} ·{" "}
                              {isAdminDeliveryAdPriceUnset(p.priceAmountMinor)
                                ? translateBy(lang, "admin_not_set")
                                : formatDeliveryAdPhpMinor(p.priceAmountMinor!)}
                            </span>
                            {/* R-11: 가격 입력·저장 (가격이 없으면 판매를 켤 수 없다 — 서버 price_required_to_enable) */}
                            <CustomPackagePriceEditor
                              key={`${p.id}:${p.priceAmountMinor ?? ""}`}
                              priceAmountMinor={p.priceAmountMinor}
                              busy={busy}
                              lang={lang}
                              onSave={(priceAmountMinor) =>
                                void patch({
                                  op: "update_package",
                                  packageId: p.id,
                                  reason: "admin_package_settings",
                                  expectedUpdatedAt: p.updatedAt,
                                  priceAmountMinor,
                                })
                              }
                            />
                            <label className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={p.enabled}
                                disabled={busy}
                                onChange={(e) =>
                                  void patch({
                                    op: "update_package",
                                    packageId: p.id,
                                    reason: "admin_package_settings",
                                    expectedUpdatedAt: p.updatedAt,
                                    enabled: e.target.checked,
                                  })
                                }
                              />
                              {translateBy(lang, "admin_ads_sellable")}
                            </label>
                          </li>
                        ))}
                      </ul>
                    );
                  })()}
                </div>
              ) : null}
            </div>

            {/* Extension collapsed */}
            <div
              className="rounded-ui-rect border border-sam-border bg-sam-surface p-3"
              data-commercial-extension-collapsed="1"
            >
              <AdminActionButton
                variant="secondary"
                size="sm"
                aria-expanded={extensionOpen}
                onClick={() => setExtensionOpen((v) => !v)}
              >
                {safeT("admin_delivery_ads_commercial_extension_collapsed")}
              </AdminActionButton>
              {extensionOpen ? (
                <div className="mt-3">
                  <ExtensionForm
                    policy={catalog.extensionPolicy}
                    busy={busy}
                    lang={lang}
                    onSave={(body) =>
                      void patch({
                        op: "update_extension",
                        reason: "admin_extension_policy",
                        ...body,
                      })
                    }
                  />
                  <p className="mt-2 text-[12px] text-sam-muted">
                    {safeT("admin_delivery_ads_commercial_extension_note")}
                  </p>
                </div>
              ) : null}
            </div>

            <div
              className="rounded-ui-rect border border-sam-border bg-sam-surface p-3"
              data-commercial-partner="r4-link"
            >
              <p className="text-[13px] text-sam-fg">
                {safeT("admin_delivery_ads_commercial_partner_note")}
              </p>
              <Link
                href={DELIVERY_AD_ADMIN_ROUTES.partnerMemberships}
                className="mt-2 inline-flex text-[13px] font-semibold text-signature underline"
              >
                {safeT("admin_delivery_ads_partner_manage_link")}
              </Link>
            </div>
            </>
            ) : null}
          </div>
        )}
      </div>
    </AdminDeliveryCmsChrome>
  );
}

type MatrixCellDraft = { price: string; enabled: boolean };

function matrixDraftOf(pkg: DeliveryAdPackageRow | null): MatrixCellDraft {
  return {
    price:
      pkg == null || isAdminDeliveryAdPriceUnset(pkg.priceAmountMinor)
        ? ""
        : deliveryAdMinorToWholePhpInput(pkg.priceAmountMinor!),
    enabled: pkg?.enabled ?? false,
  };
}

/** 가격표 한 행 — 기간 칸 3개 입력 + 행당 [저장] 1개 (바뀐 칸만 저장). */
function MatrixRow(props: {
  label: string;
  pkgs: Array<DeliveryAdPackageRow | null>;
  busy: boolean;
  lang: "ko" | "en";
  onSave: (changes: Array<{ pkg: DeliveryAdPackageRow; body: Record<string, unknown> }>) => void;
}) {
  const { label, pkgs, busy, lang, onSave } = props;
  const [drafts, setDrafts] = useState<MatrixCellDraft[]>(() => pkgs.map(matrixDraftOf));
  const pkgKey = pkgs.map((p) => (p ? `${p.id}:${p.priceAmountMinor ?? ""}:${p.enabled}` : "-")).join("|");
  useEffect(() => {
    setDrafts(pkgs.map(matrixDraftOf));
    // pkgKey 가 바뀔 때(서버 카탈로그 갱신)만 입력값을 다시 맞춘다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkgKey]);

  const changes: Array<{ pkg: DeliveryAdPackageRow; body: Record<string, unknown> }> = [];
  let invalid = false;
  pkgs.forEach((pkg, i) => {
    const d = drafts[i];
    if (!pkg || !d) return;
    const base = matrixDraftOf(pkg);
    if (d.price.trim() === base.price.trim() && d.enabled === base.enabled) return;
    const priceAmountMinor = d.price.trim() === "" ? null : parseDeliveryAdPhpMajorToMinor(d.price);
    if (d.price.trim() !== "" && priceAmountMinor == null) {
      invalid = true;
      return;
    }
    changes.push({
      pkg,
      body: {
        displayName: pkg.displayName,
        durationDays: pkg.durationDays,
        priceAmountMinor,
        enabled: d.enabled,
      },
    });
  });

  return (
    <tr className="bg-sam-surface">
      <td className="border border-sam-border p-2 font-medium text-sam-fg">{label}</td>
      {pkgs.map((pkg, i) => (
        <td key={i} className="border border-sam-border p-2">
          <MatrixCell
            pkg={pkg}
            busy={busy}
            lang={lang}
            draft={drafts[i] ?? matrixDraftOf(pkg)}
            onChange={(patch) =>
              setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...patch } : d)))
            }
          />
        </td>
      ))}
      <td className="border border-sam-border p-2 align-middle">
        {/* 변경 CTA(저장·L1 확인)는 텍스트 링크형(ghost)이 아닌 표준 버튼 (§2.8) */}
        <AdminActionButton
          variant="secondary"
          size="sm"
          disabled={busy || invalid || changes.length === 0}
          data-commercial-matrix-row-save="1"
          onClick={() => onSave(changes)}
        >
          {adminCta("save", lang !== "en")}
        </AdminActionButton>
      </td>
    </tr>
  );
}

function MatrixCell(props: {
  pkg: DeliveryAdPackageRow | null;
  busy: boolean;
  lang: "ko" | "en";
  draft: MatrixCellDraft;
  onChange: (patch: Partial<MatrixCellDraft>) => void;
}) {
  const { pkg, busy, lang, draft, onChange } = props;
  const unset =
    pkg == null || isAdminDeliveryAdPriceUnset(pkg.priceAmountMinor) || !pkg.enabled;
  const price = draft.price;
  const enabled = draft.enabled;
  if (!pkg) {
    return (
      <div
        className="space-y-1 rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-1.5 py-1.5"
        data-commercial-matrix-cell="missing"
      >
        <p className="text-[12px] font-bold text-sam-warning">
          {translateBy(lang, "admin_price_unset")}
        </p>
        <p className="text-[12px] text-sam-warning">
          {translateBy(lang, "admin_not_for_sale")}
        </p>
        <p className="text-[12px] leading-snug text-sam-fg">
          {translateBy(lang, "admin_set_this_price_so_owners_can")}
        </p>
        <span className="sr-only">{formatAdminDeliveryAdPriceOrUnset(null, lang)}</span>
      </div>
    );
  }

  return (
    <div
      className={`space-y-1 ${
        unset ? "rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-1.5 py-1.5" : ""
      }`}
      data-commercial-matrix-cell={unset ? "unset" : "set"}
    >
      {unset ? (
        <div className="mb-1 space-y-0.5" data-commercial-price-unset-guide="1">
          <p className="text-[12px] font-bold text-sam-warning">
            {translateBy(lang, "admin_price_unset")}
          </p>
          <p className="text-[12px] text-sam-warning">
            {translateBy(lang, "admin_not_for_sale")}
          </p>
          <p className="text-[12px] leading-snug text-sam-fg">
            {translateBy(lang, "admin_set_this_price_so_owners_can")}
          </p>
        </div>
      ) : null}
      <input
        className="w-full rounded-ui-rect border border-sam-border px-1.5 py-1 text-[12px]"
        placeholder={translateBy(lang, "admin_php_major")}
        value={price}
        disabled={busy}
        onChange={(e) => onChange({ price: e.target.value })}
        data-price-null-safe="1"
      />
      <label className="flex items-center gap-1 text-[12px]">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(e) => onChange({ enabled: e.target.checked })}
        />
        {translateBy(lang, "admin_topics_col_active")}
      </label>
    </div>
  );
}

function CreatePackageRow(props: {
  product: DeliveryAdProductKey;
  inventory: string;
  busy: boolean;
  lang: "ko" | "en";
  onCreate: (body: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [days, setDays] = useState("10");
  const [price, setPrice] = useState("");
  return (
    <div className="grid gap-2 sm:grid-cols-5">
      <input
        className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
        placeholder="code"
        value={code}
        disabled={props.busy}
        onChange={(e) => setCode(e.target.value)}
      />
      <input
        className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
        placeholder={translateBy(props.lang, "admin_name")}
        value={name}
        disabled={props.busy}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
        placeholder={translateBy(props.lang, "admin_days")}
        value={days}
        disabled={props.busy}
        onChange={(e) => setDays(e.target.value)}
      />
      <input
        className="rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
        placeholder={translateBy(props.lang, "admin_not_set")}
        value={price}
        disabled={props.busy}
        onChange={(e) => setPrice(e.target.value)}
      />
      <AdminActionButton
        variant="secondary"
        size="sm"
        disabled={props.busy}
        onClick={() => {
          const priceAmountMinor =
            price.trim() === "" ? null : parseDeliveryAdPhpMajorToMinor(price);
          if (price.trim() !== "" && priceAmountMinor == null) return;
          props.onCreate({
            code,
            displayName: name,
            durationDays: Number(days),
            priceAmountMinor,
            enabled: false,
            displayOrder: 100,
          });
          setCode("");
          setName("");
          setDays("10");
          setPrice("");
        }}
      >
        {adminCta("create", props.lang !== "en")}
      </AdminActionButton>
    </div>
  );
}

function ExtensionForm(props: {
  policy: Catalog["extensionPolicy"];
  busy: boolean;
  lang: "ko" | "en";
  onSave: (body: Record<string, unknown>) => void;
}) {
  const p = props.policy;
  const [enabled, setEnabled] = useState(p?.extensionEnabled ?? false);
  const [price, setPrice] = useState(
    deliveryAdMinorToWholePhpInput(p?.additionalDayPriceMinor)
  );
  const [minD, setMinD] = useState(String(p?.minimumExtensionDays ?? 1));
  const [maxD, setMaxD] = useState(String(p?.maximumExtensionDays ?? 30));
  useEffect(() => {
    setEnabled(p?.extensionEnabled ?? false);
    setPrice(
      deliveryAdMinorToWholePhpInput(p?.additionalDayPriceMinor)
    );
    setMinD(String(p?.minimumExtensionDays ?? 1));
    setMaxD(String(p?.maximumExtensionDays ?? 30));
  }, [p]);

  return (
    <div className="grid gap-2 sm:grid-cols-4 sm:items-end">
      <label className="flex items-center gap-2 text-[12px]">
        <input
          type="checkbox"
          checked={enabled}
          disabled={props.busy}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        {translateBy(props.lang, "admin_extension_enabled")}
      </label>
      <label className="text-[12px]">
        {translateBy(props.lang, "admin_price_day_php")}
        <input
          className="mt-1 w-full rounded-ui-rect border border-sam-border px-2 py-1 text-[13px]"
          placeholder={translateBy(props.lang, "admin_not_set")}
          value={price}
          disabled={props.busy}
          onChange={(e) => setPrice(e.target.value)}
        />
      </label>
      <label className="text-[12px]">
        min
        <input
          className="mt-1 w-full rounded-ui-rect border border-sam-border px-2 py-1 text-[13px]"
          value={minD}
          disabled={props.busy}
          onChange={(e) => setMinD(e.target.value)}
        />
      </label>
      <label className="text-[12px]">
        max
        <input
          className="mt-1 w-full rounded-ui-rect border border-sam-border px-2 py-1 text-[13px]"
          value={maxD}
          disabled={props.busy}
          onChange={(e) => setMaxD(e.target.value)}
        />
      </label>
      <AdminActionButton
        variant="primary"
        disabled={props.busy}
        className="sm:col-span-4"
        onClick={() => {
          const additionalDayPriceMinor =
            price.trim() === "" ? null : parseDeliveryAdPhpMajorToMinor(price);
          if (price.trim() !== "" && additionalDayPriceMinor == null) return;
          props.onSave({
            extensionEnabled: enabled,
            additionalDayPriceMinor,
            minimumExtensionDays: Number(minD),
            maximumExtensionDays: Number(maxD),
          });
        }}
      >
        {translateBy(props.lang, "admin_save_extension_policy")}
      </AdminActionButton>
    </div>
  );
}

/** 광고 감사 R-11: 사용자 지정 기간 상품 가격 입력 (₱ · 센타보로 저장) */
function CustomPackagePriceEditor(props: {
  priceAmountMinor: number | null;
  busy: boolean;
  lang: string;
  onSave: (priceAmountMinor: number) => void;
}) {
  const [price, setPrice] = useState(
    isAdminDeliveryAdPriceUnset(props.priceAmountMinor) ? "" : deliveryAdMinorToWholePhpInput(props.priceAmountMinor!)
  );
  const minor = price.trim() === "" ? null : parseDeliveryAdPhpMajorToMinor(price);
  const unchanged = minor != null && minor === props.priceAmountMinor;
  return (
    <span className="flex items-center gap-1.5" data-commercial-custom-price="1">
      <input
        className="w-24 rounded-ui-rect border border-sam-border px-2 py-1 text-[12px]"
        inputMode="numeric"
        placeholder={translateBy(props.lang, "admin_not_set")}
        value={price}
        disabled={props.busy}
        onChange={(e) => setPrice(e.target.value)}
      />
      <AdminActionButton
        variant="secondary"
        size="sm"
        disabled={props.busy || minor == null || minor <= 0 || unchanged}
        onClick={() => {
          if (minor != null && minor > 0) props.onSave(minor);
        }}
      >
        {translateBy(props.lang, "admin_save")}
      </AdminActionButton>
    </span>
  );
}

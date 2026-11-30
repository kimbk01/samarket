"use client";

/**
 * 광고·배너 › 상품·가격 (설계 plan.html v3 §4 · 시안 8-5).
 * 탭: 포인트 상품(회원 광고) / Cash 상품(매장 광고). 한 표: 상품·도메인·일수·금액·결제 시점·연장 최대·판매·수정.
 * 값은 DB 에서만 (기존 읽기 API · 매장 팝업 상품은 서버가 읽어 넘김). 저장 = 기존 쓰기 API 그대로 (`products-model.ts` 머리말).
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminTabs, resolveAdminTabValue, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { deliveryAdCommercialPlacementLabel } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import {
  cashProductRows,
  extensionSaveRequest,
  parseProductAmountInput,
  pointProductRows,
  productAmountInputValue,
  productSaveRequest,
  type AdProductRow,
  type DeliveryExtensionPolicyApi,
  type DeliveryPackageApi,
  type DeliveryPartnerConfigApi,
  type FeedAdProductApi,
  type MemberPromotionProductApi,
  type PopupPackageRow,
} from "@/lib/admin/ads-console/c2/products-model";
import { adsConsoleDomainKey, formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { C2_PAY_TIMING_LABEL, C2_PRODUCT_NAME_LABEL } from "@/lib/admin/ads-console/c2/labels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";

type SourceState<T> = { data: T | null; error: { code: string | null; httpStatus?: number } | null };

const FIELD = "w-24 rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1 text-[13px] text-sam-fg";

async function getJson<T>(url: string): Promise<{ ok: true; json: T } | { ok: false; code: string | null; httpStatus: number }> {
  try {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!res.ok || j.ok === false) return { ok: false, code: j.error ?? null, httpStatus: res.status };
    return { ok: true, json: j };
  } catch {
    return { ok: false, code: "network_error", httpStatus: 0 };
  }
}

export function AdsConsoleProductsView({ popupPackages }: { popupPackages: PopupPackageRow[] | null }) {
  return (
    <Suspense fallback={null}>
      <ProductsInner popupPackages={popupPackages} />
    </Suspense>
  );
}

function ProductsInner({ popupPackages }: { popupPackages: PopupPackageRow[] | null }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const sp = useSearchParams();
  const [promo, setPromo] = useState<SourceState<MemberPromotionProductApi[]>>({ data: null, error: null });
  const [feed, setFeed] = useState<SourceState<FeedAdProductApi[]>>({ data: null, error: null });
  const [delivery, setDelivery] = useState<
    SourceState<{ packages: DeliveryPackageApi[]; extensionPolicy: DeliveryExtensionPolicyApi; partnerConfig: DeliveryPartnerConfigApi }>
  >({ data: null, error: null });
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ key: string; days: string; amount: string; active: boolean } | null>(null);
  const [extEdit, setExtEdit] = useState<{ max: string; enabled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  /** 쓰기 권한 = 각 상품 원래 화면의 접근표 (서버 가드와 같은 키) — 권한 없으면 수정 열기 전에 이유를 알린다 */
  const feedWrite = useAdminWriteGuard("/admin/feed-ad-products");
  const promoWrite = useAdminWriteGuard("/admin/trade-ad-policies");
  const cashWrite = useAdminWriteGuard("/admin/delivery-ads/commercial-settings");
  const guardFor = (r: AdProductRow) =>
    r.source === "feed" ? feedWrite : r.source === "member_promotion" ? promoWrite : cashWrite;
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [p, f, d] = await Promise.all([
      getJson<{ products?: MemberPromotionProductApi[] }>("/api/admin/member-promotion-products"),
      getJson<{ products?: FeedAdProductApi[] }>("/api/admin/feed-ad-products"),
      getJson<{
        catalog?: { packages?: DeliveryPackageApi[]; extensionPolicy?: DeliveryExtensionPolicyApi; partnerConfig?: DeliveryPartnerConfigApi };
      }>("/api/admin/delivery-ads/commercial"),
    ]);
    setPromo(p.ok ? { data: p.json.products ?? [], error: null } : { data: null, error: { code: p.code, httpStatus: p.httpStatus } });
    setFeed(f.ok ? { data: f.json.products ?? [], error: null } : { data: null, error: { code: f.code, httpStatus: f.httpStatus } });
    setDelivery(
      d.ok
        ? {
            data: {
              packages: d.json.catalog?.packages ?? [],
              extensionPolicy: d.json.catalog?.extensionPolicy ?? null,
              partnerConfig: d.json.catalog?.partnerConfig ?? null,
            },
            error: null,
          }
        : { data: null, error: { code: d.code, httpStatus: d.httpStatus } }
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pointRows = useMemo(
    () => pointProductRows({ memberPromotion: promo.data ?? [], feed: feed.data ?? [] }),
    [promo.data, feed.data]
  );
  const cashRows = useMemo(
    () =>
      cashProductRows({
        packages: delivery.data?.packages ?? [],
        extension: delivery.data?.extensionPolicy ?? null,
        partner: delivery.data?.partnerConfig ?? null,
        popupPackages,
      }),
    [delivery.data, popupPackages]
  );

  const tabs: AdminTabItem[] = [
    { id: "point", label: t("ads_console_c2_products_tab_point"), count: pointRows.length },
    { id: "cash", label: t("ads_console_c2_products_tab_cash"), count: cashRows.length },
  ];
  const tab = resolveAdminTabValue(sp?.get("tab"), tabs, "point");

  const money = (r: Pick<AdProductRow, "tab">, amount: number | null) =>
    formatAdsConsoleMoney(r.tab === "point" ? "point" : "cash", amount, lang) ?? t("ads_console_c2_amount_unset");

  /** 돈이 움직이는 저장 = 확인 엔진(바뀌는 값 전→후 + 사유) 뒤에만 (설계 5-1 「누르기 전에 금액 미리보기」) */
  const save = async (row: AdProductRow) => {
    if (!editing || busy) return;
    if (!guardFor(row).guard()) return;
    const days = Number(editing.days);
    const amount = parseProductAmountInput(row.tab, editing.amount);
    if (!Number.isInteger(days) || days < 1 || amount == null) {
      setResult({ ok: false, code: "invalid_input" });
      return;
    }
    const daysText = (n: number | null) => (n != null ? t("ads_console_c2_days", { n }) : t("ads_console_c2_per_month"));
    const confirmed = await confirmAdminAction({
      ko,
      action: "pointPolicySave",
      title: t("ads_console_c2_products_confirm_title"),
      description: t("ads_console_c2_products_confirm_desc", {
        product: productName(row),
        daysBefore: daysText(row.durationDays),
        daysAfter: daysText(days),
        amountBefore: money(row, row.amount),
        amountAfter: money(row, amount),
        selling: t(editing.active ? "ads_console_c2_selling_on" : "ads_console_c2_selling_off"),
      }),
      confirmLabel: t("ads_console_c2_btn_save"),
      reasonPlaceholder: t("ads_console_c2_reason_required_ph"),
    });
    if (!confirmed.ok) return;
    const reason = (confirmed.reason ?? "").trim();
    if (!reason) {
      setResult({ ok: false, code: "reason_required" });
      return;
    }
    const req = productSaveRequest(row, { durationDays: days, amount, active: editing.active, reason });
    if (!req) return;
    await send(req);
  };

  const saveExtension = async () => {
    const cur = delivery.data?.extensionPolicy;
    if (!extEdit || !cur || busy) return;
    if (!cashWrite.guard()) return;
    const max = Number(extEdit.max);
    if (!Number.isInteger(max) || max < 1) {
      setResult({ ok: false, code: "invalid_input" });
      return;
    }
    const confirmed = await confirmAdminAction({
      ko,
      action: "pointPolicySave",
      title: t("ads_console_c2_products_ext_confirm_title"),
      description: t("ads_console_c2_products_ext_confirm_desc", {
        before: cur.maximumExtensionDays,
        after: max,
        state: t(extEdit.enabled ? "ads_console_c2_products_extension_on" : "ads_console_c2_products_extension_off"),
        price: formatAdsConsoleMoney("cash", cur.additionalDayPriceMinor, lang) ?? t("ads_console_c2_amount_unset"),
      }),
      confirmLabel: t("ads_console_c2_btn_save"),
      reasonPlaceholder: t("ads_console_c2_reason_required_ph"),
    });
    if (!confirmed.ok) return;
    const reason = (confirmed.reason ?? "").trim();
    if (!reason) {
      setResult({ ok: false, code: "reason_required" });
      return;
    }
    await send(extensionSaveRequest(cur, { maximumExtensionDays: max, extensionEnabled: extEdit.enabled, reason }));
  };

  const send = async (req: { url: string; method: "PATCH"; body: Record<string, unknown> }) => {
    setBusy(true);
    try {
      const res = await fetch(req.url, {
        method: req.method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || j.ok === false) {
        // 409 = 다른 사람이 먼저 저장 → 이번 저장은 반영 안 됨 (오류로 알리고 새 값을 다시 읽는다)
        setResult(res.status === 409 ? { ok: false, code: "stale_reloaded" } : { ok: false, code: j.error ?? "save_failed" });
        if (res.status === 409) await load();
        return;
      }
      setResult({ ok: true, message: t("ads_console_c2_saved") });
      setEditing(null);
      setExtEdit(null);
      await load();
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  const rows = tab === "cash" ? cashRows : pointRows;
  const errors = tab === "cash" ? [delivery.error] : [promo.error, feed.error];

  const productName = (r: AdProductRow) => {
    const base = t(C2_PRODUCT_NAME_LABEL[r.name]);
    return r.placementKey ? `${base} · ${deliveryAdCommercialPlacementLabel(r.placementKey, lang)}` : base;
  };

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-products="1">
      <AdminPageHeader titleKey="ads_console_c2_products_title" descriptionKey="ads_console_c2_products_desc" />
      <AdminTabs tabs={tabs} ariaLabel={t("ads_console_c2_products_title")} defaultValue="point" />
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {errors.map((e, i) =>
        e ? <AdminErrorState key={i} ko={ko} code={e.code} httpStatus={e.httpStatus} onRetry={() => void load()} /> : null
      )}
      {tab === "cash" && popupPackages == null ? (
        <p className="text-[13px] text-sam-muted" data-ads-console-popup-packages-unknown="1">
          {t("ads_console_c2_products_popup_unknown")}
        </p>
      ) : null}
      {loading ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="overflow-x-auto rounded-ui-rect border border-sam-border bg-sam-surface">
          <table className="w-full min-w-[56rem] border-collapse text-left text-[13px]" data-ads-console-products-table={tab}>
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_product")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_filter_domain")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_days")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_amount")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_pay_timing")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_extend_max")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_selling")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_edit")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const ed = editing?.key === r.key ? editing : null;
                return (
                  <tr key={r.key} className="border-t border-sam-border align-top" data-ads-console-product-row={r.source}>
                    <td className="px-3 py-2 font-semibold text-sam-fg">{productName(r)}</td>
                    <td className="px-3 py-2">{t(adsConsoleDomainKey(r.domain))}</td>
                    <td className="px-3 py-2">
                      {ed ? (
                        <input
                          className={FIELD}
                          inputMode="numeric"
                          value={ed.days}
                          onChange={(e) => setEditing({ ...ed, days: e.target.value })}
                          aria-label={t("ads_console_c2_col_days")}
                        />
                      ) : r.durationDays != null ? (
                        t("ads_console_c2_days", { n: r.durationDays })
                      ) : (
                        t("ads_console_c2_per_month")
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {ed ? (
                        <input
                          className={FIELD}
                          inputMode="decimal"
                          value={ed.amount}
                          onChange={(e) => setEditing({ ...ed, amount: e.target.value })}
                          aria-label={t("ads_console_c2_col_amount")}
                        />
                      ) : (
                        money(r, r.amount)
                      )}
                    </td>
                    <td className="px-3 py-2">{t(C2_PAY_TIMING_LABEL[r.payTiming])}</td>
                    <td className="px-3 py-2">{r.extendMaxDays != null ? t("ads_console_c2_days", { n: r.extendMaxDays }) : "—"}</td>
                    <td className="px-3 py-2">
                      {ed ? (
                        <label className="inline-flex items-center gap-1 text-[13px]">
                          <input type="checkbox" checked={ed.active} onChange={(e) => setEditing({ ...ed, active: e.target.checked })} />
                          {t("ads_console_c2_selling_on")}
                        </label>
                      ) : r.active ? (
                        t("ads_console_c2_selling_on")
                      ) : (
                        t("ads_console_c2_selling_off")
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {ed ? (
                        <div className="flex min-w-[10rem] flex-col gap-1">
                          <div className="flex gap-1">
                            <AdminActionButton size="sm" variant="primary" disabled={busy} onClick={() => void save(r)}>
                              {t("ads_console_c2_btn_save")}
                            </AdminActionButton>
                            <AdminActionButton size="sm" variant="secondary" disabled={busy} onClick={() => setEditing(null)}>
                              {t("ads_console_c2_btn_cancel")}
                            </AdminActionButton>
                          </div>
                        </div>
                      ) : r.editable ? (
                        <AdminActionButton
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            if (!guardFor(r).guard()) return;
                            setEditing({
                              key: r.key,
                              days: String(r.durationDays ?? ""),
                              amount: productAmountInputValue(r.tab, r.amount),
                              active: r.active,
                            });
                          }}
                          data-ads-console-product-edit={r.key}
                        >
                          {t("ads_console_action_edit")}
                        </AdminActionButton>
                      ) : r.source === "partner" ? (
                        <AdminActionLink size="sm" variant="ghost" href="/admin/delivery-ads/commercial-settings">
                          {t("ads_console_c2_products_partner_edit")}
                        </AdminActionLink>
                      ) : (
                        <span className="text-[12px] text-sam-muted">{t("ads_console_c2_products_read_only")}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {tab === "cash" && delivery.data?.extensionPolicy ? (
        <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-ads-console-extension-policy="1">
          <h2 className="text-[14px] font-semibold text-sam-fg">{t("ads_console_c2_products_extension_title")}</h2>
          {extEdit ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
              <label className="inline-flex items-center gap-1">
                {t("ads_console_c2_col_extend_max")}
                <input className={FIELD} inputMode="numeric" value={extEdit.max} onChange={(e) => setExtEdit({ ...extEdit, max: e.target.value })} />
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={extEdit.enabled} onChange={(e) => setExtEdit({ ...extEdit, enabled: e.target.checked })} />
                {t("ads_console_c2_products_extension_on")}
              </label>
              <AdminActionButton size="sm" variant="primary" disabled={busy} onClick={() => void saveExtension()}>
                {t("ads_console_c2_btn_save")}
              </AdminActionButton>
              <AdminActionButton size="sm" variant="secondary" disabled={busy} onClick={() => setExtEdit(null)}>
                {t("ads_console_c2_btn_cancel")}
              </AdminActionButton>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px] text-sam-fg">
              <span>
                {delivery.data.extensionPolicy.extensionEnabled
                  ? t("ads_console_c2_products_extension_summary", {
                      max: delivery.data.extensionPolicy.maximumExtensionDays,
                      price:
                        formatAdsConsoleMoney("cash", delivery.data.extensionPolicy.additionalDayPriceMinor, lang) ??
                        t("ads_console_c2_amount_unset"),
                    })
                  : t("ads_console_c2_products_extension_off")}
              </span>
              <AdminActionButton
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (!cashWrite.guard()) return;
                  setExtEdit({
                    max: String(delivery.data?.extensionPolicy?.maximumExtensionDays ?? ""),
                    enabled: Boolean(delivery.data?.extensionPolicy?.extensionEnabled),
                  });
                }}
              >
                {t("ads_console_action_edit")}
              </AdminActionButton>
            </div>
          )}
        </section>
      ) : null}
      <p className="text-[12px] text-sam-muted">{t("ads_console_c2_products_extend_note")}</p>
    </div>
  );
}

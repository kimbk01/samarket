"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCanOpenAdminRoute } from "@/components/admin/access/use-admin-route-access";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  DELIVERY_FEE_POLICY_DELIVERY_MODE_NAMESPACE,
  r5DeliveryStatusLabel,
} from "@/lib/admin/status-labels/r5-delivery-status-labels";
import Link from "next/link";
import type { MessageKey } from "@/lib/i18n/messages";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminStoreReviewRow } from "@/components/admin/stores/admin-store-review-model";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import { processStatusLabel } from "@/lib/stores/store-order-process-model";
import type {
  BusinessCcDeliverySnapshot,
  BusinessCcFeeSnapshot,
  BusinessCcKpiSummary,
  BusinessCcOwner,
  BusinessCcSalesPermission,
  BusinessCcStats,
} from "@/lib/admin-business/load-business-control-center-detail";
import {
  businessCcAdvertisingHref,
  businessCcAuditHref,
  businessCcCancellationsHref,
  businessCcCashChargesHref,
  businessCcCashTransactionsHref,
  businessCcFinancialStatementHref,
  businessCcInquiriesHref,
  businessCcDeliveryDistanceHref,
  businessCcEntryReviewHref,
  businessCcCouponsHref,
  businessCcFeePoliciesHref,
  businessCcOrdersByStoreHref,
  businessCcOwnerMemberHref,
  businessCcPointsHref,
  businessCcProductsHref,
  businessCcPublicStoreHref,
  businessCcRefundsHref,
  businessCcReportsHref,
  businessCcReviewsHref,
  businessCcSettlementsHref,
  businessCcStoreOrdersHref,
  businessCcTaxonomyHref,
} from "@/lib/admin-business/business-control-center-links";
import { formatMoneyPhp } from "@/lib/utils/format";
import { formatFinanceAmount } from "@/lib/finance/presentation";
import {
  buildStoreStatusControl,
  type StoreStatusAxisRow,
} from "@/lib/admin-business/build-store-status-control";
import { AdminTechId, formatAdminShortId, formatAdminShortIdEllipsis } from "@/components/admin/ui/AdminTechId";
import { translateBy } from "@/lib/i18n/translate-by";

function CopyId({ value, labelKey }: { value: string; labelKey: MessageKey }) {
  const { t } = useI18n();
  if (!value) return <span className="text-sam-muted">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <code className="break-all font-mono text-[12px] text-sam-fg">{value}</code>
      <AdminActionButton
        variant="ghost"
        size="sm"
        onClick={() => {
          void navigator.clipboard.writeText(value).catch(() => {});
        }}
      >
        {t(labelKey)}
      </AdminActionButton>
    </span>
  );
}

function yn(t: (k: MessageKey) => string, v: boolean | null | undefined): string {
  if (v == null) return "—";
  return v ? t("admin_biz_yn_yes") : t("admin_biz_yn_no");
}

const AXIS_TITLE_KEYS: Record<StoreStatusAxisRow["id"], MessageKey> = {
  approval: "admin_biz_status_axis_approval",
  visibility: "admin_biz_status_axis_visibility",
  sales: "admin_biz_status_axis_sales",
  front_open: "admin_biz_status_axis_front_open",
  hours: "admin_biz_status_axis_hours",
  delivery_channel: "admin_biz_status_axis_delivery",
  pickup_channel: "admin_biz_status_axis_pickup",
  distance_policy: "admin_biz_status_axis_distance",
  sanction: "admin_biz_status_axis_sanction",
};


/** T-9 (DIPICK 최종 감사): 고객 배달비 방식 이름표 — 모르는 값은 「알 수 없음」 (영어 원문 금지). */
const CUSTOMER_FEE_MODE_LABEL_KEYS: Record<string, MessageKey> = {
  self: "admin_dfb_customer_fee_mode_self",
  self_free_promo: "admin_dfb_customer_fee_mode_self_free_promo",
  courier: "admin_dfb_customer_fee_mode_courier",
};

/** T-9: 수수료 적용 범위 이름표 (store·topic·category·default·missing_policy) — 모르는 값은 「알 수 없음」. */
const FEE_SCOPE_LABEL_KEYS: Record<string, MessageKey> = {
  store: "admin_dfb_fee_scope_store",
  topic: "admin_dfb_fee_scope_topic",
  category: "admin_dfb_fee_scope_category",
  default: "admin_dfb_fee_scope_default",
  missing_policy: "admin_dfb_fee_scope_missing",
};

function feeScopeLabelKey(scope: unknown): MessageKey {
  return FEE_SCOPE_LABEL_KEYS[String(scope ?? "")] ?? "admin_dfb_value_unknown";
}

export function AdminBusinessCcStatusPanel({
  store,
  sales,
  delivery,
}: {
  store: AdminStoreReviewRow;
  sales: BusinessCcSalesPermission;
  delivery: BusinessCcDeliverySnapshot;
}) {
  const { t } = useI18n();
  const rows = buildStoreStatusControl({
    approvalStatus: store.approval_status,
    isVisible: store.is_visible,
    sales,
    delivery,
    commerce: {
      isOpenForCommerce: delivery.frontOpenForCommerce,
      inBreak: delivery.inBreak,
      breakConfigured: Boolean(delivery.breakRangeLabel),
      breakRangeLabel: delivery.breakRangeLabel ?? "",
    },
    hoursLabel: delivery.hoursLabel,
    suspendedReason: store.suspended_reason ?? null,
  });

  return (
    <div className="space-y-3">
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_status_panel_hint")}</p>
      <AdminManagementTableViewport frame="none">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-sam-border-soft sam-text-helper text-sam-muted">
              <th className="py-2 pr-2 font-medium">{t("admin_biz_status_col_axis")}</th>
              <th className="py-2 pr-2 font-medium">{t("admin_biz_status_col_value")}</th>
              <th className="py-2 pr-2 font-medium">{t("admin_biz_status_col_meaning")}</th>
              <th className="py-2 pr-2 font-medium">{t("admin_biz_status_col_writer")}</th>
              <th className="py-2 pr-2 font-medium">{t("admin_biz_status_col_customer")}</th>
              <th className="py-2 font-medium">{t("admin_biz_status_col_order")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-sam-border-soft align-top">
                <td className="py-2 pr-2 sam-text-helper font-medium text-sam-fg">
                  {t(AXIS_TITLE_KEYS[row.id])}
                </td>
                <td className="py-2 pr-2 font-mono text-[12px] text-sam-fg">{row.value}</td>
                <td className="py-2 pr-2 sam-text-helper text-sam-muted">{t(row.meaningKey)}</td>
                <td className="py-2 pr-2 sam-text-helper text-sam-muted">{t(row.writerKey)}</td>
                <td className="py-2 pr-2 sam-text-helper text-sam-muted">
                  {t(row.customerEffectKey)}
                </td>
                <td className="py-2 sam-text-helper text-sam-muted">{t(row.orderEffectKey)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </AdminManagementTableViewport>
    </div>
  );
}

export function AdminBusinessCcSummary({
  store,
  owner,
  sales,
  stats,
  fee,
  delivery,
}: {
  store: AdminStoreReviewRow;
  owner: BusinessCcOwner;
  sales: BusinessCcSalesPermission;
  stats: BusinessCcStats;
  fee: BusinessCcFeeSnapshot;
  delivery: BusinessCcDeliverySnapshot;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const approval = adminStatusLabel("store_approval", store.approval_status, ko);
  const salesRaw = sales?.sales_status?.trim() || (sales?.allowed_to_sell ? "approved" : "");
  const salesLabel = adminStatusLabel("store_sales", salesRaw, ko);

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h2 className="sam-text-section-title text-sam-fg">
            {(store.store_name ?? "").trim() || t("admin_stores_no_store_name")}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <AdminToneBadge tone={approval.tone}>{approval.label}</AdminToneBadge>
            <span className="sam-text-helper text-sam-muted">
              {t("admin_biz_label_visible")}: {yn(t, store.is_visible)}
            </span>
            <span className="sam-text-helper text-sam-muted">
              {t("admin_biz_label_sales")}: {salesLabel.label}
            </span>
          </div>
          <p className="sam-text-body text-sam-fg">
            {t("admin_biz_label_owner")}: {owner.displayLabel}
            {owner.handle ? ` (${owner.handle})` : ""}
          </p>
          <p className="sam-text-helper text-sam-muted">
            {t("admin_biz_label_stats")}: {stats.productCount} / {stats.reviewCount}
            {" · "}
            {t("admin_biz_label_fee_scope")}: {fee.missing ? t("admin_biz_fee_missing") : feeScopeLabel(fee.scope, ko)}
            {" · "}
            {t("admin_biz_label_front_open")}: {yn(t, delivery.frontOpenForCommerce)}
            {" · "}
            {t("admin_biz_label_delivery_flag")}: {yn(t, delivery.deliveryAvailable)}
          </p>
        </div>
      </div>

      <dl className="mt-4 grid gap-3 border-t border-sam-border-soft pt-4 sm:grid-cols-2">
        <div>
          <dt className="sam-text-helper text-sam-muted">{t("admin_biz_label_store_id")}</dt>
          <dd>
            <CopyId value={store.id} labelKey="admin_biz_cta_copy" />
          </dd>
        </div>
        <div>
          <dt className="sam-text-helper text-sam-muted">{t("admin_biz_label_owner_id")}</dt>
          <dd>
            <CopyId value={owner.ownerUserId} labelKey="admin_biz_cta_copy" />
          </dd>
        </div>
        <div>
          <dt className="sam-text-helper text-sam-muted">{t("admin_biz_label_slug")}</dt>
          <dd className="font-mono text-[12px]">{store.slug || "—"}</dd>
        </div>
        <div>
          <dt className="sam-text-helper text-sam-muted">{t("admin_biz_label_category_id")}</dt>
          <dd>
            <CopyId
              value={String(store.store_category_id ?? "").trim()}
              labelKey="admin_biz_cta_copy"
            />
          </dd>
        </div>
        <div>
          <dt className="sam-text-helper text-sam-muted">{t("admin_biz_label_topic_id")}</dt>
          <dd>
            <CopyId
              value={String(store.store_topic_id ?? "").trim()}
              labelKey="admin_biz_cta_copy"
            />
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function AdminBusinessCcDeliveryCard({
  delivery,
}: {
  delivery: BusinessCcDeliverySnapshot;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const coords =
    delivery.lat != null && delivery.lng != null
      ? `${delivery.lat}, ${delivery.lng}`
      : "—";
  const overrideLabel = delivery.storeOverrideMode
    ? `${overrideModeLabel(delivery.storeOverrideMode, ko)}${
        delivery.storeOverrideMaxKm != null ? ` / ${delivery.storeOverrideMaxKm}km` : ""
      }`
    : "—";

  return (
    <div className="space-y-4">
      <dl className="grid gap-2 sam-text-body sm:grid-cols-2">
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_delivery_flag")}</dt>
          <dd>{yn(t, delivery.deliveryAvailable)}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_pickup_flag")}</dt>
          <dd>{yn(t, delivery.pickupAvailable)}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_is_open")}</dt>
          <dd>
            {yn(t, delivery.isOpen)}{" "}
            <span className="sam-text-helper text-sam-muted">
              {t("admin_biz_open_switch")}
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_front_open")}</dt>
          <dd>
            {yn(t, delivery.frontOpenForCommerce)}
            {delivery.inBreak ? ` · ${t("admin_biz_label_in_break")}` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_hours")}</dt>
          <dd>{delivery.hoursLabel ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_weekdays")}</dt>
          <dd>{delivery.weekdaysLabel ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_auto_hours")}</dt>
          <dd>
            {yn(t, delivery.autoHoursEnabled)}
            {delivery.scheduleEnforced != null
              ? ` · ${t("admin_biz_schedule_enforced")}: ${delivery.scheduleEnforced ? t("admin_biz_yn_yes") : t("admin_biz_yn_no")}`
              : ""}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_prep_time")}</dt>
          <dd>
            {delivery.prepTimeMinutes == null
              ? "—"
              : t("admin_biz_prep_minutes", { minutes: String(delivery.prepTimeMinutes) })}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_break")}</dt>
          <dd>{delivery.breakRangeLabel ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_coords")}</dt>
          <dd className="font-mono text-[12px]">{coords}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_distance_policy")}</dt>
          <dd>{yn(t, delivery.distancePolicyEnabled)}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_distance_applies")}</dt>
          <dd>{yn(t, delivery.applies)}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("business_store_delivery_radius_label")}</dt>
          <dd>{delivery.maxKm == null ? "—" : `${delivery.maxKm} km`}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_policy_source")}</dt>
          <dd>{policySourceLabel(delivery.policySource, ko)}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_delivery_distance_th_updated")}</dt>
          <dd className="sam-text-helper">
            {delivery.updatedAt
              ? formatAdminManilaDateTime(delivery.updatedAt)
              : "—"}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-sam-muted">{t("admin_biz_label_store_override")}</dt>
          <dd>{overrideLabel}</dd>
        </div>
      </dl>

      <div className="rounded-ui-rect border border-sam-border-soft bg-sam-app p-3">
        <p className="sam-text-helper font-medium text-sam-fg">
          {t("admin_biz_customer_delivery_fee_title")}
        </p>
        <p className="mt-1 sam-text-helper text-sam-muted">
          {t("admin_biz_customer_delivery_fee_hint")}
        </p>
        <dl className="mt-2 grid gap-2 sam-text-body sm:grid-cols-2">
          <div>
            <dt className="text-sam-muted">{t("admin_biz_label_customer_fee_mode")}</dt>
            <dd>
              {delivery.customerDeliveryFeeMode
                ? t(CUSTOMER_FEE_MODE_LABEL_KEYS[delivery.customerDeliveryFeeMode] ?? "admin_dfb_value_unknown")
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_biz_label_customer_fee_php")}</dt>
            <dd>
              {delivery.customerDeliveryFeePhp == null
                ? "—"
                : delivery.customerDeliveryFeePhp}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_biz_label_min_order")}</dt>
            <dd>
              {delivery.customerMinOrderPhp == null ? "—" : delivery.customerMinOrderPhp}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_biz_label_free_delivery_over")}</dt>
            <dd>
              {delivery.customerFreeDeliveryOverPhp == null
                ? "—"
                : delivery.customerFreeDeliveryOverPhp}
            </dd>
          </div>
        </dl>
      </div>

      <p className="sam-text-helper text-sam-muted">{t("admin_biz_hours_admin_write")}</p>
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_hours_owner_ssot_hint")}</p>
      <Link href={businessCcDeliveryDistanceHref()} className="text-signature hover:underline">
        {t("admin_biz_cta_delivery_distance")}
      </Link>
    </div>
  );
}

export function AdminBusinessCcFeeCard({ fee }: { fee: BusinessCcFeeSnapshot }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  if (fee.missing) {
    return (
      <div className="space-y-2">
        <p className="sam-text-body text-sam-warning">{t("admin_biz_fee_missing")}</p>
        <Link href={businessCcFeePoliciesHref()} className="text-signature hover:underline">
          {t("admin_biz_cta_fee")}
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_platform_fee_hint")}</p>
      <dl className="grid gap-2 sam-text-body sm:grid-cols-2">
        <div className="sm:col-span-2 sam-text-helper text-sam-muted">
          {t("admin_dfb_fee_precedence", { scope: t(feeScopeLabelKey(fee.scope)) })}
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_scope")}</dt>
          <dd className="font-medium">{t(feeScopeLabelKey(fee.scope))}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_inheritance")}</dt>
          <dd>
            {fee.scope === "store"
              ? t("admin_biz_fee_source_store")
              : fee.scope === "topic"
                ? t("admin_biz_fee_source_topic")
                : fee.scope === "category"
                  ? t("admin_biz_fee_source_category")
                  : fee.scope === "default"
                    ? t("admin_biz_fee_source_default")
                    : t(feeScopeLabelKey(fee.scope))}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_policy")}</dt>
          <dd>{fee.policyName}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_percent")}</dt>
          <dd>{fee.feePercent}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_fixed")}</dt>
          <dd>{fee.fixedFee}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_label_fee_delivery")}</dt>
          <dd>
            {r5DeliveryStatusLabel(DELIVERY_FEE_POLICY_DELIVERY_MODE_NAMESPACE, fee.deliveryFeeMode, ko)}
            {fee.deliveryFeeMode === "percent" ? ` (${fee.deliveryFeePercent}%)` : ""}
            <span className="ml-1 sam-text-helper text-sam-muted">
              ({t("admin_biz_label_platform_delivery_take")})
            </span>
          </dd>
        </div>
        {fee.policyId ? (
          <div>
            <dt className="text-sam-muted">{t("admin_biz_label_policy_id")}</dt>
            <dd>
              <CopyId value={fee.policyId} labelKey="admin_biz_cta_copy" />
            </dd>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <dt className="text-sam-muted">{t("admin_biz_label_store_override")}</dt>
          <dd>
            {fee.storeOverridePolicyId
              ? `${fee.storeOverrideFeePercent ?? "—"}% (${formatAdminShortIdEllipsis(fee.storeOverridePolicyId)})`
              : t("admin_biz_yn_no")}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <Link href={businessCcFeePoliciesHref()} className="text-signature hover:underline">
            {t("admin_biz_cta_fee")}
          </Link>
        </div>
      </dl>
    </div>
  );
}

export function AdminBusinessCcKpiPanel({
  storeId,
  kpi,
}: {
  storeId: string;
  kpi: BusinessCcKpiSummary;
}) {
  const { t, language } = useI18n();
  const oc = kpi.orderStatusCounts;
  const sc = kpi.commissionCounts;

  return (
    <div className="space-y-4">
      <p className="sam-text-helper text-sam-muted">{t("admin_biz_kpi_hint")}</p>

      <dl className="grid gap-2 sam-text-body sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_orders_in_progress")}</dt>
          <dd className="font-medium">{kpi.inProgressOrderCount}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_order_status")}</dt>
          <dd className="sam-text-helper">
            {t("admin_biz_order_status_counts", {
              pending: oc.pending,
              inProgress: oc.inProgress,
              completed: oc.completed,
              cancelled: oc.cancelled,
              refundRequested: oc.refundRequested,
            })}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_sold_out")}</dt>
          <dd className="font-medium">
            {kpi.soldOutProductCount}
            <span className="ml-1 sam-text-helper font-normal text-sam-muted">
              / {kpi.productCount}
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_settlement_status")}</dt>
          <dd className="sam-text-helper">
            {t("admin_biz_ops_settle_counts", {
              c: String(sc.charged),
              o: String(sc.outstanding),
              r: String(sc.reviewRequired),
            })}
          </dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_reports")}</dt>
          <dd className="font-medium">{kpi.openReportCount}</dd>
        </div>
        <div>
          <dt className="text-sam-muted">{t("admin_biz_kpi_reviews")}</dt>
          <dd className="font-medium">
            {kpi.reviewCount}
            <span className="ml-1 sam-text-helper font-normal text-sam-muted">
              ({t("admin_biz_kpi_reviews_hidden")}: {kpi.hiddenReviewCount})
            </span>
          </dd>
        </div>
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-ui-rect border border-sam-border-soft bg-sam-app p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="sam-text-helper font-medium text-sam-fg">
              {t("admin_biz_kpi_recent_orders")}
            </p>
            <Link href={businessCcOrdersByStoreHref(storeId)} className="text-signature hover:underline sam-text-helper">
              {t("admin_biz_cta_orders_by_store")}
            </Link>
          </div>
          {kpi.recentOrders.length === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_biz_kpi_empty")}</p>
          ) : (
            <ul className="space-y-1.5">
              {kpi.recentOrders.map((o) => (
                <li key={o.id} className="flex flex-wrap justify-between gap-2 sam-text-helper">
                  <span className="font-mono text-sam-fg">{o.orderNo || formatAdminShortId(o.id)}</span>
                  <span className="text-sam-muted">
                    {processStatusLabel(o.orderStatus, "delivery", "owner_badge", language)}
                  </span>
                  <span className="text-sam-fg">{formatMoneyPhp(o.paymentAmount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-ui-rect border border-sam-border-soft bg-sam-app p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="sam-text-helper font-medium text-sam-fg">
              {t("admin_biz_kpi_recent_settlements")}
            </p>
            <Link href={businessCcSettlementsHref(storeId)} className="text-signature hover:underline sam-text-helper">
              {t("admin_biz_cta_settlements")}
            </Link>
          </div>
          {kpi.recentCommissions.length === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_biz_kpi_empty")}</p>
          ) : (
            <ul className="space-y-1.5">
              {kpi.recentCommissions.map((s) => (
                <li key={s.id} className="flex flex-wrap justify-between gap-2 sam-text-helper">
                  <AdminTechId id={s.orderId} />
                  <span className="text-sam-muted">{s.adjustmentStatus === "review_required" ? t("admin_biz_ops_settle_needs_check") : s.feeOutstandingMinor > 0 ? t("admin_biz_ops_settle_held") : t("admin_biz_ops_settle_ok")}</span>
                  {/* S1 — 부과 = 원래 부과, 환급·미납 취소 뒤 = 순수수료 (다를 때만 함께 표시) */}
                  <span className="text-sam-fg">
                    {t("fee_relief_charged_fee")}{" "}
                    {formatFinanceAmount({ wallet: "CASH", amount: s.feeChargedMinor ?? s.feeDueMinor, isMinor: true })}
                    {s.feeChargedMinor != null && s.feeChargedMinor !== s.feeDueMinor ? (
                      <span className="ml-1 text-sam-muted">
                        · {t("stores_net_commission_2")}{" "}
                        {formatFinanceAmount({ wallet: "CASH", amount: s.feeDueMinor, isMinor: true })}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href={businessCcProductsHref(storeId)} className={linkBtnClass}>
          {t("admin_biz_cta_products")}
        </Link>
        <Link href={businessCcReportsHref(storeId)} className={linkBtnClass}>
          {t("admin_biz_cta_reports")}
        </Link>
        <Link href={businessCcReviewsHref(storeId)} className={linkBtnClass}>
          {t("admin_biz_cta_reviews")}
        </Link>
      </div>
    </div>
  );
}

const linkBtnClass =
  "inline-flex rounded border border-sam-border bg-sam-app px-3 py-2 sam-text-helper font-medium text-sam-fg hover:bg-sam-surface-muted";

export type AdminBusinessCcLinkSection =
  | "products"
  | "orders"
  | "points"
  | "settlement"
  | "reviews"
  | "all";

/** DEF-56 — 탭마다 그 탭에 맞는 링크만 (READY/PARTIAL 같은 내부 표기 없음). */
export function AdminBusinessCcLinks({
  storeId,
  ownerUserId,
  storeName,
  slug,
  stats,
  section = "all",
}: {
  storeId: string;
  ownerUserId: string;
  storeName: string;
  slug: string;
  stats: { productCount: number; reviewCount: number };
  section?: AdminBusinessCcLinkSection;
}) {
  const { t } = useI18n();
  /** 어드민 감사 2단계 PM4 — 감사 기록은 최고관리자만 열 수 있어, 열 수 없는 관리자에게는 링크를 숨긴다 */
  const canOpenAuditLogs = useCanOpenAdminRoute("/admin/audit-logs");
  type L = { href: string; label: string; note?: string };
  const products: L[] = [
    {
      href: businessCcProductsHref(storeId),
      label: t("admin_biz_cta_products"),
      note: t("admin_biz_count_pieces", { n: stats.productCount }),
    },
    { href: businessCcTaxonomyHref(), label: t("admin_biz_cta_taxonomy") },
  ];
  const orders: L[] = [
    { href: businessCcOrdersByStoreHref(storeId), label: t("admin_biz_cta_orders_by_store") },
    { href: businessCcStoreOrdersHref(storeId), label: t("admin_biz_cta_orders_all") },
    { href: businessCcCancellationsHref(storeId), label: t("admin_biz_cta_cancellations") },
    { href: businessCcRefundsHref(storeId), label: t("admin_biz_cta_refunds") },
    { href: businessCcInquiriesHref(storeId), label: t("admin_biz_store_inquiries") },
  ];
  const points: L[] = [
    { href: businessCcPointsHref(storeId), label: t("admin_biz_coin_transactions") },
    { href: businessCcCashTransactionsHref(storeId), label: t("admin_biz_cash_transactions") },
    { href: businessCcCashChargesHref(), label: t("admin_biz_cash_top_up_requests") },
    { href: businessCcAdvertisingHref(storeId), label: t("admin_biz_store_ads") },
    // 감사 v2 매장-6: 이 매장 쿠폰 (쿠폰 화면 `store_id` 거름)
    { href: businessCcCouponsHref(storeId), label: t("admin_dipick_v2_store_cta_coupons") },
  ];
  const settlement: L[] = [
    { href: businessCcSettlementsHref(storeId), label: t("admin_biz_cta_settlements") },
    { href: businessCcFinancialStatementHref(storeId), label: t("admin_biz_store_finance") },
    { href: businessCcFeePoliciesHref(), label: t("admin_biz_cta_fee") },
  ];
  const reviews: L[] = [
    {
      href: businessCcReviewsHref(storeId),
      label: t("admin_biz_cta_reviews"),
      note: t("admin_count_items", { n: stats.reviewCount }),
    },
    { href: businessCcReportsHref(storeId), label: t("admin_biz_cta_reports") },
  ];
  const common: L[] = [
    ...(canOpenAuditLogs ? [{ href: businessCcAuditHref(storeId), label: t("admin_biz_cta_audit") }] : []),
    { href: businessCcOwnerMemberHref(ownerUserId), label: t("admin_biz_cta_owner") },
    { href: businessCcDeliveryDistanceHref(), label: t("admin_biz_cta_delivery_distance") },
    { href: businessCcEntryReviewHref(storeName || slug), label: t("admin_biz_cta_entry_review") },
  ];
  if (slug.trim()) {
    common.push({ href: businessCcPublicStoreHref(slug), label: t("admin_biz_cta_public") });
  }
  const links: L[] =
    section === "products"
      ? products
      : section === "orders"
        ? orders
        : section === "points"
          ? points
          : section === "settlement"
            ? settlement
            : section === "reviews"
              ? reviews
              : [...orders, ...settlement, ...products, ...reviews, ...points, ...common];

  return (
    <div className="space-y-3">
      <p className="sam-text-helper text-sam-muted">
        {t("admin_biz_opens_the_owning_screen_filtered_to")}
      </p>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <Link key={`${l.href}:${l.label}`} href={l.href} className={linkBtnClass}>
            {l.label}
            {l.note ? (
              <span className="ml-1 text-[12px] font-normal text-sam-muted">{l.note}</span>
            ) : null}
          </Link>
        ))}
      </div>
    </div>
  );
}

function feeScopeLabel(scope: string, ko: boolean): string {
  const map: Record<string, MessageKey> = {
    store: "admin_biz_fee_scope_store",
    topic: "admin_biz_fee_scope_topic",
    category: "admin_biz_fee_scope_category",
    default: "admin_biz_fee_scope_default",
    missing_policy: "admin_biz_fee_scope_missing_policy",
  };
  const hit = map[scope];
  return hit ? translateBy(ko ? "ko" : "en", hit) : scope;
}

export function overrideModeLabel(mode: string, ko: boolean): string {
  if (mode === "inherit") return translateBy(ko ? "ko" : "en", "admin_biz_follow_global_policy");
  if (mode === "enabled") return translateBy(ko ? "ko" : "en", "admin_biz_allowed");
  if (mode === "disabled") return translateBy(ko ? "ko" : "en", "admin_biz_blocked");
  return mode;
}

function policySourceLabel(source: string, ko: boolean): string {
  const map: Record<string, MessageKey> = {
    off: "admin_biz_policy_source_off",
    global: "admin_biz_policy_source_global",
    store: "admin_biz_policy_source_store",
    store_disabled: "admin_biz_policy_source_store_disabled",
  };
  const hit = map[source];
  return hit ? translateBy(ko ? "ko" : "en", hit) : source;
}

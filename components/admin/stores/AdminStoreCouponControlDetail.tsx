"use client";

import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminCard } from "@/components/admin/AdminCard";
import type { CouponCampaignOpsView } from "@/lib/stores/load-coupon-campaign-ops-bundle";
import { couponControlActionsForLifecycle, type CouponControlCampaignView } from "@/lib/stores/admin-coupon-control-realized";
import { buildAdminPromotionCreateHref } from "@/lib/stores/coupon-offer-promotion-deeplink";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import {
  adminCouponAuditActionMessageKey,
  adminCouponFundingMessageKey,
  adminCouponInstanceStatusMessageKey,
  adminCouponLifecycleMessageKey,
  adminCouponSettlementMessageKey,
  adminCouponTargetMessageKey,
  formatAdminCouponDay,
  humanAdminOrderNo,
  humanAdminStoreName,
  looksLikeRawOperatorToken,
} from "@/lib/stores/admin-coupon-control-view";
import { processStatusLabel } from "@/lib/stores/store-order-process-model";
import { formatMoneyPhp } from "@/lib/utils/format";

/** Date-aware lifecycle states keep the owner status key (upcoming / ended by window); others use the shared coupon labels. */
const DATE_AWARE_LIFECYCLE = new Set(["active", "approved", "scheduled"]);

function benefitText(row: CouponControlCampaignView): string {
  if (row.discount_type === "percent") return `${row.discount_value}%`;
  return formatMoneyPhp(row.discount_value);
}

export function AdminStoreCouponControlDetail({
  campaign,
  onAct,
  actError,
  canWrite = true,
}: {
  campaign: (CouponControlCampaignView & Partial<CouponCampaignOpsView>) | null;
  onAct: (id: string, action: string, reason?: string | null) => Promise<void>;
  actError: string | null;
  /** 쓰기 권한(business) — 없으면 처리 버튼을 막는다 */
  canWrite?: boolean;
}) {
  const { t, language, safeT } = useI18n();
  const ko = language !== "en";
  const [busy, setBusy] = useState<string | null>(null);
  /** 받은 쿠폰 쪽 넘김 (플랫폼 감사 v3 시안 §4) */
  const [instPage, setInstPage] = useState(1);
  const [instSize, setInstSize] = useState<AdminListPageSize>(20);

  if (!campaign) {
    return (
      <AdminCard titleKey="store_coupon_admin_role_detail">
        <p className="text-sm text-sam-muted" data-admin-coupon-pane="detail">
          {t("store_coupon_admin_pane_detail_pending")}
        </p>
      </AdminCard>
    );
  }

  const storeLabel =
    humanAdminStoreName(campaign.store_name) ??
    safeT("store_coupon_wallet_store_fallback");
  const titleRaw = String(campaign.title ?? "").trim();
  const title =
    titleRaw && !looksLikeRawOperatorToken(titleRaw) ? titleRaw : t("store_coupon_field_title");
  const period = [formatAdminCouponDay(campaign.start_at), formatAdminCouponDay(campaign.end_at)]
    .filter(Boolean)
    .join(" – ");
  const targetKey = adminCouponTargetMessageKey(campaign.first_order_scope);
  const issued = campaign.issued_count;
  const remaining =
    campaign.issue_limit != null ? Math.max(0, campaign.issue_limit - campaign.issued_count) : null;
  const usageRate =
    campaign.issued_count > 0
      ? `${Math.round((campaign.redeemed_count / campaign.issued_count) * 100)}%`
      : "—";
  const actions = couponControlActionsForLifecycle(campaign.lifecycle_state);
  const lifecycle = String(campaign.lifecycle_state ?? "").trim().toLowerCase();
  const sharedStatus = adminStatusLabel("coupon", lifecycle, ko);
  const statusText =
    sharedStatus.known && !DATE_AWARE_LIFECYCLE.has(lifecycle)
      ? sharedStatus.label
      : t(adminCouponLifecycleMessageKey(campaign.lifecycle_state, campaign.start_at, campaign.end_at, campaign.is_active));
  /** L3 retype target — coupon title (operator-visible), falling back to the first coupon number. */
  const retypeTarget =
    (titleRaw && !looksLikeRawOperatorToken(titleRaw) ? titleRaw : "") ||
    ("instances" in campaign && campaign.instances?.find((i) => i.coupon_number)?.coupon_number) ||
    title;

  const runAction = async (action: "approve" | "reject" | "pause" | "resume" | "revoke") => {
    if (busy) return;
    const c =
      action === "reject"
        ? await confirmAdminAction({
            level: adminActionLevel("reject"),
            ko,
            title: t("admin_stores_reject_coupon", { title }),
            description: t("admin_stores_reason_is_sent_to_store_and"),
            confirmLabel: adminCta("reject", ko),
            destructive: true,
            reasonPlaceholder: t("admin_stores_prompt_reject_reason"),
          })
        : action === "revoke"
          ? await confirmAdminAction({
              level: adminActionLevel("forceCancel"),
              ko,
              title: t("admin_stores_force_revoke_coupon", { title }),
              description: t("admin_stores_issued_coupons_can_no_longer_be"),
              confirmLabel: t("admin_stores_force_revoke"),
              destructive: true,
              retypeValue: retypeTarget,
              reasonPlaceholder: t("admin_stores_revoke_reason"),
            })
          : action === "approve"
            ? await confirmAdminAction({
                level: adminActionLevel("approve"),
                ko,
                title: t("admin_stores_approve_coupon", { title }),
                description: t("admin_stores_reason_is_recorded"),
                confirmLabel: t("admin_stores_approve"),
                reasonPlaceholder: t("admin_stores_approval_reason"),
              })
            : await confirmAdminAction({
                level: adminActionLevel(action === "pause" ? "hold" : "resume"),
                ko,
                title:
                  action === "pause"
                    ? t("admin_stores_pause_coupon", { title })
                    : t("admin_stores_resume_coupon", { title }),
                // 어드민 감사 PR1 · 결정 5: 일시중지는 새 발급만 멈춘다 — 이미 받은 쿠폰은 결제에 쓸 수 있다
                // (resolve-store-coupon-checkout-discount `heldUsableEntitlement`)
                description:
                  action === "pause" ? t("admin_s5a_coupon_pause_desc") : t("admin_s5a_coupon_resume_desc"),
                confirmLabel: action === "pause" ? t("admin_stores_pause") : t("admin_stores_resume"),
              });
    if (!c.ok) return;
    setBusy(action);
    try {
      await onAct(campaign.id, action, c.reason);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-admin-coupon-pane="detail" data-admin-coupon-detail="1">
      <AdminCard titleKey="store_coupon_admin_section_basic">
        <p className="min-w-0 break-words text-base font-semibold text-sam-fg">{title}</p>
        <p className="mt-1 min-w-0 break-words text-sm text-sam-fg">{storeLabel}</p>
        <p className="mt-2 text-sm text-sam-fg">
          {benefitText(campaign)}
          {campaign.min_order_amount != null
            ? ` · ${t("store_coupon_min_order")} ${formatMoneyPhp(campaign.min_order_amount)}`
            : ""}
        </p>
        <p className="mt-1 text-sm text-sam-muted">
          {t(adminCouponFundingMessageKey(campaign.funding_mode))}
          {" · "}
          {statusText}
        </p>
        {period ? (
          <p className="mt-1 text-sm text-sam-muted">
            {t("store_coupon_issue_window")} {period}
            {campaign.usage_end_at
              ? ` · ${t("store_coupon_usage_window")} ${formatAdminCouponDay(campaign.usage_end_at)}`
              : ""}
          </p>
        ) : null}
        {targetKey ? <p className="mt-1 text-sm text-sam-muted">{t(targetKey)}</p> : null}
        {"issuer" in campaign && campaign.issuer ? (
          <p className="mt-1 text-sm text-sam-muted">{t(campaign.issuer.roleKey)}</p>
        ) : null}
        {"purpose" in campaign && campaign.purpose ? (
          <p className="mt-1 text-sm text-sam-muted">{t(campaign.purpose.purposeKey)}</p>
        ) : null}
      </AdminCard>

      <AdminCard titleKey="store_coupon_admin_section_issue_use">
        <p className="text-sm text-sam-fg">
          {t("store_coupon_owner_issued", { count: issued })}
          {campaign.issue_limit != null ? ` / ${campaign.issue_limit}` : ""}
          {remaining != null ? ` · ${remaining}` : ""}
        </p>
        <p className="mt-1 text-sm text-sam-muted">
          {t("store_coupon_owner_used", { count: campaign.redeemed_count })} ·{" "}
          {t("store_coupon_owner_usage_rate", { rate: usageRate })}
        </p>
        {"active_held_count" in campaign && campaign.active_held_count != null ? (
          <p className="mt-1 text-sm text-sam-muted">
            {t("store_coupon_owner_held_active")}: {campaign.active_held_count}
          </p>
        ) : null}
        {"issued_reconciliation" in campaign && campaign.issued_reconciliation && !campaign.issued_reconciliation.consistent ? (
          <p className="mt-1 text-sm text-sam-danger">{t("store_coupon_data_inconsistency")}</p>
        ) : null}
      </AdminCard>

      <AdminCard titleKey="store_coupon_admin_section_cost">
        {campaign.funding_mode === "SHARED_FUNDED" && campaign.policy_store_share != null ? (
          <p className="text-sm text-sam-muted">
            {t("store_coupon_admin_policy_share", { amount: formatMoneyPhp(campaign.policy_store_share) })}
          </p>
        ) : null}
        <p className="text-sm text-sam-muted">
          {t("store_coupon_admin_budget_label")}{" "}
          {campaign.spend_budget_php != null ? formatMoneyPhp(campaign.spend_budget_php) : "—"}
          {" · "}
          {t("store_coupon_admin_reserved_label")} {formatMoneyPhp(campaign.reserved_spend_php)}
        </p>
        <p className="mt-2 text-sm text-sam-fg">
          {t("store_coupon_admin_realized_discount", {
            amount: formatMoneyPhp(campaign.realized.customer_discount),
          })}
        </p>
        <p className="text-sm text-sam-fg">
          {t("store_coupon_admin_realized_store", {
            amount: formatMoneyPhp(campaign.realized.store_funded),
          })}
        </p>
        <p className="text-sm text-sam-fg">
          {t("store_coupon_admin_realized_platform", {
            amount: formatMoneyPhp(campaign.realized.platform_funded),
          })}
        </p>
        {"order_sales_php" in campaign && campaign.order_sales_php != null ? (
          <p className="mt-2 text-sm text-sam-fg" data-admin-coupon-gmv="1">
            {t("store_coupon_ops_gmv")}: {formatMoneyPhp(campaign.order_sales_php)}
          </p>
        ) : null}
        {"cost_ratio" in campaign ? (
          campaign.cost_ratio != null ? (
            <p className="text-sm text-sam-fg" data-admin-coupon-roi="1">
              {t("store_coupon_owner_roi_ratio")}: {campaign.cost_ratio.toFixed(2)}
            </p>
          ) : (
            <p className="text-sm text-sam-muted">{t("store_coupon_owner_roi_no_store_cost")}</p>
          )
        ) : null}
      </AdminCard>

      {"instances" in campaign && campaign.instances && campaign.instances.length > 0 ? (
        <AdminCard titleKey="store_coupon_admin_section_instances">
          <ul className="space-y-2">
            {campaign.instances.slice((instPage - 1) * instSize, instPage * instSize).map((inst) => (
              <li key={inst.entitlement_id} className="rounded-ui-rect bg-sam-app px-3 py-2 text-sm">
                <p className="font-medium text-sam-fg">
                  {t("store_coupon_number_label")}: {inst.coupon_number ?? t("store_coupon_number_legacy")}
                </p>
                <p className="mt-1 text-xs text-sam-muted">
                  {t("store_coupon_instance_status")}: {t(adminCouponInstanceStatusMessageKey(inst.status))}
                  {inst.buyer_label ? ` · ${t("store_coupon_instance_buyer")}: ${inst.buyer_label}` : ""}
                  {inst.order_no ? ` · ${inst.order_no}` : ""}
                </p>
              </li>
            ))}
          </ul>
          <AdminPagination
            ko={ko}
            page={instPage}
            size={instSize}
            total={campaign.instances.length}
            onPageChange={setInstPage}
            onSizeChange={(next) => {
              setInstSize(next);
              setInstPage(1);
            }}
          />
        </AdminCard>
      ) : null}

      <AdminCard titleKey="store_coupon_admin_section_orders">
        {campaign.orders.length === 0 ? (
          <p className="text-sm text-sam-muted">{t("store_coupon_admin_no_orders")}</p>
        ) : (
          <ul className="space-y-2">
            {campaign.orders.map((o) => {
              const orderLabel =
                humanAdminOrderNo(o.order_no, o.order_id) ??
                safeT("store_coupon_admin_unnamed_order");
              const statusRaw = o.order_status
                ? processStatusLabel(
                    o.order_status,
                    o.fulfillment_type || "local_delivery",
                    "owner_badge",
                    language
                  )
                : "";
              const statusLabel = statusRaw && !looksLikeRawOperatorToken(statusRaw) ? statusRaw : "";
              const settleKey = adminCouponSettlementMessageKey(o.settlement_status);
              return (
                <li key={o.order_id} className="rounded-ui-rect bg-sam-app px-3 py-2">
                  <p className="min-w-0 break-words font-medium text-sam-fg">{orderLabel}</p>
                  <p className="mt-1 text-sm text-sam-muted">
                    {statusLabel ? `${statusLabel} · ` : ""}
                    {formatMoneyPhp(o.discount_amount)} · {t("store_coupon_funding_store")}{" "}
                    {formatMoneyPhp(o.store_funded_amount)} · {t("store_coupon_funding_platform")}{" "}
                    {formatMoneyPhp(o.platform_funded_amount)}
                    {o.net_settlement_amount != null
                      ? ` · ${t("store_coupon_admin_settlement", {
                          amount: formatMoneyPhp(o.net_settlement_amount),
                        })}`
                      : ""}
                    {settleKey ? ` · ${t(settleKey)}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </AdminCard>

      <AdminCard titleKey="store_coupon_admin_section_audit">
        {campaign.audits.length === 0 ? (
          <p className="text-sm text-sam-muted">—</p>
        ) : (
          <ul className="space-y-2 text-sm text-sam-muted">
            {campaign.audits.map((a, i) => {
              const actor =
                humanAdminStoreName(a.actor_label) ??
                safeT("store_coupon_admin_actor_fallback");
              return (
                <li key={`${a.created_at}-${i}`} className="min-w-0 break-words">
                  {formatAdminCouponDay(a.created_at)} · {actor} · {t(adminCouponAuditActionMessageKey(a.action))}
                  {a.reason && !looksLikeRawOperatorToken(a.reason) ? ` · ${a.reason}` : ""}
                </li>
              );
            })}
          </ul>
        )}
      </AdminCard>

      <AdminCard titleKey="store_coupon_admin_section_ops">
        {actError ? (
          <p className="mb-2 text-sm text-sam-danger" role="alert">
            {actError}
          </p>
        ) : null}
        {actions.pause ? <p className="mb-2 text-sm text-sam-muted">{t("store_coupon_admin_pause_hint")}</p> : null}
        <div className="flex min-w-0 flex-wrap gap-2">
          {actions.approve ? (
            <AdminGuardedButton guardPath="/admin/store-coupon-control" variant="primary" disabled={!canWrite || busy !== null} aria-busy={busy === "approve"} onClick={() => void runAction("approve")}>
              {adminCta("approve", ko)}
            </AdminGuardedButton>
          ) : null}
          {actions.reject ? (
            <AdminGuardedButton guardPath="/admin/store-coupon-control" variant="secondary" disabled={!canWrite || busy !== null} aria-busy={busy === "reject"} onClick={() => void runAction("reject")}>
              {adminCta("reject", ko)}
            </AdminGuardedButton>
          ) : null}
          {actions.pause ? (
            <AdminGuardedButton guardPath="/admin/store-coupon-control" variant="secondary" disabled={!canWrite || busy !== null} aria-busy={busy === "pause"} onClick={() => void runAction("pause")}>
              {t("store_coupon_owner_pause")}
            </AdminGuardedButton>
          ) : null}
          {actions.resume ? (
            <AdminGuardedButton guardPath="/admin/store-coupon-control" variant="secondary" disabled={!canWrite || busy !== null} aria-busy={busy === "resume"} onClick={() => void runAction("resume")}>
              {t("store_coupon_owner_resume")}
            </AdminGuardedButton>
          ) : null}
          <AdminActionLink
            variant="secondary"
            href={buildAdminPromotionCreateHref({
              storeId: campaign.store_id,
              offerId: campaign.id,
              offerTitle: title,
              ko,
            })}
            data-admin-coupon-promo-cta="1"
          >
            {t("store_coupon_admin_promo_cta")}
          </AdminActionLink>
        </div>
        <p className="mt-2 text-xs text-sam-muted">{t("store_coupon_admin_promo_hint")}</p>
        {actions.revoke ? (
          <div className="mt-3 space-y-2 rounded-ui-rect border border-sam-border-soft p-3">
            <p className="text-sm text-sam-muted">
              {t("admin_stores_force_revoke_asks_for_reason_and")}
            </p>
            <AdminGuardedButton guardPath="/admin/store-coupon-control" variant="danger" disabled={!canWrite || busy !== null} aria-busy={busy === "revoke"} onClick={() => void runAction("revoke")}>
              {t("admin_stores_force_revoke")}
            </AdminGuardedButton>
          </div>
        ) : null}
      </AdminCard>
    </div>
  );
}

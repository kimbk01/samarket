"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  AdApplication,
  AdApplicationLog,
  AdApplicationStatus,
  AdPaymentMethod,
  AdPaymentStatus,
  AdPlacement,
  AdTargetType,
} from "@/lib/types/ad-application";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { AdminAdActionPanel } from "./AdminAdActionPanel";
import { AdminAdLogList } from "./AdminAdLogList";

const TARGET_KEYS = {
  product: "admin_ads_target_product",
  shop: "admin_ads_target_shop",
  banner: "admin_ads_target_banner",
} as const satisfies Record<AdTargetType, MessageKey>;

const PLACEMENT_KEYS = {
  home_top: "admin_ads_placement_home_top",
  home_middle: "admin_ads_placement_home_middle",
  search_top: "admin_ads_placement_search_top",
  product_detail: "admin_ads_placement_product_detail",
  shop_featured: "admin_ads_placement_shop_featured",
} as const satisfies Record<AdPlacement, MessageKey>;

const APP_STATUS_KEYS = {
  pending: "admin_ads_app_status_pending",
  waiting_payment: "admin_ads_app_status_waiting_payment",
  approved: "admin_ads_app_status_approved",
  rejected: "admin_ads_app_status_rejected",
  active: "admin_ads_app_status_active",
  expired: "admin_ads_app_status_expired",
  cancelled: "admin_ads_app_status_cancelled",
} as const satisfies Record<AdApplicationStatus, MessageKey>;

const PAYMENT_STATUS_KEYS = {
  unpaid: "admin_ads_payment_status_unpaid",
  waiting_confirm: "admin_ads_payment_status_waiting_confirm",
  paid: "admin_ads_payment_status_paid",
  refunded: "admin_ads_payment_status_refunded",
} as const satisfies Record<AdPaymentStatus, MessageKey>;

const PAYMENT_METHOD_KEYS = {
  bank_transfer: "admin_ads_payment_method_bank_transfer",
  gcash: "admin_ads_payment_method_gcash",
  manual_confirm: "admin_ads_payment_method_manual_confirm",
} as const satisfies Record<AdPaymentMethod, MessageKey>;

interface AdminAdApplicationDetailPageProps {
  applicationId: string;
}

export function AdminAdApplicationDetailPage({
  applicationId,
}: AdminAdApplicationDetailPageProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [application, setApplication] = useState<AdApplication | null>(null);
  const [logs, setLogs] = useState<AdApplicationLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string | null; httpStatus?: number } | null>(null);
  const [memoInput, setMemoInput] = useState("");
  const [memoBusy, setMemoBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/ad-applications/${applicationId}`, { cache: "no-store" });
      if (!res.ok) {
        setApplication(null);
        setLogs([]);
        if (res.status !== 404) {
          const e = (await res.json().catch(() => ({}))) as { error?: string };
          setLoadError({ code: e.error ?? null, httpStatus: res.status });
        }
        return;
      }
      const j = (await res.json()) as { application?: AdApplication; logs?: AdApplicationLog[] };
      setApplication(j.application ?? null);
      setLogs(j.logs ?? []);
    } catch {
      setApplication(null);
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <AdminLoadingState ko={ko} label={t("common_loading")} />;
  }

  if (loadError) {
    return <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.httpStatus} onRetry={() => void load()} />;
  }

  if (!application) {
    return <AdminEmptyState ko={ko} message={t("admin_ads_application_not_found")} />;
  }

  const handleSaveMemo = async () => {
    if (memoBusy) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_ads_save_admin_memo"),
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    setMemoBusy(true);
    try {
      const res = await fetch(`/api/admin/ad-applications/${applicationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_memo", adminMemo: memoInput }),
      });
      const j = (await res.json()) as { ok?: boolean };
      if (res.ok && j.ok) {
        setMemoInput("");
        await load();
      }
    } finally {
      setMemoBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader
        titleKey="admin_page_ad_application_detail"
        backHref="/admin/advertising/approvals"
      />
      <AdminAdActionPanel application={application} onActionSuccess={load} />
      <AdminCard titleKey="admin_ads_card_application_info">
        <dl className="grid gap-2 sam-text-body">
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_target")}</dt>
            <dd>
              {t(TARGET_KEYS[application.targetType])} · {application.targetTitle || t("community_no_title")}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_placement")}</dt>
            <dd>{t(PLACEMENT_KEYS[application.placement])}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_plan_duration_amount")}</dt>
            <dd>
              {application.planName} · {t("admin_ads_duration_days", { days: application.durationDays })} ·{" "}
              {formatAdminPhp(application.totalPrice)}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_payment_method")}</dt>
            <dd>{t(PAYMENT_METHOD_KEYS[application.paymentMethod])}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_payment_status")}</dt>
            <dd>{t(PAYMENT_STATUS_KEYS[application.paymentStatus])}</dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_application_status")}</dt>
            <dd>
              <span
                className={`inline-block rounded px-2 py-0.5 sam-text-helper font-medium ${
                  application.applicationStatus === "active"
                    ? "bg-signature/10 text-signature"
                    : application.applicationStatus === "rejected"
                      ? "bg-sam-danger-soft text-sam-danger"
                      : "bg-sam-surface-muted text-sam-fg"
                }`}
              >
                {t(APP_STATUS_KEYS[application.applicationStatus])}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_applicant")}</dt>
            <dd>
              {application.applicantNickname} ({application.applicantUserId})
            </dd>
          </div>
          {(application.startAt || application.endAt) && (
            <div>
              <dt className="text-sam-muted">{t("admin_ads_label_exposure_period")}</dt>
              <dd className="sam-text-body-secondary text-sam-muted">
                {application.startAt && formatAdminManilaDateTime(application.startAt)}
                {" ~ "}
                {application.endAt && formatAdminManilaDateTime(application.endAt)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sam-muted">{t("admin_ads_label_applied_at")}</dt>
            <dd className="sam-text-body-secondary text-sam-muted">
              {formatAdminManilaDateTime(application.createdAt)}
            </dd>
          </div>
          {application.applicantMemo && (
            <div>
              <dt className="text-sam-muted">{t("admin_ads_label_applicant_memo")}</dt>
              <dd className="whitespace-pre-wrap text-sam-fg">{application.applicantMemo}</dd>
            </div>
          )}
        </dl>
      </AdminCard>
      <AdminCard titleKey="admin_ads_card_admin_memo">
        <div className="flex gap-2">
          <input
            type="text"
            value={memoInput}
            onChange={(e) => setMemoInput(e.target.value)}
            placeholder={t("admin_ads_memo_placeholder")}
            className="flex-1 rounded border border-sam-border px-3 py-2 sam-text-body"
          />
          <AdminActionButton
            variant="secondary"
            disabled={memoBusy}
            onClick={() => void handleSaveMemo()}
          >
            {t("common_save")}
          </AdminActionButton>
        </div>
        {application.adminMemo && (
          <p className="mt-2 sam-text-body-secondary text-sam-muted">{application.adminMemo}</p>
        )}
      </AdminCard>
      <AdminCard titleKey="admin_ads_card_change_log">
        <AdminAdLogList logs={logs} />
      </AdminCard>
    </div>
  );
}

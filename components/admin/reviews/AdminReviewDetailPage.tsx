"use client";


import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useCallback, useState, useEffect } from "react";
import type { AdminReviewView } from "@/lib/admin-reviews/map-transaction-review-to-admin";
import { tradeReviewTypeLabelKey } from "@/lib/admin/trade-admin/trade-deal-flow-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { fetchAdminTransactionReviewOne } from "@/lib/admin-reviews/fetch-admin-transaction-reviews";
import { formatAdminReviewTagKeys } from "@/lib/admin-reviews/admin-review-utils";
import { REVIEW_ROLE_KEYS } from "@/components/admin/i18n/admin-review-label-keys";
import { AdminReviewFetchError } from "@/lib/admin-reviews/fetch-admin-transaction-reviews";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminReviewStatusBadge } from "./AdminReviewStatusBadge";
import { AdminReviewActionPanel } from "./AdminReviewActionPanel";
import { AdminReviewModerationLogList } from "./AdminReviewModerationLogList";
import { adminReviewChatHref, adminReviewProductHref } from "@/lib/admin-reviews/admin-review-links";
import type { AdminTransactionReviewLog } from "@/lib/admin-reviews/admin-transaction-review-logs";
import Link from "next/link";

interface AdminReviewDetailPageProps {
  reviewId: string;
}

export function AdminReviewDetailPage({ reviewId }: AdminReviewDetailPageProps) {
  const { t } = useI18n();
  const [review, setReview] = useState<AdminReviewView | null>(null);
  const [logs, setLogs] = useState<AdminTransactionReviewLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshDetail = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchAdminTransactionReviewOne(reviewId);
      setReview(data.review);
      setLogs(data.logs);
    } catch (err) {
      setReview(null);
      if (err instanceof AdminReviewFetchError) {
        if (err.status === 401) setLoadError(t("common_login_required"));
        else if (err.status === 403) setLoadError(t("admin_api_err_forbidden"));
        else setLoadError(t("common_error"));
      } else {
        setLoadError(t("common_error"));
      }
    } finally {
      setLoading(false);
    }
  }, [reviewId, t]);

  useEffect(() => {
    refreshDetail();
  }, [refreshDetail]);

  if (loading && !review) {
    return (
      <div className="py-8 text-center sam-text-body text-sam-muted">
        {t("common_loading")}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="py-8 text-center sam-text-body text-sam-warning">
        {loadError}
      </div>
    );
  }

  if (!review) {
    return (
      <div className="py-8 text-center sam-text-body text-sam-muted">
        {t("admin_api_err_not_found")}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_review_k6bcc08b0" backHref="/admin/reviews" />

      <AdminCard titleKey="admin_review_kdd766933">
        <div className="space-y-2 sam-text-body">
          <p className="font-semibold text-sam-fg">{review.productTitle}</p>
          <p className="text-sam-muted">{t("admin_review_tx_id")}: {review.transactionId}</p>
          <AdminReviewStatusBadge status={review.reviewStatus} className="mt-1" />
          <p className="text-sam-muted">
            {t("admin_review_public_label")}:{" "}
            {t(tradeReviewTypeLabelKey(review.publicReviewType ?? "normal") ?? "admin_trade_flow_review_normal")} ·{" "}
            {t("admin_review_role_label")}{" "}
            {t(REVIEW_ROLE_KEYS[review.role])}
          </p>
          {review.isAnonymousNegative ? (
            <p className="sam-text-body-secondary text-sam-muted">{t("admin_review_k9713b481")}</p>
          ) : null}
          {(review.positiveTagKeys?.length || review.negativeTagKeys?.length || review.privateTags?.length) && (
            <div className="space-y-1 text-sam-muted">
              {!!review.positiveTagKeys?.length && (
                <p>{t("admin_review_positive_tags")}: {formatAdminReviewTagKeys(t, review.role, review.positiveTagKeys)}</p>
              )}
              {!!review.negativeTagKeys?.length && (
                <p>{t("admin_review_negative_tags")}: {formatAdminReviewTagKeys(t, review.role, review.negativeTagKeys)}</p>
              )}
              {!!review.privateTags?.length && (
                <p>{t("admin_review_legacy_tags")}: {review.privateTags.join(", ")}</p>
              )}
            </div>
          )}
          <p className="flex flex-wrap gap-3 sam-text-body-secondary text-signature">
            <Link href={adminReviewProductHref(review, `/admin/reviews/${encodeURIComponent(review.id)}`)} className="hover:underline">
              {t("admin_trade_v2_c_review_action_post")}
            </Link>
            {review.transactionId ? (
              <Link href={adminReviewChatHref(review, `/admin/reviews/${encodeURIComponent(review.id)}`)} className="hover:underline">
                {t("admin_review_open_chat")}
              </Link>
            ) : null}
          </p>
          <p className="whitespace-pre-wrap text-sam-fg">{review.comment || "—"}</p>
          <p className="sam-text-body-secondary text-sam-muted">
            {t("admin_review_created_at")}: {formatAdminManilaDateTime(review.createdAt)}
          </p>
        </div>
      </AdminCard>

      <AdminCard titleKey="admin_review_kb2119cce">
        <dl className="grid gap-2 sam-text-body">
          <div>
            <dt className="text-sam-muted">{t("admin_review_k0be45e6f")}</dt>
            <dd>
              {review.reviewerWithdrawn ? t("admin_trade_v2_c_withdrawn_member") : review.reviewerNickname || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-sam-muted">{t("admin_review_k4ae32adf")}</dt>
            <dd>
              {review.targetWithdrawn ? t("admin_trade_v2_c_withdrawn_member") : review.targetNickname || "—"}
            </dd>
          </div>
        </dl>
      </AdminCard>

      <AdminCard titleKey="admin_review_admin_3">
        <AdminReviewActionPanel review={review} onActionSuccess={refreshDetail} />
      </AdminCard>

      <AdminCard titleKey="admin_review_k5c775cd8">
        <AdminReviewModerationLogList logs={logs} />
      </AdminCard>
    </div>
  );
}

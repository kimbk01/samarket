"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { ReviewStatus } from "@/lib/types/review";
import type { MessageKey } from "@/lib/i18n/messages";
import { REVIEW_STATUS_KEYS } from "@/components/admin/i18n/admin-review-label-keys";

/** 재감사 v2 V-1: 목록과 같은 이름 — 노출 / 관리자 숨김 */
const LABEL_KEYS: Record<ReviewStatus, MessageKey> = {
  visible: "admin_trade_v2_c_review_status_visible",
  hidden: "admin_trade_v2_c_review_status_hidden",
  reported: REVIEW_STATUS_KEYS.reported,
};

const CLASSES: Record<ReviewStatus, string> = {
  visible: "bg-sam-success-soft text-sam-success",
  hidden: "bg-sam-surface-muted text-sam-fg",
  reported: "bg-sam-warning-soft text-sam-warning",
};

interface AdminReviewStatusBadgeProps {
  status: ReviewStatus;
  className?: string;
}

export function AdminReviewStatusBadge({
  status,
  className = "",
}: AdminReviewStatusBadgeProps) {
  const { t } = useI18n();
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 sam-text-helper font-medium ${CLASSES[status]} ${className}`}
    >
      {t(LABEL_KEYS[status])}
    </span>
  );
}

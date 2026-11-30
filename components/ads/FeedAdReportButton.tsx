"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ReportActionSheet } from "@/components/reports/ReportActionSheet";
import { DibayToast } from "@/components/ui/dibay-overlay";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { useRequireAuthAction } from "@/hooks/use-require-auth-action";
import { DIBAY_TOAST_MS } from "@/lib/ui/dibay-overlay-contract";

/**
 * 피드 광고 신고 — 기존 신고 원장(`reports`, target_type `feed_ad`) · 관리자 신고 큐에서 처리.
 * D-17: 누르는 영역 44px(줄 높이는 음수 여백으로 그대로) · `preview` = 어드민 미리보기(같은 모양 · 누르지 않음).
 */
export const FEED_AD_REPORT_BUTTON_CLASS =
  "-my-3 ml-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-1 sam-text-helper text-sam-muted";

/** 라운지 배너 카드(그림 위 오른쪽 위) — 그림 위에서도 읽히게 흰 글자 · 누르는 영역 44px 유지 */
export const FEED_AD_REPORT_BUTTON_OVERLAY_CLASS =
  "-my-3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-1 text-[12px] font-medium text-white";

export function FeedAdReportButton({
  campaignId,
  preview = false,
  overlay = false,
}: {
  campaignId: string;
  preview?: boolean;
  /** 라운지 배너 카드 그림 위 표시 */
  overlay?: boolean;
}) {
  const buttonClass = overlay ? FEED_AD_REPORT_BUTTON_OVERLAY_CLASS : FEED_AD_REPORT_BUTTON_CLASS;
  const { t } = useI18n();
  const requireAction = useRequireAuthAction();
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), DIBAY_TOAST_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  if (preview) {
    return (
      <span aria-hidden className={buttonClass} data-feed-ad-report="" data-feed-ad-report-preview="">
        {t("common_report")}
      </span>
    );
  }
  if (!campaignId) return null;

  const onPress = async () => {
    if (!getCurrentUser()?.id) {
      await requireAction("community_report", () => setOpen(true));
      return;
    }
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void onPress()}
        className={buttonClass}
        data-feed-ad-report=""
      >
        {t("common_report")}
      </button>
      {open ? (
        <ReportActionSheet
          targetType="feed_ad"
          targetId={campaignId}
          targetUserId=""
          onClose={() => setOpen(false)}
          onSuccess={() => {
            setOpen(false);
            setToast(t("community_report_submitted"));
          }}
        />
      ) : null}
      {toast ? <DibayToast message={toast} tone="success" /> : null}
    </>
  );
}

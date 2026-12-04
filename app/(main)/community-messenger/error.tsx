"use client";

import { NetworkDeviceHint } from "@/components/net/NetworkDeviceHint";
import { useEffect } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { onSegmentErrorShown, retrySegmentError } from "@/lib/next/segment-error-recovery.client";

export default function CommunityMessengerError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    console.error("[community-messenger]", error);
    /** 조각 실패 처리·기록 — 통화 화면·통화 중이면 새로 받지 않는다(설계 app-resume-nav-flicker 2-5) */
    onSegmentErrorShown(error, "messenger_error");
  }, [error]);

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-4 py-8 text-center">
      <p className="text-base font-medium text-sam-text-primary">{t("app_error_messenger_title")}</p>
      <p className="max-w-sm text-sm text-sam-text-secondary">{t("app_error_messenger_subtitle")}</p>
      <NetworkDeviceHint className="max-w-sm text-sm font-medium text-sam-text-primary" />
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          className="rounded-ui-rect bg-sam-primary px-4 py-2 text-sm font-medium text-sam-text-on-primary"
          onClick={() => retrySegmentError(error, reset)}
        >
          {t("common_retry")}
        </button>
        <Link
          href="/philife"
          className="rounded-ui-rect border border-sam-border-default px-4 py-2 text-sm text-sam-text-primary"
        >
          {t("app_error_go_home_short")}
        </Link>
      </div>
    </div>
  );
}

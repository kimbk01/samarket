"use client";

/**
 * 광고 범위판 잠금 표시 한 줄 (시안 `info-share-admin-mockup-2026-12-01.html` §4-7 「정보 공유」 잠금 칩) —
 * 이 화면은 한 도메인으로 고정돼 바꿀 수 없음을 밝힌다. 고정 인자가 없는 공통 화면에는 그리지 않는다.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

const LOCK_KEY: Readonly<Record<AdsConsoleLockedDomain, MessageKey>> = {
  community: "admin_info_share_ads_lock_community",
  trade: "admin_ads_scope_lock_trade",
  delivery: "admin_ads_scope_lock_delivery",
};

export function AdsConsoleDomainLockNote({ domain }: { domain: AdsConsoleLockedDomain }) {
  const { t } = useI18n();
  return (
    <p
      className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg"
      data-ads-console-domain-lock={domain}
    >
      <span className="rounded-full bg-sam-primary-soft px-2 py-0.5 text-[12px] font-semibold text-sam-primary">
        {t("admin_info_share_ads_lock_badge")}
      </span>
      <span>{t(LOCK_KEY[domain])}</span>
    </p>
  );
}

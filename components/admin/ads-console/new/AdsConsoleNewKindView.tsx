"use client";

/**
 * 광고 등록 › 종류별 화면 (설계 plan.html v3 §4) — 같은 머리(「광고 등록 · 종류」) + 같은 단계 안내 + 기존 만들기 화면.
 * 엔진은 다시 만들지 않는다: 각 종류의 기존 만들기 컴포넌트를 그대로 넣는다 (안쪽 제목 줄만 숨김 — 머리가 하나만 보이게).
 */
import { Suspense, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminLoadingFallback } from "@/components/admin/AdminLoadingFallback";
import { AdminFeedAdCreatePage } from "@/components/admin/ads/AdminFeedAdCreatePage";
import { AdminAdsDirectPopupCreateView } from "@/components/admin/ads/AdminAdsDirectPopupCreateView";
import { AdminDeliveryAdFirstPartyCreateView } from "@/components/admin/stores/AdminDeliveryAdFirstPartyCreateView";
import { AdminPromotionBannerListClient } from "@/components/admin/platform-promotion/AdminPromotionBannerListClient";
import { AdminBannerCreatePage } from "@/components/admin/banners/AdminBannerCreatePage";
import { LaunchIntroAdminPage } from "@/components/admin/launch-intro/LaunchIntroAdminPage";
import { AdminHomeLayoutPage } from "@/components/admin/home/AdminHomeLayoutPage";
import { type AdsNewKind } from "@/lib/admin/ads-console/c2/new-kinds";
import { C2_NEW_KIND_LABEL } from "@/lib/admin/ads-console/c2/labels";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdsConsoleNewSteps } from "@/components/admin/ads-console/new/AdsConsoleNewSteps";
import { AdsConsolePtrCreate } from "@/components/admin/ads-console/new/AdsConsolePtrCreate";

/** 종류마다 덧붙이는 안내 (기존 화면이 단계 일부를 다른 곳에서 정할 때) */
const KIND_NOTE: Partial<Record<AdsNewKind, MessageKey>> = {
  event_banner: "ads_console_c2_new_event_banner_note",
  home_banner: "ads_console_c2_new_home_banner_note",
  intro: "ads_console_c2_new_intro_note",
};

function engineFor(kind: AdsNewKind): ReactNode {
  switch (kind) {
    case "feed_community":
      return <AdminFeedAdCreatePage lockedDomain="community" entry="ads-direct" />;
    case "feed_trade":
      return <AdminFeedAdCreatePage lockedDomain="trade" entry="ads-direct" />;
    case "delivery_banner":
      return <AdminDeliveryAdFirstPartyCreateView />;
    case "popup":
      return <AdminAdsDirectPopupCreateView />;
    case "ptr":
      return <AdsConsolePtrCreate />;
    case "event_banner":
      return <AdminPromotionBannerListClient />;
    case "my_banner":
      return <AdminBannerCreatePage />;
    case "intro":
      return <LaunchIntroAdminPage />;
    case "home_banner":
      return <AdminHomeLayoutPage />;
  }
}

export function AdsConsoleNewKindView({ kind }: { kind: AdsNewKind }) {
  const { t } = useI18n();
  const note = KIND_NOTE[kind];
  return (
    <div className="space-y-4 p-4" data-ads-console-new-kind-view={kind}>
      <AdminPageHeader
        backHref="/admin/advertising/new"
        title={t("ads_console_c2_new_kind_title", { kind: t(C2_NEW_KIND_LABEL[kind].title) })}
        description={t(C2_NEW_KIND_LABEL[kind].body)}
      />
      <AdsConsoleNewSteps />
      {note ? (
        <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg" data-ads-console-new-note={kind}>
          {t(note)}
        </p>
      ) : null}
      <div className="[&_[data-admin-page-header]]:hidden" data-ads-console-new-engine={kind}>
        <Suspense fallback={<AdminLoadingFallback />}>{engineFor(kind)}</Suspense>
      </div>
    </div>
  );
}

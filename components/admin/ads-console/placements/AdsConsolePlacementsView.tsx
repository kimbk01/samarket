"use client";

/**
 * 광고·배너 › 자리·순서 (설계 plan.html v3 §4 「자리·순서」).
 * 위치별 최대 개수·지금 사용·순서 — 기존 화면·API 그대로:
 * - 마켓 피드(한 자리 최대 3) · DIPICK 4자리(+ 홈 상단 순서 바꾸기) · 팝업 화면별 = `AdminAdsPlacementManagementView`
 *   (`/api/admin/advertising/placement-inventory` · `reorder-hero-banners`)
 * - 정보공유 전체/주제 상한 수정 + 화면별 무작위 미리보기 = `AdminLoungeAdSlotsPage` (`/api/admin/feed-ads/lounge-slots`)
 * - 당겨서 새로고침(화면별 우선순위) · 인트로 순서 · 홈 배너 순서 = 각 기존 편집 화면으로 이동
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminTabs, resolveAdminTabValue, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminAdsPlacementManagementView } from "@/components/admin/ads/AdminAdsPlacementManagementView";
import { AdminLoungeAdSlotsPage } from "@/components/admin/ads/AdminLoungeAdSlotsPage";
import type { MessageKey } from "@/lib/i18n/messages";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";

const ORDER_CARDS: ReadonlyArray<{ id: string; title: MessageKey; body: MessageKey; href: string }> = [
  {
    id: "ptr",
    title: "ads_console_group_ptr",
    body: "ads_console_c2_placements_ptr_body",
    // 옛 목록 주소(/admin/ptr-reveal-ads)는 넘김 페이지 — 우선순위는 광고마다 「자세히 편집」(/admin/ptr-reveal-ads/[id])에서 고친다
    href: "/admin/advertising/ads?group=ptr",
  },
  {
    id: "intro",
    title: "ads_console_group_intro",
    body: "ads_console_c2_placements_intro_body",
    href: "/admin/platform-promotion/intro",
  },
  {
    id: "home_banner",
    title: "ads_console_group_home_banner",
    body: "ads_console_c2_placements_home_banner_body",
    href: "/admin/menus/home-layout",
  },
];

export function AdsConsolePlacementsView() {
  return (
    <Suspense fallback={null}>
      <PlacementsInner />
    </Suspense>
  );
}

function PlacementsInner() {
  const { t } = useI18n();
  const sp = useSearchParams();
  const tabs: AdminTabItem[] = [
    { id: "board", label: t("ads_console_c2_placements_tab_board") },
    { id: "community", label: t("ads_console_c2_placements_tab_community") },
    { id: "order", label: t("ads_console_c2_placements_tab_order") },
  ];
  const tab = resolveAdminTabValue(sp?.get("tab"), tabs, "board");
  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-placements="1">
      <AdminPageHeader titleKey="ads_console_c2_placements_title" descriptionKey="ads_console_c2_placements_desc" />
      <AdminTabs tabs={tabs} ariaLabel={t("ads_console_c2_placements_title")} defaultValue="board" resetParams={["page", "domain"]} />
      {tab === "board" ? (
        <div className="[&_[data-admin-ads-placements]>header]:hidden" data-ads-console-placements-panel="board">
          <AdminAdsPlacementManagementView />
        </div>
      ) : tab === "community" ? (
        <div className="[&_[data-admin-page-header]]:hidden" data-ads-console-placements-panel="community">
          <AdminLoungeAdSlotsPage />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-3" data-ads-console-placements-panel="order">
          {ORDER_CARDS.map((c) => (
            <section key={c.id} className="rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-ads-console-order-card={c.id}>
              <h2 className="text-[16px] font-semibold text-sam-fg">{t(c.title)}</h2>
              <p className="mt-1 text-[13px] text-sam-muted">{t(c.body)}</p>
              <AdminActionLink href={c.href} size="sm" variant="secondary" className="mt-3">
                {t("ads_console_c2_placements_open")}
              </AdminActionLink>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

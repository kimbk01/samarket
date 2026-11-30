"use client";

/**
 * 광고·배너 › 충전 승인 (설계 plan.html v3 §4 「충전 승인」) — 회원 포인트 충전 · 매장 Cash 충전 승인을 한 화면 두 탭으로.
 * 처리는 기존 화면·API 그대로 (`AdminPointChargeListPage` · `AdminDeliveryAdCashChargeQueuePage`). 제목은 이 화면 하나로 통일 —
 * 안쪽 화면 제목 줄은 숨긴다. 권한은 각 화면·API 가 그대로 막는다 (포인트 = point · Cash = business).
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminTabs, resolveAdminTabValue, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminPointChargeListPage } from "@/components/admin/points/AdminPointChargeListPage";
import { AdminDeliveryAdCashChargeQueuePage } from "@/components/admin/stores/AdminDeliveryAdCashChargeQueuePage";

/** 탭 쿼리 키 — 안쪽 목록이 쓰는 `status`·`page`·`q` 와 겹치지 않게 */
const TAB_PARAM = "charge";

export function AdsConsoleChargesView() {
  return (
    <Suspense fallback={null}>
      <ChargesInner />
    </Suspense>
  );
}

function ChargesInner() {
  const { t } = useI18n();
  const sp = useSearchParams();
  const tabs: AdminTabItem[] = [
    { id: "point", label: t("ads_console_c2_charges_tab_point") },
    { id: "cash", label: t("ads_console_c2_charges_tab_cash") },
  ];
  const tab = resolveAdminTabValue(sp?.get(TAB_PARAM), tabs, "point");
  return (
    <div className="space-y-4 p-4" data-ads-console-charges="1">
      <AdminPageHeader titleKey="ads_console_c2_charges_title" descriptionKey="ads_console_c2_charges_desc" />
      <AdminTabs
        tabs={tabs}
        param={TAB_PARAM}
        ariaLabel={t("ads_console_c2_charges_title")}
        defaultValue="point"
        resetParams={["page", "status", "q", "storeId", "store_id"]}
      />
      <div className="[&_[data-admin-page-header]]:hidden [&_h1]:hidden" data-ads-console-charges-panel={tab}>
        {tab === "cash" ? <AdminDeliveryAdCashChargeQueuePage /> : <AdminPointChargeListPage />}
      </div>
    </div>
  );
}

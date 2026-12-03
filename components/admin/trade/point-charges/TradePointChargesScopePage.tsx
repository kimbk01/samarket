"use client";

/**
 * 마켓 › 포인트 › 충전 신청 (범위판 · 어드민 감사 6단계 G11 · 설계 §1-3 「충전 신청 — 정보 공유와 같은 부품」).
 * 정보 공유 범위판(`CommunityPointChargesScopePage`)과 같은 부품(`AdsConsoleChargesView` pointScope)·같은 API —
 * 마켓 상위노출 시트에서 시작한 충전(`point_charge_requests.service_domain = 'trade'`)만 보이고 처리한다 (`scope=trade`).
 * 권한 = 원본 충전 승인과 같은 point 키 (범위판이라고 넓어지지 않음).
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdsConsoleChargesView } from "@/components/admin/ads-console/charges/AdsConsoleChargesView";

export const TRADE_POINT_CHARGES_HREF = "/admin/trade/point-charges";

export function TradePointChargesScopePage() {
  const { t } = useI18n();
  return (
    <div data-trade-point-charges-scope="1">
      <AdsConsoleChargesView
        pointScope={{
          titleKey: "admin_menu_community_point_charges",
          descriptionKey: "admin_info_share_ads_charges_desc",
          detailHrefBase: TRADE_POINT_CHARGES_HREF,
          serviceScope: "trade",
          notice: (
            <p
              className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg"
              data-trade-point-charges-scope-notice="1"
            >
              {t("admin_ads_scope_charges_notice_trade")}
            </p>
          ),
        }}
      />
    </div>
  );
}

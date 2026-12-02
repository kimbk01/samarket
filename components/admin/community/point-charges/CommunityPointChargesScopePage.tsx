"use client";

/**
 * 정보 공유 › 포인트 › 충전 신청 (범위판 · 설계 v2 §5-2 · 시안 §4-10).
 * 원본 = 광고·배너 › 충전 승인(`/admin/advertising/charges`, `AdsConsoleChargesView`) — 같은 부품·같은 API, 회원 포인트로 고정(`pointScope`).
 * - 매장 Cash 탭은 그리지 않는다. 상태 탭 = 처리 대기·승인·반려·보류, 행 버튼 = 보류 · 반려 · 입금 확인 후 승인, CSV 내보내기.
 * - 상세 링크 = `/admin/community/point-charges/[id]` (같은 상세 부품).
 * - 충전 신청에 서비스 구분 칸이 없어 정보 공유 회원 것만 골라낼 수 없다 — 안내 한 줄 (DB 승인 필요, 새 원장·복사 없음).
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdsConsoleChargesView } from "@/components/admin/ads-console/charges/AdsConsoleChargesView";

export const COMMUNITY_POINT_CHARGES_HREF = "/admin/community/point-charges";

export function CommunityPointChargesScopePage() {
  const { t } = useI18n();
  return (
    <div data-community-point-charges-scope="1">
      <AdsConsoleChargesView
        pointScope={{
          titleKey: "admin_menu_community_point_charges",
          descriptionKey: "admin_info_share_ads_charges_desc",
          detailHrefBase: COMMUNITY_POINT_CHARGES_HREF,
          notice: (
            <p
              className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg"
              data-community-point-charges-scope-notice="1"
            >
              {t("admin_info_share_scope_charge_gap")}
            </p>
          ),
        }}
      />
    </div>
  );
}

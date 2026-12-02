"use client";

/**
 * 정보 공유 › 포인트 › 충전 신청 (범위판 · 설계 v2 §5-2 · 시안 §4-10).
 * 원본 = 광고·배너 › 충전 승인(`/admin/advertising/charges`, `AdsConsoleChargesView`) — 같은 부품·같은 API, 회원 포인트로 고정(`pointScope`).
 * - 매장 Cash 탭은 그리지 않는다. 상태 탭 = 처리 대기·승인·반려·보류, 행 버튼 = 보류 · 반려 · 입금 확인 후 승인, CSV 내보내기.
 * - 상세 링크 = `/admin/community/point-charges/[id]` (같은 상세 부품).
 * - 정보 공유 5단계 B: 목록·검색·건수·CSV·처리 모두 `scope=community` — 정보 공유 상위노출 시트에서 시작한 충전
 *   (`point_charge_requests.service_domain = 'community'`)만. 그 전 신청(기록 없음)은 공통 충전 화면에만 있다 — 안내 한 줄.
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
          serviceScope: "community",
          notice: (
            <p
              className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg"
              data-community-point-charges-scope-notice="1"
            >
              {t("admin_info_share_scope_m_charge_scope_notice")}
            </p>
          ),
        }}
      />
    </div>
  );
}

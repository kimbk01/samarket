/**
 * 정보 공유 어드민 범위판 문구 (A) — 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §5-2·§5-4 (Owner 2026-12-02 「계획안 시안대로 구현」).
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeAMessages = {
  ko: {
    admin_info_share_ads_not_in_scope: "이 화면 서비스의 광고가 아닙니다. 이 화면에서는 볼 수 없습니다.",
    admin_info_share_ads_charges_desc: "회원이 신청한 포인트 충전을 입금 확인 후 승인하거나 반려·보류합니다.",
    admin_info_share_ads_charges_csv_paid: "입금 금액(₱)",
    admin_info_share_ads_charges_csv_id: "신청 번호",
    admin_info_share_ads_charges_done_hold: "보류했습니다.",
  },
  en: {
    admin_info_share_ads_not_in_scope: "This ad isn't in this service, so it can't be shown here.",
    admin_info_share_ads_charges_desc: "Approve member point top-ups after checking payment, or reject or hold them.",
    admin_info_share_ads_charges_csv_paid: "Paid (₱)",
    admin_info_share_ads_charges_csv_id: "Request ID",
    admin_info_share_ads_charges_done_hold: "Put on hold.",
  },
} as const;

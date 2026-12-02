/**
 * 정보 공유 어드민 범위판 문구 (D) — 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C13 · §4-5 E3·E8·E10·E11 · §5-4
 * (기간 필터·탭 건수·CSV 내보내기·모임 신고 행 상세·권한 로딩). ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeDMessages = {
  ko: {
    admin_info_share_csv_col_balance: "잔액",
    admin_info_share_csv_col_reporters: "신고자 수",
    admin_info_share_csv_col_latest_report: "최근 신고(PHT)",
    admin_info_share_restrict_q_capped: "기간과 닉네임 검색을 함께 쓰면 닉네임이 맞는 회원 앞 {n}명만 찾습니다. 닉네임을 더 자세히 넣어 주세요.",
    admin_info_share_moim_review_reason: "관리자 검토 시작",
    admin_info_share_moim_review_started: "검토를 시작했어요",
  },
  en: {
    admin_info_share_csv_col_balance: "Balance",
    admin_info_share_csv_col_reporters: "Reporters",
    admin_info_share_csv_col_latest_report: "Latest report (PHT)",
    admin_info_share_restrict_q_capped: "With dates set, name search checks only the first {n} matching members. Type a more exact name.",
    admin_info_share_moim_review_reason: "Review started by admin",
    admin_info_share_moim_review_started: "Review started",
  },
} as const;

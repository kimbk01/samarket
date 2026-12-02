/**
 * 정보 공유 어드민 5단계 B 문구 — 문의·충전·원장 서비스 구분 칸 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D4·D6 · §6 5행).
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeMMessages = {
  ko: {
    // 충전 신청 범위판 안내 (시안 §4-10) — 서비스 구분 칸으로 거른 뒤의 정확한 범위
    admin_info_share_scope_m_charge_scope_notice:
      "정보 공유 상위노출 화면에서 시작한 충전만 보여 줍니다. 그 전에 들어온 충전(시작한 곳 기록 없음)은 공통 충전 승인 화면에 있습니다.",
    // 범위판에서 범위 밖 건을 처리하려 할 때 (서버 403 out_of_scope)
    admin_info_share_scope_m_err_out_of_scope: "정보 공유 건이 아니라서 여기서 보거나 처리할 수 없습니다.",
  },
  en: {
    admin_info_share_scope_m_charge_scope_notice:
      "Shows only top-ups started from a FEED boost. Older top-ups (no record of where they started) are on the main top-up approval page.",
    admin_info_share_scope_m_err_out_of_scope: "This isn't a FEED item, so you can't view or handle it here.",
  },
} as const;

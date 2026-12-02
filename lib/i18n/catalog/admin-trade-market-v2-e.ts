/**
 * 어드민 마켓 v2 — 구현 후 추가 감사 문구 묶음 E (2026-12-02 Owner 「남은 결함 추가 감사해서 진행」).
 * 대시보드 신고 3탭 링크(F2) · 지우기만 가능한 칸(F4) · 지역 일치(F5) · 운영 기록 조치 이름(F6).
 * 감사 docs/audit/admin-trade-market-followup-2026-12-02.md §6. Spread into runtime MESSAGES + MessageKey only.
 */
export const adminTradeMarketV2EMessages = {
  ko: {
    /* F2 대시보드 거래 신고 카드 — 거래 신고 화면 3탭 */
    admin_trade_v2_e_dash_scope_post: "거래글 {n}",
    admin_trade_v2_e_dash_scope_user: "회원 {n}",
    admin_trade_v2_e_dash_scope_chat: "거래 채팅 {n}",
    admin_trade_v2_e_dash_scope_chat_no_period: "거래 채팅 {n} (목록은 전체 기간)",
    /* F4 지우기만 가능한 칸 */
    admin_trade_v2_e_clear_only_title: "그 밖의 저장 정보",
    admin_trade_v2_e_clear_only_hint: "고객 글쓰기에서만 고칠 수 있는 칸입니다. 관리자는 지울 수만 있습니다.",
    admin_trade_v2_e_clear_only_clear: "지우기",
    admin_trade_v2_e_clear_only_undo: "지우기 취소",
    admin_trade_v2_e_key_seeker_start_date: "근무 시작 가능 날짜",
    admin_trade_v2_e_key_hire_time_negotiable: "근무 시간 협의",
    admin_trade_v2_e_key_hire_pay_negotiable: "급여 협의",
    admin_trade_v2_e_key_hire_work_days_discuss: "근무 요일 협의",
    admin_trade_v2_e_key_hire_gender: "성별",
    admin_trade_v2_e_key_hire_age_note: "나이",
    /* F5 지역 일치 */
    admin_trade_v2_e_location_mismatch: "고른 동네와 시·군이 다릅니다. 동네를 다시 고르거나 맞는 시·군을 고르세요.",
    /* F6 운영 기록 조치 이름 */
    admin_trade_v2_e_audit_review_delete_by_revert: "거래 되돌리기로 후기 삭제",
    admin_trade_v2_e_audit_stage_inquiry: "판매 단계 정정 · 판매중",
    admin_trade_v2_e_audit_stage_reserved: "판매 단계 정정 · 예약중",
    admin_trade_v2_e_audit_stage_completed: "판매 단계 정정 · 거래완료",
  },
  en: {
    admin_trade_v2_e_dash_scope_post: "Posts {n}",
    admin_trade_v2_e_dash_scope_user: "Members {n}",
    admin_trade_v2_e_dash_scope_chat: "Trade chats {n}",
    admin_trade_v2_e_dash_scope_chat_no_period: "Trade chats {n} (list shows all dates)",
    admin_trade_v2_e_clear_only_title: "Other saved info",
    admin_trade_v2_e_clear_only_hint: "Only the seller can edit these. Admins can only clear them.",
    admin_trade_v2_e_clear_only_clear: "Clear",
    admin_trade_v2_e_clear_only_undo: "Undo clear",
    admin_trade_v2_e_key_seeker_start_date: "Start date",
    admin_trade_v2_e_key_hire_time_negotiable: "Hours negotiable",
    admin_trade_v2_e_key_hire_pay_negotiable: "Pay negotiable",
    admin_trade_v2_e_key_hire_work_days_discuss: "Work days negotiable",
    admin_trade_v2_e_key_hire_gender: "Gender",
    admin_trade_v2_e_key_hire_age_note: "Age",
    admin_trade_v2_e_location_mismatch: "The area and city don't match. Pick the area again or pick its city.",
    admin_trade_v2_e_audit_review_delete_by_revert: "Review deleted by deal undo",
    admin_trade_v2_e_audit_stage_inquiry: "Sale stage fixed · Selling",
    admin_trade_v2_e_audit_stage_reserved: "Sale stage fixed · Reserved",
    admin_trade_v2_e_audit_stage_completed: "Sale stage fixed · Sold",
  },
} as const;

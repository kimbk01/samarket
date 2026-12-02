/**
 * 어드민 마켓 최종 감사 문구 — 묶음 F: 게시물·상세·판매 단계·운영 기록 (최종 감사 W1).
 * 설계 docs/audit/admin-trade-market-final-audit-2026-12-02.md. Spread into runtime MESSAGES + MessageKey only.
 */
export const adminTradeMarketV2FMessages = {
  ko: {
    /* D13 · E7 게시물 탭 — 이름 = 세는 기준 */
    admin_trade_f_tab_selling_visible: "판매중 (노출 중)",
    admin_trade_f_tab_sold_all: "거래완료(전체)",
    admin_trade_f_tab_no_topic: "주제 없음",
    /* M1 거래완료 구매자 거름 */
    admin_trade_f_buyer_dispute: "분쟁",
    /* D12 주제 변경 */
    admin_trade_f_topic_notice:
      "글마다 수정 기록이 남고 판매자에게 알림이 갑니다. 새 주제에 없는 칸 값은 지워지고, 거래 종류(물품·일자리)도 새 주제에 맞춰집니다.",
    admin_trade_f_topic_change_notice: "주제를 바꾸면 새 주제에 없는 칸 값은 지워지고, 거래 종류(물품·일자리)도 새 주제에 맞춰집니다.",
    /* M4 예약중 정정 — 예약 구매자 */
    admin_trade_f_reserved_buyer_field: "예약 구매자",
    admin_trade_f_reserved_buyer_keep: "지금 예약 구매자 유지",
    /* D19 판매 취소 · D11 강제 완료 안내 (실제 동작대로) */
    admin_trade_f_cancel_notice_hide:
      "글을 판매중으로 되돌리고 관리자 숨김으로 바꿉니다. 구매자와의 거래 채팅 진행 상태는 바뀌지 않습니다.",
    admin_trade_f_cancel_notice: "글을 판매중으로 되돌립니다. 구매자와의 거래 채팅 진행 상태는 바뀌지 않습니다.",
    admin_trade_f_force_notice:
      "판매자 완료 절차 없이 거래완료로 바꿉니다. 완료 시각은 지금 처리한 시각으로 기록되고, 판매자 완료 기록은 만들지 않습니다.",
    /* E2 수정 칸 이름 */
    admin_trade_f_field_pay_type: "급여 종류",
    admin_trade_f_field_pay_amount: "급여",
    admin_trade_f_field_trade_type: "거래 종류",
    /* D10 운영 기록 — 회원 탈퇴 자동 숨김 */
    admin_trade_f_audit_act_member_withdraw_hide: "판매자 탈퇴로 거래글 숨김",
    admin_trade_f_audit_reason_member_withdraw: "판매자 탈퇴",
    /* D17 · E5 오류 */
    admin_trade_f_err_invalid_buyer: "이 회원은 구매자로 정할 수 없습니다. 판매자 본인이거나 탈퇴한 회원입니다.",
    admin_trade_f_err_buyer_id: "구매자를 목록에서 다시 골라 주세요.",
    admin_trade_f_err_no_buyer: "이 글에는 거래 채팅 구매자가 없어 구매자를 정할 수 없습니다.",
    admin_trade_f_err_multi_buyer: "구매자 후보가 {n}명입니다. 구매자를 골라 주세요.",
    admin_trade_f_err_invalid_status: "판매 단계 정정에서는 판매중·예약중·거래완료만 고를 수 있습니다. 숨김·삭제는 노출 조치에서 하세요.",
    admin_trade_f_err_invalid_input: "입력한 값의 형식이 맞지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.",
    admin_trade_f_err_invalid_price: "가격은 0 이상 숫자로 입력해 주세요.",
  },
  en: {
    admin_trade_f_tab_selling_visible: "Selling (shown)",
    admin_trade_f_tab_sold_all: "Sold (all)",
    admin_trade_f_tab_no_topic: "No topic",
    admin_trade_f_buyer_dispute: "Dispute",
    admin_trade_f_topic_notice:
      "Each post keeps an edit record and the seller is notified. Fields the new topic doesn't have are cleared, and the type (item or job) follows the new topic.",
    admin_trade_f_topic_change_notice: "Fields the new topic doesn't have are cleared, and the type (item or job) follows the new topic.",
    admin_trade_f_reserved_buyer_field: "Reserved buyer",
    admin_trade_f_reserved_buyer_keep: "Keep current reserved buyer",
    admin_trade_f_cancel_notice_hide: "Sets the post back to selling and hides it. Trade chats with buyers stay as they are.",
    admin_trade_f_cancel_notice: "Sets the post back to selling. Trade chats with buyers stay as they are.",
    admin_trade_f_force_notice:
      "Marks the post as sold without the seller's steps. The sold time is set to now. No seller completion record is made.",
    admin_trade_f_field_pay_type: "Pay type",
    admin_trade_f_field_pay_amount: "Pay",
    admin_trade_f_field_trade_type: "Type",
    admin_trade_f_audit_act_member_withdraw_hide: "Post hidden: seller left",
    admin_trade_f_audit_reason_member_withdraw: "Seller left",
    admin_trade_f_err_invalid_buyer: "This member can't be the buyer. They are the seller or have left.",
    admin_trade_f_err_buyer_id: "Pick the buyer from the list again.",
    admin_trade_f_err_no_buyer: "This post has no buyers in trade chats, so no buyer can be set.",
    admin_trade_f_err_multi_buyer: "There are {n} possible buyers. Pick one.",
    admin_trade_f_err_invalid_status: "Sale stage can only be selling, reserved, or sold. Use hide or delete for visibility.",
    admin_trade_f_err_invalid_input: "Some values are not valid. Refresh and try again.",
    admin_trade_f_err_invalid_price: "Enter a price of 0 or more.",
  },
} as const;

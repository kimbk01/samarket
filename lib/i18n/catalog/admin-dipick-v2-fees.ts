/** 어드민 — DIPICK 어드민 감사 v2 남은 결함 (fees) · Owner 「남은 결함 진행」 2026-12-02 */
export const adminDipickV2FeesMessages = {
  ko: {
    // 정산-2 · 고객지원 정산 참조 → 그 매장·주문 원장
    admin_dipick_v2_support_settlement_ref_missing: "참조한 정산 기록을 찾을 수 없습니다.",
    admin_dipick_v2_support_settlement_ref_open_ledger: "수수료 내역 전체 보기",
    // 정산-3 · 상황판 탭 (DB 키 settlements = 환불 요청)
    admin_dipick_v2_ops_tab_refund_requests: "환불 요청",
    // 정산-6 · 재무 수수료/미납 → DIPICK 기준 화면
    admin_dipick_v2_fin_outstanding_canonical_note: "수수료 미납 처리는 DIPICK 「수수료 내역·검토」에서 합니다.",
    admin_dipick_v2_fin_open_dipick_unpaid_stores: "매장별 미납 보기",
    admin_dipick_v2_fin_open_dipick_unpaid_orders: "미납 주문 보기",
    admin_dipick_v2_fin_row_store_commission: "이 매장 수수료 내역",
    // 연동-1 · 배달 하단 메뉴
    // 연동-3 · 주문 기본값
    admin_dipick_v2_commerce_desc: "저장한 값이 기본값보다 우선합니다. 「기본값으로 되돌리기」로 기본값을 씁니다.",
    admin_dipick_v2_commerce_alert_sound_where: "주문 채팅 알림음은 알림음 화면에서 정합니다:",
    // 재감사 C-9 · 화면 설명
    admin_dipick_v2_fee_policies_desc: "매장 주문 수수료율을 업종·매장별로 정합니다. 기간을 정한 무료·감면은 「수수료 무료·감면」 메뉴에서 정합니다.",
    admin_dipick_v2_fee_reliefs_desc: "기간을 정해 매장 주문 수수료를 무료로 하거나 줄입니다. 진행 중·예정·끝난 감면과 감면 금액을 봅니다.",
    admin_dipick_v2_commerce_popular_title: "인기 메뉴 기준",
    admin_dipick_v2_commerce_popular_desc: "매장 메뉴 화면의 인기 메뉴·사장님 추천 칸에 쓰입니다.",
    admin_dipick_v2_commerce_popular_window_days: "인기 메뉴 기간(일)",
    admin_dipick_v2_commerce_popular_min_qty: "인기 메뉴 최소 주문 수",
    admin_dipick_v2_commerce_popular_top_n: "인기 메뉴 개수",
    admin_dipick_v2_commerce_popular_recommended_max: "사장님 추천 최대 개수",
    admin_dipick_v2_commerce_range_default: "{min}~{max} · 기본 {def}",
    admin_dipick_v2_commerce_popular_invalid: "{label}: {min}~{max} 사이 정수로 입력해 주세요.",
    admin_dipick_v2_commerce_reset_desc: "이 화면에 저장한 값을 모두 지우고 기본값으로 되돌립니다.",
    admin_dipick_v2_commerce_reset_desc_with_legacy:
      "이 화면에 저장한 값을 모두 지우고 기본값으로 되돌립니다. 더 이상 쓰지 않는 옛 값(정산 수수료·지급 예정일)도 함께 지웁니다.",
  },
  en: {
    admin_dipick_v2_support_settlement_ref_missing: "The linked settlement record was not found.",
    admin_dipick_v2_support_settlement_ref_open_ledger: "Open all fee history",
    admin_dipick_v2_ops_tab_refund_requests: "Refund requests",
    admin_dipick_v2_fin_outstanding_canonical_note: "Unpaid fees are handled in DIPICK “Fee history & review”.",
    admin_dipick_v2_fin_open_dipick_unpaid_stores: "Unpaid by store",
    admin_dipick_v2_fin_open_dipick_unpaid_orders: "Unpaid orders",
    admin_dipick_v2_fin_row_store_commission: "This store's fees",
    admin_dipick_v2_commerce_desc: "Saved values take priority over defaults. Use “Revert to defaults” to go back.",
    admin_dipick_v2_commerce_alert_sound_where: "Order chat alert sounds are set on the Sounds page:",
    admin_dipick_v2_fee_policies_desc: "Set store order fee rates by category or store. Time-limited waivers are set in 「Fee waivers & discounts」.",
    admin_dipick_v2_fee_reliefs_desc: "Waive or reduce store order fees for a set period. See active, scheduled and ended waivers and the amounts waived.",
    admin_dipick_v2_commerce_popular_title: "Popular menu rules",
    admin_dipick_v2_commerce_popular_desc: "Used for popular items and owner picks on store menus.",
    admin_dipick_v2_commerce_popular_window_days: "Popular period (days)",
    admin_dipick_v2_commerce_popular_min_qty: "Min orders to be popular",
    admin_dipick_v2_commerce_popular_top_n: "Popular items shown",
    admin_dipick_v2_commerce_popular_recommended_max: "Max owner picks",
    admin_dipick_v2_commerce_range_default: "{min}–{max} · default {def}",
    admin_dipick_v2_commerce_popular_invalid: "{label}: enter a whole number from {min} to {max}.",
    admin_dipick_v2_commerce_reset_desc: "Clears all saved values on this page and goes back to the defaults.",
    admin_dipick_v2_commerce_reset_desc_with_legacy:
      "Clears all saved values on this page and goes back to the defaults. Old unused values (settlement fee, payout days) are cleared too.",
  },
} as const;

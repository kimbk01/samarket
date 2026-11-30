/** 어드민 — 정산 숫자 일치 정리 (수수료 감면 작업 §4-3 S1~S11·I, 2026-11-30) */
export const adminFinanceConsistencyMessages = {
  ko: {
    admin_fin_cons_all_time: "전체 기간",
    admin_fin_cons_outstanding_now: "지금 미납 (기간 무관)",
    admin_fin_cons_fee_due_is_net: "Fee Due = 순수수료 (환급·미납 취소 뒤 금액). 부과 수수료 = 처음 매긴 금액",
    admin_fin_cons_hub_rate_now: "지금 요율",
    admin_fin_cons_hub_rate_relief: "{normal}% → {applied}% 감면 중 ({name} · ~ {end} PHT 조리 시작 주문까지)",
    admin_fin_cons_hub_rate_normal: "정상 요율 {pct}%",
    admin_fin_cons_hub_rate_none: "0% — 업종 요율이 없어 수수료가 없어요 (감면 해당 없음)",
    admin_fin_cons_hub_rate_zero_policy: "0% — 이 매장에 걸린 요율이 0%라 수수료가 없어요 (감면 해당 없음)",
    admin_fin_cons_hub_rate_relief_fixed: "고정 ₱{fixed} → ₱{applied} 감면 중 ({name} · ~ {end} PHT 조리 시작 주문까지)",
    admin_fin_cons_order_time_basis: "주문 시각 기준",
    admin_fin_cons_legacy_reference: "참고 (옛 정산 기록): 요율 {rate} · 수수료 {fee}",
  },
  en: {
    admin_fin_cons_all_time: "All time",
    admin_fin_cons_outstanding_now: "Unpaid now (any date)",
    admin_fin_cons_fee_due_is_net: "Fee Due = net fee (after refunds and canceled unpaid). Fee charged = first amount charged",
    admin_fin_cons_hub_rate_now: "Rate now",
    admin_fin_cons_hub_rate_relief: "{normal}% → {applied}% fee cut ({name} · orders that start cooking by {end} PHT)",
    admin_fin_cons_hub_rate_normal: "Standard rate {pct}%",
    admin_fin_cons_hub_rate_none: "0% — no category rate, so no fee (fee cuts don't apply)",
    admin_fin_cons_hub_rate_zero_policy: "0% — this store's rate is 0%, so no fee (fee cuts don't apply)",
    admin_fin_cons_hub_rate_relief_fixed: "Fixed ₱{fixed} → ₱{applied} fee cut ({name} · orders that start cooking by {end} PHT)",
    admin_fin_cons_order_time_basis: "By order time",
    admin_fin_cons_legacy_reference: "Reference (old settlement record): rate {rate} · fee {fee}",
  },
} as const;

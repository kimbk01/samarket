/**
 * 사장님 광고 화면 — 매장별 Business Cash 잔액 고르기 (클라이언트·서버 공용 · 디픽 감사 2026-12-05 A9).
 * Cash 는 매장 단위 계정이고 결제도 매장별(`loadStoreBusinessCashBalance(sb, storeId)`) → 화면에서 고른 매장 잔액만 보여 준다.
 * 조회 실패 매장 = null (0 으로 바꾸지 않는다 · P0-1).
 */
export type OwnerStoreCashByStoreId = Record<string, number | null>;

export function pickOwnerStoreCashBalanceMinor(
  businessCash: { byStoreId?: OwnerStoreCashByStoreId | null } | null | undefined,
  storeId: string | null | undefined
): number | null {
  const id = String(storeId ?? "").trim();
  if (!id) return null;
  const v = businessCash?.byStoreId?.[id];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

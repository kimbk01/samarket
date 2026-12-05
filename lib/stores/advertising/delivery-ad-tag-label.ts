/**
 * 배달 광고 「광고」 표기 문구 키 — 샘플 매장이면 「샘플 광고」 (마스터 SSOT `dibay-ads-surface-master-ssot.md` §1 표:
 * 「광고」(샘플은 「샘플 광고」) 왼쪽 위). 광고 감사 2026-12-01 계약 충돌 4 — 배달 홈·업종 배너는 이미 이 규칙, 매장 홍보 카드는 늘 「광고」였다 (검색 상단도 같은 규칙 · 2026-12-05 디픽 감사 A4).
 */
export function deliveryAdTagLabelKey(isSampleStore: boolean | null | undefined): "store_insertion_sample_ad" | "store_insertion_sponsored" {
  return isSampleStore === true ? "store_insertion_sample_ad" : "store_insertion_sponsored";
}

/**
 * 어드민 › 상위노출 가격 (Owner 2026-11-03).
 * Spread into runtime MESSAGES + MessageKey only — NOT into adminMessages
 * (adminMessages 는 TS7056 선언 크기 한도 — 선례 `admin-deploy`).
 */
export const adminBoostPricesMessages = {
  ko: {
    admin_boost_prices_on: "사용",
  },
  en: {
    admin_boost_prices_on: "On",
  },
} as const;

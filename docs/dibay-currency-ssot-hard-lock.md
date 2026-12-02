# DIBAY Currency SSOT HARD LOCK

**Status:** CURRENCY SSOT HARD LOCK (CUT 1+)  
**Companion rule:** `.cursor/rules/dibay-currency-ssot-hard-lock.mdc`  
**Visual matrix:** `docs/dibay-currency-visual-surface-matrix.md`  
**Gates:**

```bash
npm run verify:currency-ssot-hard-lock
npm run verify:currency-visual-ssot-contract
```

This document locks **financial authority** and **visual identity** for three canonical currencies.  
It does **not** authorize unbounded financial data migration without bounded CUT gates.

---

## 1. Canonical currencies

| ID | User-facing (en) | User-facing (ko) | Owner |
|---|---|---|---|
| **POINT** | Point | 포인트 | General member |
| **COIN** | Coin | Coin | Store (`store_id`) |
| **CASH** | Cash | Cash (Owner D1 2026-11-27 — 한국어 화면도 영어 표기) | Store (`store_id`) |

**Invariant:** `POINT ≠ COIN ≠ CASH` — separate balance, ledger, writers, readers, UI variants.

---

## 2. Financial authority SSOT

### POINT

| Concern | Authority |
|---|---|
| Balance SSOT | `point_ledger` SUM via `sum_user_point_ledger` |
| Cache | `profiles.points` (project only) |
| Cache write | **ONLY** `project_user_point_balance_from_ledger` (SECURITY DEFINER) / service_role projection path — member/client **MUST NOT** `UPDATE profiles.points` (F-07) |
| Recharge | YES — member charge requests |
| Withdraw | NO |
| Module | `lib/points/user-point-ledger.ts` |

#### POINT fungibility contract (Owner-locked)

Point is **one fungible member asset**. Do **not** split into purchased/reward wallets.

| Concern | Contract |
|---|---|
| Source trace | Required on every credit via `point_ledger.entry_type` + `related_type` (+ related_id) |
| Source examples | `charge` · `reward`/`community_reward` · `admin_credit` · `refund` · promo/ad holds · etc. |
| Gift spend | **ALLOWED** from the full fungible balance (no source gate) — existing product path |
| Reward → Gift → Merchant Coin → Coin withdrawal | **OPEN** economic path; Admin must be able to trace source → spend → gift → order → Coin |
| Forbidden | New PURCHASED_POINT / REWARD_POINT parallel balances |

Code anchors: `lib/currency/currency-ssot-hard-lock.ts` (`POINT_FUNGIBILITY_CONTRACT`).

### CASH ledger row integrity

Every `business_cash_ledger` row:

| Field | Meaning |
|---|---|
| `amount_minor` | Cash **actually moved** (always > 0) |
| `direction` | `credit` \| `debit` |
| `balance_after_minor` | Account balance **after** that mutation |

Invariant: `after = before ± amount_minor` relative to the prior ledger-authorized balance.  
Fee **due** lives on `store_sale_fee_obligations`, never as a second meaning of ledger `amount_minor`.  
**Forbidden:** direct `business_cash_accounts.balance_minor` mutation without a ledgered RPC (QA upserts included).

### COIN

| Concern | Authority |
|---|---|
| Balance | `store_economic_point_accounts.balance` |
| Ledger | `store_economic_point_ledger` |
| Inflows | **Platform-funded coupon only** (Owner D-2 option A, stage 2-B) via `sale_coin:{orderId}` (`credit_coin_from_confirmed_sale` refuses more than the order's `platform_funded_amount`: `coin_mint_exceeds_platform_held`). Gift certificate merchant net is paid on the **gift rail** (admin payout), never as Coin. Buyer `payment_amount` is paid to the store directly and is **never** minted — see `docs/store-commission-cash-settlement-ssot.md` |
| Recharge | **NO** |
| Withdraw | YES — `coin_withdrawal_requests` (store-initiated gift cash-out stays retired; gift money is paid by the admin gift rail payout) |
| Cash conversion | YES — `convert_store_economic_points_to_business_cash` |
| Conversion policy SSOT | `business_cash_conversion_rate_policies` — **rate + minimum + unit + period limits** (F-03) |
| Sale fee | **NO** — fees on Cash ledger only (CUT D) |
| Module | `lib/stores/confirmed-sale-revenue.ts`, `lib/currency/confirmed-sale-coin-writer.ts` |

#### Coin refund / economic unwind (F-05 — implemented contract)

Merchant sale earning is fungible Coin (`SALE_EARN` via `sale_coin:{orderId}`).

| Concern | Contract |
|---|---|
| Refund authority | `reverse_coin_credits_for_order` → order-level Coin `REVERSAL` |
| Idempotency | `coin_reversal:order:{orderId}` — one reversal liability for E(O) |
| Post-conversion refund | **COIN_REVERSAL** (Cash wallet **not** clawed) |
| Post-withdrawal hold/paid refund | **COIN_REVERSAL** (same) |
| Insufficient Coin on refund | **NEGATIVE_COIN_DEBT_ALLOWED** — negative balance = merchant debt / future Coin liability |
| Cash clawback | **NO** |
| Order→conversion provenance | **NOT_REQUIRED** — fungible Coin pool (`ORDER_TO_CONVERSION_PROVENANCE = NONE` by design) |

**Economic invariant:** Refund creates exactly one reversal liability for refundable earning E(O). Asset location (Coin / Cash / withdrawal) does **not** alter the reversal amount. Coin balance need **not** return to zero — it may become negative. Negative Coin must not be UI-clamped to zero as an “error”; it is accounting debt (Admin trace follow-up).

This is **not** a missing Cash-recovery implementation. Do not add Cash clawback, order→conversion provenance, or receivable tables without Owner product re-lock.

Code anchors: `COIN_REFUND_ECONOMIC_UNWIND_CONTRACT` in `lib/currency/currency-ssot-hard-lock.ts`.

### CASH

| Concern | Authority |
|---|---|
| Balance | `business_cash_accounts.balance_minor` |
| Ledger | `business_cash_ledger` |
| Top-up | YES — `business_cash_charge_requests` |
| Sale fee | YES — `SALE_FEE` charged inside the order status UPDATE (trigger `trg_store_orders_commission_lifecycle`) at the first cooking-or-later status; `SALE_FEE_SETTLEMENT` on inflow |
| Outstanding fee | YES — `store_sale_fee_obligations` (Decision #1); NET = balance − outstanding may be negative |
| Fee refund | Admin decision only — `admin_decide_store_commission_adjustment` (approve full/partial, reject), immutable `store_commission_adjustments`; `reverse_sale_fee_for_order` not executable |
| Order gate | `store_cash_order_gate` → DB trigger blocks new orders when NET <= 0 |
| Withdraw | **NO** |
| Ads/Partner spend | AST-005 RPCs only |
| Module | `lib/stores/advertising/canonical-business-cash-contract.ts` |

### Historical data (not a product)

| System | Field / table | Classification |
|---|---|---|
| Former store credit | `stores.point_balance`, `store_point_ledger` | Historical accounting evidence only |
| Former gift cash wallet | `store_cash_accounts`, `store_cash_ledger` | Historical accounting evidence only |
| Former owner ad wallet | `delivery_ad_accounts` | Historical accounting evidence only |

Historical data may remain for accounting evidence, but no historical currency may remain reachable through an active UI/reader, balance, writer, recharge/adjust/convert path, Owner/Admin mutation CTA, navigation item, notification terminology, or product card. Historical correction and reversal records must be produced through canonical Point/Coin/Cash authorities, not by reopening a legacy wallet writer.

### Gift cash-out merge (owner decision)

Store-initiated gift cash-out requests stay retired (historical rows read-only).  
Gift revenue recognition writes `gift_certificate_revenue_ledger` only. **Stage 2-B (Owner D-2 option A, separate rails):** gift merchant net (REVENUE_AVAILABLE) is paid to the store by the admin gift rail payout `gift_certificate_admin_store_payout` (ledger `PAYOUT_PAID`, record `gift_certificate_store_payouts`, reference + idempotency unique); `sale_coin:{orderId}` mints only the platform-funded coupon. Coin minted under the earlier rule (gift gross + coupon) is preserved as recorded (D-5, `legacy_preserved`).

---

## 3. Visual identity SSOT

Color alone is insufficient. Each currency differs by:

1. Canonical name  
2. Symbol / icon  
3. Background token family  
4. Amount unit  
5. Description  
6. Allowed CTA set  

| Currency | Visual family | Symbol | Amount format | Forbidden CTA |
|---|---|---|---|---|
| POINT | Blue (`--currency-point-*`) | P | `3,200 Point` or `3,200 P` | — |
| COIN | Gold/Amber (`--currency-coin-*`) | Coin | `12,500 Coin` | recharge |
| CASH | DIBAY Green (`--currency-cash-*`) | ₱ | `₱8,400` (정수 PHP · 센타보 없음, Owner 2026-12-02 — 11-03 소수 2자리 결정 대체) | withdraw |

**Admin 금액 표·타일 (Owner 결정 2026-12-01, `/admin/finance` 결제·정산):** 단위는 칸·타일 제목에만 쓴다 — 「매출 (PHP)」「보유 포인트 (P)」「Coin 출금 (Coin)」「Cash (PHP) · Coin (Coin)」. 숫자에는 ₱·P·Coin 을 붙이지 않는다(예: Cash 칸 `8,400`). **소수점 없이 정수 PHP** (Owner 2026-12-02 「소수점 없이 표시」 — 판매 수수료·Cash 포함, 저장은 센타보 그대로·화면에서 반올림). 위 표의 `₱8,400.00` 은 회원·사장님 화면 카드 표기다.

**Component SSOT:** `components/currency/*` only — pages must not define local currency cards.

**Display SSOT:** `lib/currency/currency-display-contract.ts` — **no balance math in UI components**.

---

## 4. Owner Finance IA (target)

```
Selected Store → /stores/owner/finance
  [COIN card — Gold]
  [CASH card — Green]
```

Ads Hub reads Cash as **consumer** only — links to Finance.

---

## 5. DO NOT (without reopen)

- Expose historical currency names or balances as products
- Keep historical recharge, adjustment, conversion, navigation, notification, or mutation paths
- Any new writer to `delivery_ad_accounts` or `store_cash_accounts`
- Coin card with recharge CTA or `P` suffix
- Cash card with withdraw CTA
- Merge Coin + Cash into one “store balance”
- Page-local currency card styling outside `components/currency/`  

---

## 6. Implementation cuts

| Cut | Scope |
|---|---|
| CUT 1 | This doc, tokens, components, verify gates |
| CUT 2 | Coin inflow writers, gift merge, legacy writer freeze |
| CUT 3 | Coin withdrawal RPC + Admin settlement pairing |
| CUT 4 | Owner Finance UI + visual rollout |
| CUT 5 | Admin finance visual parity |
| CUT 6 | Runtime E2E |

**CUT 1 does not mutate production financial data.**

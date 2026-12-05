# DIBAY Delivery Product HARD LOCK

**Status:** DELIVERY PRODUCT HARD LOCK  
**Locked at:** 2026-08-07  
**Repo HEAD at program start (reference):** `0f601f9a3` (`0f601f9a33a37b44b676c0e0f10f386e763f2392`)  
**Companion rule:** `.cursor/rules/dibay-delivery-product-hard-lock.mdc`  
**Gate:** `npm run verify:delivery-product-hard-lock`

This document freezes Delivery **architecture / authority / atomicity / recovery / cleanup** contracts.  
It does **not** redesign Delivery. It does **not** claim device UI E2E for every surface.

---

## 0. Program status at LOCK

| Stage | Status |
|---|---|
| Status Writer Unification | **CLOSED** |
| Order Creation Atomicity | **CLOSED** |
| Recovery Integrity | **CLOSED** |
| Structure Optimization | **CLOSED** |
| Repository Cleanup | **CLOSED** |
| Runtime Full Validation (DB/RPC/apply matrix) | **16/16 PASS → DELIVERY PRODUCT PASS** |
| HARD LOCK | **THIS DOCUMENT** |

### Product PASS scope (what YES means)

Directly verified PASS:

- `order_status` runtime writers = create insert `pending` + `applyStoreOrderStatusTransition` only
- Order create = `create_store_order_atomic` (stock + order + items + options + `order_created` in one TX)
- Cancel / refund / payment-failure / cancel_requested→cancelled stock restore via Recovery Chain in apply
- Structure: owner list snapshot meta, counts cache via honesty, coalesced invalidate, batched stock restore, hub unread single-pass, checkout store once
- Cleanup: dead slug-era owner UI/helpers removed; owner detail snapshot embeds `review`
- Runtime matrix (`scripts/runtime-delivery-phase-d-matrix.ts`): 16/16

### Intentional residual (NOT product FAIL)

| Residual | Status |
|---|---|
| Browser Realtime session UI | **NOT_RUN** this program |
| Customer / Owner / Admin HTTP cookie session UI E2E | **NOT_RUN** this program |
| Cron HTTP route (`/api/cron/store-orders-auto-complete`) | **NOT_RUN** — SYSTEM auto-complete **apply** path verified in matrix (O) |
| Refund reject writer | Deferred (UI Frozen) |
| Accept-after points fee reverse | Deferred |
| Outbox / retry queue | Deferred |

**Do not** phrase this LOCK as “every device surface E2E verified.”

---

## 1. Authority LOCK (SSOT)

| Concern | Owner (final) | Forbidden without reopen |
|---|---|---|
| `order_status` write | Create insert → `pending` · else **only** `applyStoreOrderStatusTransition` | Raw `.from("store_orders").update({ order_status })` outside apply/create |
| Order create | `public.create_store_order_atomic` + `createStoreOrderAtomic` | App-layer serial stock/item loops + compensate delete/restore |
| Cancel / refund / payment-failure recovery | apply Recovery Chain (CAS → stock → settlement → events → notify → chat → audit) | Parallel stock restore / duplicate cancel_* event emitters outside apply |
| Checkout business rules | `validateStoreOrderCheckout` (pre-TX) + TX revalidation for stock/price/sold-out/open | Duplicating fee/min-order rules inside RPC |
| Owner orders list read | OOL1 snapshot / `OwnerStoreOrdersView` path | Reviving deleted slug-era `OwnerOrdersPageClient` / `owner-order-remote` |
| Owner detail review on snapshot hit | `get_owner_store_order_detail_snapshot` embeds `review` | Re-adding post-RPC review fetch on snapshot success as primary path |
| Refund admin head | `adminCompleteRefundStoreOrder` (thin alias `applyAdminStoreOrderRefund` OK) | Second independent refund writer |

### Required migrations (runtime)

- `20261022120000_create_store_order_atomic.sql`
- `20261022130000_owner_store_order_detail_snapshot_review.sql`

---

## 2. Verify gates (must stay green)

Run together:

```bash
npm run verify:delivery-product-hard-lock
```

Includes:

| Script | Protects |
|---|---|
| `verify:store-order-status-writer-authority` | Writer SSOT |
| `verify:store-order-create-atomicity` | Atomic create path |
| `verify:store-order-recovery-integrity` | Recovery Chain convergence |
| `verify:store-order-structure-optimization` | Read-path / invalidate structure |
| `verify:store-order-repo-cleanup` | Dead paths stay deleted; snapshot review |

Optional runtime (ops / before major Delivery change):

```bash
npx tsx scripts/runtime-delivery-phase-d-matrix.ts
```

---

## 3. DO NOT (without explicit reopen)

- Reopen Status Writer / Atomic create / Recovery for “cleanup” or UI convenience
- Restore app-layer order create compensate (`restoreDecrementedStock` / stockRollback on create)
- Bypass `applyStoreOrderStatusTransition` for cancel/refund/admin force/cron complete
- Delete or hollow verify scripts above to force CI green
- Revive deleted slug-era owner order UI / `owner-order-remote` / meta-deduped dead helpers as product paths
- Claim Browser/UI/Cron-HTTP residual as PASS without new evidence
- Unfreeze Delivery Customer/Owner/Admin **UI** under this LOCK without product reopen

---

## 4. Reopen policy

Reopen HARD LOCK only when **one** of:

1. Proven **Code First Break** against locked Authority (§1) with runtime evidence  
2. Explicit product contract change (new payment PSP capture, new status graph, new create TX boundary)  
3. Security / compliance requiring contract edit  
4. Explicit user approval to unfreeze UI or residual E2E program

Reopen requires: update this doc + `.mdc` + keep gates enforcing the new contract in the **same** change.

---

## 5. Evidence

- Phase D matrix: `scripts/runtime-delivery-phase-d-matrix.ts` (16/16 PASS on 2026-08-07)  
- Contract scripts under `scripts/verify-store-order-*.mjs`  
- Migrations listed in §1

---

## 6. Final statement

**DELIVERY PRODUCT PASS — YES** (architecture / authority / atomicity / recovery / cleanup + DB/RPC/apply runtime matrix).

**HARD LOCK — ACTIVE.**

Browser Realtime · HTTP cookie UI · Cron HTTP route remain **intentional residual / NOT_RUN**, not FAIL.

---

## 7. Reopen 기록

| 날짜 (PHT) | 근거 (§4) | 범위 | 마이그레이션 · 게이트 |
|---|---|---|---|
| 2026-10-21 | §4-2 명시적 제품 계약 변경 — G-1 §4-J 1-J 묶음 (PRD-03 · PRD-05 · PRD-06, Owner ND-1) Owner 승인 | `create_store_order_atomic` Pass1: 검수 `rejected`/`pending` · 숨김 메뉴 구역 상품 → `product_not_available`. Pass2: 재고 0 자동 품절 시 `sold_out_reason='stock'`. `restore_store_order_stock_atomic`: `sold_out_reason='stock'` 이고 관리자 잠금 없음·검수 정상일 때만 `sold_out → active` (manual/admin/NULL 은 수량만 복원). `get_store_menus_snapshot`: 검수 반려·재검수 대기 제외. 세 함수 모두 운영 원문(pg_get_functiondef, 2026-10-20) 기준 최소 diff · 1개 마이그레이션. | `20270602130000_store_products_review_lock_stock_reason.sql` · 게이트: `verify:store-order-create-atomicity`(1-J Pass1/Pass2 계약) · `verify:store-order-recovery-integrity`(복원 stock 한정) · 격리 DB `supabase/tests/isolated/store-products-1j/` |
| 2026-10-21 | §4-2 명시적 제품 계약 변경 — G-1 §5-E ADS-22 · §5-F FIN-15 (Owner D-2 안 A · D-3 · D-5) | `create_store_order_atomic`: 쿠폰 주문의 `store_funded_amount`/`platform_funded_amount` 를 payload 대신 잠근 캠페인(`funding_mode`·`store_funded_amount`)으로 재계산 저장(교정, 거절 아님 — `splitCouponFunding` 동일 산식), 쿠폰 없는 주문은 0/0. 레거시 `stores.point_commerce_blocked` 검사 제거 → 주문 차단은 캐시 게이트 트리거 단일. `store_orders_coupon_funding_split_check`(적용 시각 이후 쿠폰 주문: 분할합 = 할인액) NOT VALID. 운영 원문 md5 `1749beec…` 기준 최소 diff. | `20270603150000_create_store_order_atomic_coupon_split_single_gate.sql` · 게이트: `verify:store-order-create-atomicity`(2-E/2-F 블록) · 격리 DB `supabase/tests/isolated/stage2-2ef/` |
| 2026-10-21 | §4-2 명시적 제품 계약 변경 — G-2 3단계 「주문 RPC 재정의 (OPS-08 + LOC-004)」 (주문 도메인 커밋 1회 · Owner D-5) | `create_store_order_atomic`: 결제 금액 검증 뒤·Pass 2 직전 **마지막 단계**에 (1) 실효 영업 SQL 쌍둥이 `store_front_commerce_open(business_hours_json, is_open, now())` = false → `store_closed`, (2) 픽업 + `pickup_available=false` → `store_pickup_disabled`, (3) 배달 + `delivery_available<>true` → `store_delivery_disabled` (TS `validateStoreOrderCheckout` 와 같은 코드). 같은 INSERT 에서 주문 시 판정 스냅샷 `checkout_store_latitude/longitude`·`checkout_serviceability_eligible/max_km/reason` 기록 — 라우트 사후 UPDATE 제거, 매장 이동 재계산(`sync-store-orders-checkout-geo`)은 ETA 만 갱신(주문 당시 직선·경로 거리 불변). 기존 검사 순서·`FOR UPDATE`·반환 형태 불변. 과거 NULL 스냅샷 무변(D-5). 운영 원문 md5 `adc3d68f…` 기준 최소 diff → 기대 `bb967182…`. SQL 쌍둥이는 TS `resolveStoreFrontOpen` 과 같은 고정 fixture 표(48건)로 검증. | `20270604110000_store_front_commerce_open_sql_twin.sql` · `20270604110100_create_store_order_atomic_ops08_loc004.sql` · 게이트: `verify:store-order-create-atomicity`(OPS-08/LOC-004 블록) · 격리 DB `supabase/tests/isolated/stage3-rpc/` |
| 2026-12-05 | §4-4 Explicit user approval to unfreeze UI — 디픽 배달 고객 화면 구성 수정 설계 승인 (Owner 「진행」 2026-12-05, 충돌 C-1~C-6 권장안) | 배달 **고객·어드민 화면 구성**만: 홈 선반 원천 잠금·빈 선반 숨김·전체 보기 끔, 메뉴판 빈 연결 칸 숨김·영어 문구, 모집 칩 문구, 매장 상세 쿠폰 줄, 영업 상태 문구 4가지, 주문 내역 정본 `/mypage/store-orders`(옛 주소는 이동), 죽은 화면 코드 삭제, 어드민 안내 줄. **주문 생성·주문 상태·복구 경로(§1 Authority)는 손대지 않음.** | 마이그레이션 `20271206140000_delivery_menu_text_en.sql`(메뉴 영어 열 추가만) · 게이트 5개 그대로 (`verify:delivery-product-hard-lock`) |

Authority(§1)·Recovery Chain 순서·create TX 경계는 변경 없음 — 판매 가능 조건과 품절 사유만 추가.


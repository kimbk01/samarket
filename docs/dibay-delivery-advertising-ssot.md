# DIBAY Delivery Advertising SSOT

**CUT A** — Authority Cleanup — **IN FORCE** (`93341d675`)  
**CUT B** — Campaign / Inventory / Creative / Lifecycle / Audit — **IN FORCE** (this revision)

Code owner: `lib/stores/advertising/`  
Schema: `supabase/migrations/20261201120000_delivery_ads_cut_b_ssot.sql`

This document explains the code/DB contract. It does not invent runtime authority beyond what is implemented.

---

## 1. Product boundary

```
DELIVERY MONETIZATION
├── STORE_PAID_AD          (product: store_sponsored)
├── BANNER_AD              (product: banner)
├── COUPON                 [not an ad]
├── EDITORIAL_PROMOTION    [not an ad]
└── DELIVERY_FEE_PROMOTION [not an ad]
```

| Product key | creative_mode | Campaign authority table |
|-------------|---------------|--------------------------|
| `store_sponsored` | STORE | `store_paid_ad_campaigns` |
| `banner` | IMAGE | `store_banner_ad_campaigns` |

Registry table: `delivery_ad_products`. **Never merge** the two campaign tables.

**Isolated:** `store_banners` · `feed_ad_campaigns` · `my_page_banners` · coupons · editorial · fee promo.

---

## 2. Inventory registry

Table: `delivery_ad_inventories`

| Key | Product | runtime_status | is_active | ratio | ratio_source |
|-----|---------|----------------|-----------|-------|--------------|
| STORES_HOME_HERO | banner | ACTIVE | true | 39:16 | CURRENT_RUNTIME_MEASURED (`min-h-[140]`/`max-h-[180]` @ ~390→160) |
| STORES_HOME_FEED | store_sponsored | ACTIVE | true | 4:3 | CURRENT_RUNTIME_MEASURED |
| STORES_CATEGORY_FEED | store_sponsored | ACTIVE | true | 4:3 | CURRENT_RUNTIME_MEASURED |
| STORES_HOME_INLINE_1 | banner | ACTIVE | true | 2:1 | ACTIVE — 홈 중간(매장 목록 위) · **최소 800×400 · 권장 1200×600 · 최대 3장 넘김** · 운영 광고 전용(판매 상품 없음) (v4 7-13 · 2026-12-01 — 옛 「686×343 · 한 번에 1개」 대체) |
| STORES_CATEGORY_TOP | banner | ACTIVE | true | 2:1 | ACTIVE — 업종 상단 · **최소 800×400 · 업종마다 최대 3장 넘김** · 운영 광고 전용 (v4 7-13 · 2026-12-01 — 옛 「한 번에 1개·회전 없음」 대체) |
| STORES_CATEGORY_INLINE | banner | FUTURE | false | 2:1 | FUTURE |
| STORES_SEARCH_TOP | banner | ACTIVE | true | 3:1 | PRODUCT_DESIGN_LOCK (CUT J) · **판매 안 함**(결정 10-3 · 2026-12-01 — 운영 광고로만, DB 판매 표시 끔은 운영 DB 적용 승인 뒤) · 운영 광고 등록 가능(매장 연결 필수 — 검색 결과에 그 매장이 있을 때만 노출) 2026-12-05 |
| STORE_DETAIL_RECOMMENDATION_BANNER | banner | FUTURE | false | 16:9 | FUTURE — CUT J BLOCKED (no canonical recommendation ad surface) |

**Device principle:** one inventory ratio for iOS / Android APK / mobile web / tablet. Forbidden: `ios_ratio` / `android_ratio` / `tablet_ratio`. Parity proof = CUT E/K.

**Do not invent 16:9 for HOME HERO** — Production shell is measured.

---

## 3. Legacy mapping

| Legacy | Inventory |
|--------|-----------|
| `stores_home` | STORES_HOME_FEED |
| `stores_browse` | STORES_CATEGORY_FEED |
| `stores_home_hero` | STORES_HOME_HERO |
| `stores_search` | STORES_SEARCH_TOP |

Junctions: `delivery_store_sponsored_campaign_inventories` · `delivery_banner_campaign_inventories`

### Surface gates (CUT B classification)

| Gate | Class |
|------|-------|
| `ad_integration` | **COMPATIBILITY** |
| `ad_enabled` | **COMPATIBILITY** |
| `homePaidAdInsertion` | **COMPATIBILITY** |

Inventory is CANONICAL for placement identity. Gates remain runtime surface policy until CUT D cutover. Dual authority forbidden.

---

## 4. Creative SSOT

Table: `delivery_ad_creatives`

- Banner: `asset_path` (canonical upload storage) — not free remote URL authority  
- CTA allowlist only: `store_detail` · `store_menu` · `store_promotion`  
  - C-2 (Owner 「설계안대로」 2026-11-04 · DS-6): **매장이 연결된 배너**(사장님 배너 · 매장 있는 운영자 자체 배너)는 위 3종만이며, 연결 매장 id 의 실제 slug 와 `cta_href` 의 매장이 같아야 한다.
  - **매장 없는 운영자 자체 배너**(D-28)는 이벤트(`/events/:id`) 또는 배달 안 화면(`/stores` · `/stores/browse…` · `/stores/search…` · `/stores/gift-mall…` · `/delivery…`)만.
  - 외부 주소(`https://…`)는 어느 경우든 저장 때 거부한다. 단일 정의: `lib/destination/delivery-banner-destination.ts`.
- Existing `store_banner_ad_campaigns.image_url` backfilled → creative + `creative_id` link (image_url retained for runtime compat)

---

## 5. Lifecycle + review

Shared vocabulary on both campaign tables (`lifecycle_status`, `review_status`).  
`is_active` remains for **runtime compatibility** (synced conceptually with ACTIVE/SCHEDULED).

Lifecycle: DRAFT → … → ARCHIVED (see `delivery-ad-lifecycle.ts`).  
Review: NOT_SUBMITTED · PENDING · IN_REVIEW · CHANGES_REQUESTED · APPROVED · REJECTED.

Transition authority: `canTransitionDeliveryAdLifecycle` — Owner cannot Admin-approve.

---

## 6. 가격·결제 (2026-12-05 코드 기준 정정)

- 판매 방식: 기간 고정(FIXED_PERIOD) 패키지만. 가격 = `delivery_ad_packages`(지면·기간별, 어드민 광고·배너 › 상품·가격), 판매 켬/끔 = `delivery_ad_placement_commercial`.
- 결제: 사장님 제출 = Business Cash 선결제와 동시(RPC `owner_submit_delivery_ad_with_business_cash_v2`). 정본 확보 기록 = `delivery_ad_canonical_bc_fundings`(SECURED). 잔액 부족이면 차감·접수 없음.
- 환불: 거절 = `admin_delivery_ad_reject_with_refund`(원자 처리) · 운영자 종료 = `adminEndDeliveryAdWithRefund`.
- 할인: Partner 회원 할인율 = `delivery_ad_partner_config`. 가격 스냅샷 = `delivery_ad_campaign_commercial_snapshots`.
- 운영 광고(`DIBAY_FIRST_PARTY`)는 결제 없음.
- 꺼져 있는 것: 사용량 과금(CPC · CPA_ORDER · ORDER_PERCENT) — `delivery_ad_billing_policy` 끔, `DELIVERY_AD_BILLING_PLATFORM.isEnabled = false`. 용어만 있고 청구하지 않는다.
- 레거시 Stage 1 Store Cash(`delivery_ad_store_cash_spends`)는 읽기 전용 기록. 확보 판정에 쓰지 않는다(A10 이후).

---

## 7. Audit + delete

Table: `delivery_ad_audit_logs` (append-only intent).

Physical delete: DRAFT + zero impression/click/attribution/billing/audit history only.  
With history → ENDED / ARCHIVED / TERMINATED. Admin ops ≠ audit destruction.

---

## 8. Organic isolation

```
ORGANIC CANDIDATES → ORGANIC RANKING → ORGANIC RESULT
PAID ELIGIBILITY → SPONSORED INSERTION PLAN → INTERLEAVE
```

Forbidden: paid boost into ranking modules.

---

## 9. 노출 자격

최종 AND 목록 = `delivery-ad-eligibility-contract.ts`. 매장 자격 맵(`storeEligibleById`)은 필수이며 값이 true 가 아니면 노출하지 않는다(fail-closed · CUT D 종료). 예전 「null → true PARTIAL」 은 폐지.

---

## 10. Routes (foundation)

| 역할 | 주소 | 화면 |
|---|---|---|
| 사장님 | `/stores/owner/ads` | 허브(`OwnerDeliveryAdsHubView`) · 신청 `new/store-sponsored`·`new/banner` · 상세 `[campaignId]` · 파트너 `partner` |
| 어드민 | `/admin/advertising/*` (배달 고정판 `/admin/delivery/ads/*`) | 전체 광고 `ads` · 승인 `approvals` · 상세 `ads/[kind]/[id]` · 상품·가격 `products` · 자리·순서 `placements` · 새 광고 `new` · Cash 충전 `charges` (정의: `delivery-ad-routes.ts` `DELIVERY_AD_ADMIN_ROUTES`) |
| 어드민 Partner | `/admin/delivery-ads/partner` | 가입 관리 실화면 |
| 어드민 옛 주소 | `/admin/delivery-ads/manage`·`[campaignId]`·`commercial-settings`·`inventory`·`first-party/new`·`cash-charges`, `/admin/store-insertions` | 이동(redirect)만. `store-insertions?focus=coupons` 만 `/admin/store-coupon-control` |

> 2026-12-05 광고 콘솔 기준으로 다시 정정 (디픽 감사 A6).

Preview SSOT (Owner = Admin = Customer renderer) = CUT E.

---

## 11. CUT ownership

| CUT | 상태 (2026-12-05 코드 기준) |
|---|---|
| A · B | 종료 |
| C 사장님 신청 · D 노출 자격 · E 배너·미리보기 · F 어드민 · G 노출·클릭 기록 · J 검색 상단 | 구현됨 |
| H 재무 | 선결제·환불 구현, 사용량 과금 꺼짐 |
| I 성과 | 화면 있음, 주문 귀속 기간 미설정(NOT_CONFIGURED) |
| K | 시작 안 함 |

Billing/events/analytics/search/detail/device E2E: later CUTs only.

---

## 12. 광고 설계 v4 반영 (2026-12-01 · Owner 「권장안대로 승인」 · `docs/audit/ads-contract-redesign-2026-11-30/plan-v4.html`)

| 자리 | 그림 | 한 번에 · 최대 | 순서 | 누가 |
|---|---|---|---|---|
| 홈 상단(히어로) | 39:16 · 최소 1170×480 | 1장씩 5초 넘김 · 5 | 어드민 순서(위가 먼저) | 매장 구매 · 운영 |
| 홈 중간(매장 목록 위) | 2:1 · 최소 800×400 | 넘김 · 3 | 어드민 순서 | 운영만 |
| 업종 상단 | 2:1 · 최소 800×400 | 넘김 · 업종당 3 | 어드민 순서 | 운영만 |
| 검색 상단 | 3:1 · 최소 900×300 | 1 | — | 운영만 · 매장 연결 필수 (10-3 · 2026-12-05) |
| 매장 홍보(홈·업종 목록) | 매장 카드 그대로 | 8번째 매장마다 1 · 홈 5 · 업종 기본 5(비면 제한 없음 금지 · 7-20) | 끝나는 날 빠른 것 먼저 · 10분마다 시작 위치를 한 칸씩 돌림 | 매장 구매 |

- 매장 홍보 순서: 끝나는 날 빠른 것 먼저 줄 세운 뒤 10분마다 시작 위치를 한 칸씩 돌린다(같은 10분 안에서는 같은 순서 · `rotateStorePaidAdsForFairExposure`). 판매 최대(홈 5·업종 기본 5)는 화면 칸(8번째 매장마다 1 → 매장이 적으면 1~2칸)보다 많을 수 있어, 돌리지 않으면 늦게 끝나는 광고는 앞 광고가 끝날 때까지 노출 0이 된다.
- 순서: 어드민은 「위가 먼저」로 보이고 끌어서 정한다. `sort_order` 는 작은 것 먼저 그대로 — 저장할 때 어드민이 변환한다. 네 자리 모두 광고·배너 › 자리·순서에서 정한다.
- 어드민 화면: 배달 가격 설정·배달 자리·Cash 충전 옛 화면은 광고·배너(상품·가격 · 자리·순서 · 충전 승인)로 넘긴다(7-19). Partner 가입 관리 화면은 남기고 월정액 가격은 상품·가격.

### 변경 이력
- 2026-12-05 §6·§9·§10·§11 코드 기준 정정 · 검색 상단 운영 등록(매장 연결 필수) — 디픽 감사 2026-12-05 A5·A6.
- 2026-12-02 매장 홍보 순서에 「10분마다 순환」 명시 — 광고 전체 감사 2026-12-01 §4-3 계약 충돌, Owner 「권장안대로 진행」(코드 11-26 SA-03 그대로).
- 2026-12-01 v4 7-13 · 7-20 · 10-3 — 홈 중간·업종 상단 규격 하나(800×400 · 3장 넘김) · 검색 상단 판매 안 함 · 매장 홍보 업종 기본 5 · 어드민 순서 「위가 먼저」 · 옛 화면 넘김 (작업자 F).

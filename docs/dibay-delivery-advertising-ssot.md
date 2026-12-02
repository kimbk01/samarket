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
| STORES_SEARCH_TOP | banner | ACTIVE | true | 3:1 | PRODUCT_DESIGN_LOCK (CUT J) · **판매 안 함**(결정 10-3 · 2026-12-01 — 운영 광고로만, DB 판매 표시 끔은 운영 DB 적용 승인 뒤) |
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

## 6. Pricing (vocabulary only)

Models: CPC · CPA_ORDER · ORDER_PERCENT · FIXED_PERIOD  
**chargeExecution = false** (CUT H). Do not claim billing implemented.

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

## 9. Eligibility

Final AND-list in `delivery-ad-eligibility-contract.ts`.  
Runtime fail-closed map = **CUT D**. Current `storeEligibleById: null → true` = **PARTIAL**.

---

## 10. Routes (foundation)

| Role | Path | UI |
|------|------|-----|
| Owner | `/stores/owner/ads` | 운영 중 — 사장님 배달 광고 허브(`OwnerDeliveryAdsHubView`) · 상세 `[campaignId]` · 파트너 `partner` |
| Admin | `/admin/delivery-ads` | 허브는 `/admin/advertising`(전체 광고)로 이동. 운영 화면 = `manage` · `inventory` · `commercial-settings` · `cash-charges` · `partner` · `first-party/new` · `[campaignId]` · `[campaignId]/creative` |
| Admin legacy | `/admin/store-insertions`, `/admin/store-banner-ads` | 쓰기 없음 — 배달 광고 허브로 이동(redirect). `store-insertions?focus=coupons` 만 `/admin/store-coupon-control` |

> 2026-11-04 정정 (광고 표면 연동 I3): 이전 표의 「Stub — CUT C / CUT F」「Writers until CUT F」는 코드와 달랐다. 위 표는 `app/(main)/stores/owner/ads/**`·`app/admin/delivery-ads/**`·`app/admin/store-*/page.tsx` 실제 라우트 기준이다.

Preview SSOT (Owner = Admin = Customer renderer) = CUT E.

---

## 11. CUT ownership

| CUT | Status |
|-----|--------|
| A | CLOSED |
| B | CLOSED when migration applied + gates pass |
| C–K | Locked roadmap — not started |

Billing/events/analytics/search/detail/device E2E: later CUTs only.

---

## 12. 광고 설계 v4 반영 (2026-12-01 · Owner 「권장안대로 승인」 · `docs/audit/ads-contract-redesign-2026-11-30/plan-v4.html`)

| 자리 | 그림 | 한 번에 · 최대 | 순서 | 누가 |
|---|---|---|---|---|
| 홈 상단(히어로) | 39:16 · 최소 1170×480 | 1장씩 5초 넘김 · 5 | 어드민 순서(위가 먼저) | 매장 구매 · 운영 |
| 홈 중간(매장 목록 위) | 2:1 · 최소 800×400 | 넘김 · 3 | 어드민 순서 | 운영만 |
| 업종 상단 | 2:1 · 최소 800×400 | 넘김 · 업종당 3 | 어드민 순서 | 운영만 |
| 검색 상단 | 3:1 · 최소 900×300 | 1 | — | 판매 안 함 (10-3) |
| 매장 홍보(홈·업종 목록) | 매장 카드 그대로 | 8번째 매장마다 1 · 홈 5 · 업종 기본 5(비면 제한 없음 금지 · 7-20) | 끝나는 날 빠른 것 먼저 · 10분마다 시작 위치를 한 칸씩 돌림 | 매장 구매 |

- 매장 홍보 순서: 끝나는 날 빠른 것 먼저 줄 세운 뒤 10분마다 시작 위치를 한 칸씩 돌린다(같은 10분 안에서는 같은 순서 · `rotateStorePaidAdsForFairExposure`). 판매 최대(홈 5·업종 기본 5)는 화면 칸(8번째 매장마다 1 → 매장이 적으면 1~2칸)보다 많을 수 있어, 돌리지 않으면 늦게 끝나는 광고는 앞 광고가 끝날 때까지 노출 0이 된다.
- 순서: 어드민은 「위가 먼저」로 보이고 끌어서 정한다. `sort_order` 는 작은 것 먼저 그대로 — 저장할 때 어드민이 변환한다. 네 자리 모두 광고·배너 › 자리·순서에서 정한다.
- 어드민 화면: 배달 가격 설정·배달 자리·Cash 충전 옛 화면은 광고·배너(상품·가격 · 자리·순서 · 충전 승인)로 넘긴다(7-19). Partner 가입 관리 화면은 남기고 월정액 가격은 상품·가격.

### 변경 이력
- 2026-12-02 매장 홍보 순서에 「10분마다 순환」 명시 — 광고 전체 감사 2026-12-01 §4-3 계약 충돌, Owner 「권장안대로 진행」(코드 11-26 SA-03 그대로).
- 2026-12-01 v4 7-13 · 7-20 · 10-3 — 홈 중간·업종 상단 규격 하나(800×400 · 3장 넘김) · 검색 상단 판매 안 함 · 매장 홍보 업종 기본 5 · 어드민 순서 「위가 먼저」 · 옛 화면 넘김 (작업자 F).

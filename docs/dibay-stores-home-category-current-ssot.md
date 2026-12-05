# DIBAY STORES — HOME + CATEGORY CURRENT SSOT

**STATUS:** CURRENT HEAD FACT LOCK  
**DATE:** 2026-08-24  
**AUTHORITY:** Sole implementation/QA baseline until replaced by a newer HEAD audit.

---

## 1. CURRENT HEAD

| Field | Value |
|-------|--------|
| Recovery code lock | `2e96de414` — `fix(stores): close HOME+CATEGORY recovery authority gaps` |
| Tip requirement | After push: `HEAD == origin/main` and `2e96de414` is an ancestor of tip |
| Supersedes | `f12b3c6ec` audit and any HEAD/WT-mixed statuses |

**Verify:** `git merge-base --is-ancestor 2e96de414 HEAD`  
**Product Recovery WT vs tip:** recovery paths must have **0** uncommitted lines (EXCLUDE unrelated dirty).

Do not promote historical CLOSED / prior PASS language to CURRENT PASS.

---

## 2. CURRENT DB SCHEMA

### HOME

**Table:** `public.store_composition_policy_overrides`  
**Migrations:** `20260824120000_*`, `20260824130000_*`, `20260824170000_*`, `20260824180000_*`

Columns used by shelves CMS: `surface`, `slot`, `shelf_id`, `enabled`, `section_order`, `max_items`, `title_*`, `subtitle_*`, `presentation_mode`, `coupon_integration`, `ad_integration`, `schedule_*`, `product_config` jsonb.

**CAS:** `store_composition_policy_surface_revision`.

### CATEGORY

**Table:** `public.store_browse_scope_policy` (`scope_key` PK)  
**Migrations:** `20260824170000_*`, `20260824190000_*`, `20260824200000_stores_browse_scope_policy_cas_delete.sql`

Columns: `enabled`, `display_title_*`, `ad_enabled`, `coupon_enabled`, `max_insertion`, `interval_every_n`, `presentation_mode`, `schedule_*`, `product_config`.

**CAS:** `save_store_browse_scope_policy_cas` with `p_delete_scope_keys` (secondary inherit = delete row).

---

## 3. ADMIN MENU AUTHORITY

| Surface | Path | Owner file |
|---------|------|------------|
| HOME | `/admin/stores-home-shelves` | `components/admin/admin-menu.ts` + `AdminStoresHomeShelvesPage.tsx` |
| Category 1차/2차 | `/admin/stores-category-policy?tier=…` | same menu + `AdminStoresCategoryPolicyPage.tsx` |
| Delivery CMS rail | right menu | `lib/admin/delivery-cms-nav.ts` |

Menu path: `/admin` → 배달 → HOME 관리 / 카테고리 관리.  
(2026-12-05 정정) `/admin/stores-composition-policy` 페이지는 main 에 없다 — 삭제된 라우트(redirect 아님). HOME 선반은 `/admin/delivery-screens` 홈 화면·`/admin/stores-home-shelves`.

---

## 4–7. HOME AUTHORITY (ONE OWNER EACH)

| Concern | ONE OWNER | Consumer proof |
|---------|-----------|----------------|
| HOME ADMIN | `AdminStoresHomeShelvesPage.tsx` → `PUT/GET /api/admin/stores-home-shelves` | master-detail; no policy `<table>` |
| HOME STORAGE | `store_composition_policy_overrides` via `stores-home-shelf-product-db.ts` + composition CAS | shelves API only for product fields |
| HOME RESOLVER | `stores-home-shelf-product-resolve.ts` + `stores-composition-home-feed-meta.ts` → `meta.compositionPolicy.shelfProduct` | Hub reads `shelfProduct` |
| HOME PRESENTATION | Hub dispatch `StoresHomeCompositionSlotSection.renderFoodEntryCard` + `StoresHomePrimaryStoreRowListSection`; defaults from **catalog only** | map mirrors catalog (`catalogPresentation`) |
| HOME IMAGE (store slots) | `resolveHomeShelfStoreImage` | slot1 / slot6 pass `imageSource` |
| HOME IMAGE (food slots) | `resolveHomeShelfFoodEntryImage` | wired; 매장 프로필 우선 (`stores-home-shelf-image-resolve.ts:32-38`, 2026-12-05 정정 — 「상품으로 붕괴」 아님). 어드민 선택지에 「브랜드 로고」 없음(HS-04), 저장값 `brand_logo` 는 매장 프로필로 표시 |
| HOME SHOW-ALL | `resolveHomeShelfShowAllHrefForShelf` → `StoresHomeSectionShell` | 2026-12-05 S12: 모든 선반 끔(`showAllRouteKeysForDataSource` = 빈 목록 · H-15) |
| HOME COUPON/AD BENEFIT | `resolveHomeShelfCardBenefit` → card `benefit` props | food_horizontal / high_rating / store_* / brand / timesale bind badge/line/sponsored |

**Composer data (ranking/IDs):** `stores-home-composer.ts` — unchanged by CMS entityType.

**Duplicate HOME writer:** `PUT /api/admin/stores-composition-policy` with `surface=home` returns **409** `use_stores_home_shelves`. Browse surface write may remain for legacy QA scripts; not Admin UI HOME path.

---

## 8–11. CATEGORY AUTHORITY (ONE OWNER EACH)

| Concern | ONE OWNER | Consumer proof |
|---------|-----------|----------------|
| CATEGORY ADMIN | `AdminStoresCategoryPolicyPage.tsx` | click → detail; secondary click-select |
| CATEGORY PRIMARY POLICY | `store_browse_scope_policy` primary `scope_key` | API GET/PUT |
| CATEGORY SECONDARY POLICY | same table `primary/sub` | override rows only |
| CATEGORY INHERIT RESOLVER | `resolveBrowseScopePolicy` + `isBrowseScopeSubOverrideRow` | sub → primary → platform; primary OFF wins |
| CATEGORY CARD | `StoreBrowseCategoryRowCard` | anatomy: menu band → promo → identity → meta → badges |
| CATEGORY COUPON/AD | `StoresBrowsePrimaryView` `campaignBenefit` on same row card | no text-box insertion cards |

**Inherit save:** Admin sends `deleteScopeKeys` for mode=inherit (no stub UPSERT).  
**Reload mode:** Admin GET sets `row` to null unless `isBrowseScopeSubOverrideRow`; client `row != null` ⇒ override.

**Taxonomy:** Admin GET loads DB via `loadStoreTaxonomyRows` + `mergeBrowsePrimaryIndustries` / `listBrowseSubIndustriesForPrimary`; seed fallback if empty.

---

## 12. HOME SHELF CATALOG (defaults)

Owner: `lib/stores/product/stores-home-shelf-product-catalog.ts`

| shelfId | composerSlot | entity | default presentation |
|---------|--------------|--------|----------------------|
| order_now | slot0Food | product | food_horizontal |
| main_stores | slot1Stores | store | timesale_vertical (unavailable — CUT2 제거) |
| popular_menu | slot2Food | store | store_horizontal |
| delivery_fee_benefit | slot3Food | store | timesale_vertical |
| high_rating | slot4Food | store | store_horizontal |
| fast_arrival | slot6NearbyStores | store | timesale_vertical (unavailable — CUT2 보류) |
| new_store | newStoreFood | store | store_teaser_horizontal |
| editorial_promo | campaignFood | brand | brand_circular |
| recommended | slot5Food | store | editorial_grid |
| rest_stores | slot6RestStores | store | timesale_vertical |
| praise_reviews / queue_popular / timesale_countdown | — | — | unavailable |

구 별칭(`popular`·`promo_campaign`·`delivery_fee_discount`)은 DB 행 읽기 별칭만 (`STORES_HOME_SHELF_ID_LEGACY_ALIASES`).

### 12-1. 선반 원천 잠금 · 빈 선반 숨김 · 전체 보기 끔 (2026-12-05 · Owner 「진행」)

| 규칙 | 내용 | 단일 위치 |
|---|---|---|
| 원천 잠금 (S1) | 선반마다 허용 원천 = 자기 shelfId 와 같은 원천 하나. 표에 없는 선반 = 슬롯 기본 원천. 저장값이 표 밖이면 HOME RESOLVER 가 허용 첫 값으로 바꿔 씀, 어드민 저장 400 `data_source_not_supported_for_shelf`, 어드민 「데이터 원천」 칸은 읽기 전용 | `allowedDataSourcesForShelf` · `mergeShelf` |
| 빈 선반 숨김 (S2) | 켜진 선반이라도 그릴 매장 0곳이면 고객 화면에서 빠짐. 어드민 목록 「앱에 안 나옴(데이터 없음)」 (10-29 H-01 대체, 충돌 C-2 승인) | `homeShelfRenderableCount` · `resolveOrderedVisibleHomeCompositionSlots` |
| 전체 보기 끔 (S12) | 업종 무관 목록 화면이 없어 모든 선반 전체 보기 없음 (H-15) | `showAllRouteKeysForDataSource` |

---

## 13. LEGACY / STALE

| Path | Status on HEAD |
|------|----------------|
| `StoresHomeInsertionRails.tsx` | **DELETED** |
| `StoreBrowseInsertionRowCards.tsx` | **DELETED** |
| `AdminStoresCompositionPolicyPage.tsx` | **DELETED** |
| `/admin/stores-composition-policy` page | **DELETED** (main 에 라우트 없음 — 2026-12-05 정정) |
| HOME PUT on composition-policy API | rejected (`use_stores_home_shelves`) |
| Planner slot names `future_ad_insertion` / `future_coupon_insertion` | internal planner ids only — not customer text cards |

---

## 14. INVARIANT TESTS / CONTRACT

| Gate | Command / file |
|------|----------------|
| Authority unit | `lib/stores/__tests__/stores-product-recovery-authority.test.ts` |
| Presentation map = catalog | `lib/stores/__tests__/stores-home-presentation-map.test.ts` |
| Static recovery contract | `node scripts/verify-stores-product-recovery-contract.cjs` |

---

## 15. KEEP / FIX / DELETE (as of this HEAD)

| Item | Action |
|------|--------|
| Shelves Admin/API/resolver/Hub | KEEP |
| Composer ranking / discovery / organic order / checkout redemption | KEEP |
| Category Admin + CAS delete + resolve + browse meta | KEEP |
| StoreBrowseCategoryRowCard integrated benefit | KEEP |
| Stale insertion rails / orphan composition Admin page | DELETED |
| Dual HOME write | REJECT on API |
| Food-path image | 매장 프로필 우선 (`stores-home-shelf-image-resolve.ts:32-38`) — 2026-12-05 정정 |

---

## 16. STATUS SUMMARY (this HEAD only)

| Area | Status | Basis |
|------|--------|--------|
| HOME Admin menu + master-detail | **IMPLEMENTED** | menu + page + contract |
| HOME storage/resolver/showAll | **IMPLEMENTED** | API + Hub + tests |
| HOME PRODUCT/STORE/BRAND renderers | **IMPLEMENTED** | distinct components + benefit props |
| HOME store-slot imageSource + coupon/ad | **IMPLEMENTED** | PrimaryStoreRow + Timesale list wiring + tests |
| HOME food-slot imageSource brand/profile | **PARTIAL** | resolve collapses to product |
| HOME coupon/ad on food_horizontal/high_rating/editorial | **IMPLEMENTED** | benefit prop rendered |
| CATEGORY primary/secondary Admin | **IMPLEMENTED** | master-detail + deleteScopeKeys |
| CATEGORY inherit/override resolve + reload | **IMPLEMENTED** | `isBrowseScopeSubOverrideRow` + GET null stub |
| CATEGORY customer integrated coupon/ad | **IMPLEMENTED** | campaignBenefit on category row card |
| Duplicate HOME writer / stale live components | **CLEARED** | 409 + files deleted + contract |
| Production Customer QA | **NOT_RUN** | push + Vercel READY required first |

**HARD LOCK (code/static):** owners singular for listed concerns except food-path brand/profile image nuance.  
**PRODUCT CLOSED / QA PASS:** **NOT** claimed until Production QA + restore.

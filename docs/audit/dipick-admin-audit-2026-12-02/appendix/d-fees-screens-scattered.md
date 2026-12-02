# DIPICK 어드민 감사 D — 수수료·정산 / 화면 구성 / DIPICK 밖에 흩어진 배달 메뉴

- 기준: 최신 `origin/main` 분리 작업 폴더 `wt-dlv` (코드 읽기만 함). DB 조회·사이트 열기 없음.
- 판정은 **코드 기준**이다. 운영 화면·운영 DB 값은 하나도 보지 않았으므로 운영 반영 여부는 전부 **NOT_PROVEN**.
- 근거 표기: `파일:줄`. 경로는 작업 폴더 기준 상대 경로.
- 분류: 필요 / 중복 / 불필요 / 누락, 그리고 공통(여러 서비스 데이터) vs 배달전용(매장·주문 데이터만).

---

## 0. 결함 요약 (코드로 확인된 것)

| # | 결함 | 근거 | 판정 |
|---|---|---|---|
| D1 | **DIPICK › 하단 메뉴(`/admin/stores/bottom-nav`) 저장값을 고객 앱이 읽지 않음.** 어드민은 `delivery_bottom_nav_items` 표에 추가·수정·삭제·순서 변경을 한다. 그런데 그 표를 읽는 고객용 로더 `loadDeliveryBottomNavItemsServerCached` 를 부르는 곳이 저장소에 0곳이다. 고객 배달 하단 5탭은 코드에 고정되어 있다(`DELIVERY_BOTTOM_NAV_TAB_IDS`). | `app/api/admin/stores/bottom-nav/route.ts:46,96,100,155,174` (쓰기) · `lib/delivery/load-delivery-bottom-nav-items-server.ts:132` (부르는 곳 0) · `lib/main-menu/delivery-bottom-nav-layout.ts:11-17` (고정 5탭) · `components/layout/BottomNav.tsx:52-53,356` | **FAIL (코드)**: 어드민에서 설정한 값이 앱에 나오지 않음 |
| D2 | **배달 소요시간 기준(매장 입력 / Google) 설정이 사이드바에서 닿지 않는 화면에만 있음.** `/admin/stores/application-settings?menu=stores` 에만 있다. 사이드바는 `?menu=alerts` 만 보여 주고, `menu=stores` 주소는 「DIPICK 화면 구성」 강조용 matchPath 로만 쓰인다. 그런데 화면 구성 허브 안에는 이 설정이 없다. 고객 앱은 이 값을 실제로 읽는다(`delivery_ride_time_source`). | `components/admin/stores/AdminStoreApplicationSettingsPage.tsx:41,100,129,285-330` · `components/admin/admin-menu.ts:682-687,752-756` · `lib/delivery/delivery-ops-settings.ts:7,153` · 읽는 곳 `lib/stores/compute-store-order-checkout-eta-snapshot.ts:122-161`, `app/api/stores/browse`, `home-feed`, `[slug]/delivery-eta` | **누락**: 운영값인데 메뉴에 없음 |
| D3 | **「매장 재무」 바로가기가 매장 거름을 잃음.** `businessCcFinancialStatementHref()` 는 `/admin/finance?storeId=…` 를 만든다. 그런데 `/admin/finance` 는 `store` 쿼리만 읽는다. 그래서 매장 운영 상세와 「수수료 내역·검토」의 매장 캐시 탭에서 누르면, 그 매장이 아니라 전체 재무 화면이 열린다. | `lib/admin-business/business-control-center-links.ts:89-90` · `components/admin/finance/settlement/AdminFinanceSettlementView.tsx:82` · 링크 사용처 `components/admin/stores/AdminStoreCommissionLedgerPage.tsx:879`, `components/admin/business/AdminBusinessCcPanels.tsx:681`, `AdminBusinessOpsOverview.tsx` | **FAIL (코드)**: 링크 대상 불일치 |
| D4 | **고객지원 문의의 「정산」 참조 링크가 해당 건을 열지 못함.** 링크는 `/admin/store-settlements?id=<id>` 인데, 이 화면은 `id` 를 옛 링크 표시로만 보고 「플랫폼 지급 의무」 탭을 연다. 그 id 의 행을 찾아 열지 않는다. | `lib/support/support-reference-admin-href.ts:108-112` · `components/admin/stores/AdminStoreCommissionLedgerPage.tsx:98,224,229` | FAIL (코드): 상세로 바로 가지 못함 |
| D5 | **같은 화면이 두 주소에 살아 있음(이동 없음).** 화면 구성 허브가 흡수한 옛 화면 3개가 아직 단독 화면으로 열린다. `/admin/stores-home-shelves`, `/admin/stores-category-policy`, `/admin/stores/application-settings?menu=stores`(업종 분류 + D2 설정). | `app/admin/stores-home-shelves/page.tsx:1-10` · `app/admin/stores-category-policy/page.tsx:1-10` · `AdminStoreApplicationSettingsPage.tsx:332` (업종 분류 = 허브 `DeliveryScreensTaxonomyTab.tsx:9,38` 와 같은 컴포넌트) | 중복 |
| D6 | **화면 글자를 코드에 직접 넣음(i18n 규정 위반, 키 대신 인라인 `{labelKo,labelEn}` 사용).** ① 화면 구성 허브 탭 4개 ② 업종 목록 정책 탭 10개 ③ 재무 상단 탭 8개(이름도 사이드바와 다름: 「주문별 정산」 ≠ 「주문별 금액 추적」) | `components/admin/stores/delivery-screens/delivery-screens-status.ts:16-22` (`AdminDeliveryScreensHub.tsx:25`) · `components/admin/stores/AdminStoresCategoryPolicyPage.tsx:111-125` · `lib/finance/routes.ts:243-253` (`components/finance/FinanceAdminNav.tsx:51`) | 결함 (i18n) |
| D7 | **「수수료 내역·검토」 금액 칸마다 ₱ 단위가 붙음.** Owner 재무 화면 규칙은 「단위는 칸 제목에만」이다. `/admin/finance` 는 칸에 단위 없이 숫자만 쓴다(`formatSettlementPhp`). 반면 `/admin/store-settlements` 와 `/admin/finance/outstanding` 은 칸마다 `₱1,234.00` 으로 쓴다. | `lib/currency/currency-display-contract.ts:106-109` ← `components/stores/commission/StoreCommissionLedgerParts.tsx:57`, `AdminStoreCommissionLedgerPage.tsx:905-909` · `components/finance/AdminFinanceOutstandingView.tsx:196-208` · 대비 `lib/finance/settlement/settlement-contract.ts:609-613` | 결함 (Owner 재무 UI 규칙) |
| D8 | **`/admin/advertising?domain=delivery` 의 `domain` 이 무시됨.** 광고 현황(overview)이 옛 쿼리로 보는 목록에 `domain` 이 없다. 그래서 다른 페이지로 넘기지 않고, 화면도 `domain` 을 읽지 않는다. 결과는 전체 서비스 광고 현황이다. 배달만 거른 목록의 실제 주소는 `/admin/advertising/ads?domain=delivery` 다. | `lib/admin/ads-console/legacy-redirects.ts:175-178` · `components/admin/ads-console/AdsConsoleOverviewPage.tsx` (searchParams 사용 없음, 128줄은 dashboard 요청용) · `legacy-redirects.ts:131-132` | 결함 (거름 무시) · 저장소 안에 이 주소를 거는 링크는 0곳 |
| D9 | **매장 수수료 개별 설정을 쓰는 곳이 둘.** ① 수수료 정책 › 매장별 탭 ② 매장 운영 상세의 `AdminBusinessCcFeeOverrideEditor`. 둘 다 같은 API(`/api/admin/store-fee-policies`)로 같은 표를 쓴다. ②는 값이 없을 때 임의 기본값 `10` 을 입력칸에 채운다. | `components/admin/business/AdminBusinessCcManageEditors.tsx:420-437,468,488,531` · `components/admin/stores/AdminStoreFeePoliciesPage.tsx:1410-1476` | 중복 쓰기 경로 + 임의 기본값 |
| D10 | **재무 화면에 표준 수수료 7% 가 코드에 박혀 있음.** 이 값으로 「표준 아님」 배지를 판단한다. 실제 요율은 DB 수수료 정책(어드민 편집 가능)이 정한다. 정책 기본값이 7% 가 아니면 모든 주문에 배지가 붙는다. 운영 기본 정책 값은 확인 못 함. | `lib/finance/settlement/settlement-contract.ts:437-443,461` | 위험 (NOT_PROVEN: 운영 정책 값 미확인) |

---

## A. 수수료·정산 (DIPICK › 수수료·정산 vs 결제·정산 › 매장 재무)

### A-1. `/admin/store-fee-policies` 수수료 정책 (DIPICK, status done)
- 화면: `app/admin/store-fee-policies/page.tsx:1-5` → `components/admin/stores/AdminStoreFeePoliciesPage.tsx` (1,902줄). 탭 `industry | stores | relief | verify | history` (`:172`). 주소로 바로 열리는 탭은 `?tab=relief` 하나뿐이다(`:397`).
- 읽기: `GET /api/admin/store-fee-policies/overview` (`:435,483`) → RPC `admin_store_fee_store_page`, `admin_store_fee_active_policy_json` (`app/api/admin/store-fee-policies/overview/route.ts:178,184`), 표 `store_fee_policies`, `store_categories`.
- 쓰기: `POST /api/admin/store-fee-policies` (`:310,356`), `PATCH /api/admin/store-fee-policies/[id]` (`:336,713`). 서버는 `requireSuperAdmin` 으로 막고(`app/api/admin/store-fee-policies/route.ts:3`), CAS 를 쓰며 감사 기록을 남긴다. 삭제는 없고 「종료(deactivate)」만 있다(`:1323-1328`). 이력 탭은 감사 기록이다(`:1632`).
- 앱 반영: DB 수수료 함수가 `store_fee_policies` 를 읽는다(`supabase/migrations/20270510120000_store_commission_cash_ssot.sql:234-260`) → **읽는 곳 있음(코드)**. 운영 PASS 는 NOT_PROVEN.
- 매장 1곳 바로가기: 매장별 탭에 검색 `q` 가 있다(`:374`). 그러나 `?tab=stores` 를 주소로 열 수 없다. `businessCcFeePoliciesHref()` 는 매장 거름 없이 기본 주소만 준다(`business-control-center-links.ts:49-51`). → 매장 1곳의 수수료 줄로 바로 가는 링크 없음(**누락**).
- 분류: **필요 · 배달전용**. 정본(canonical)은 이 화면이다. D9(매장 상세 편집기)는 중복이다.

### A-2. `/admin/store-settlements` 수수료 내역·검토 (DIPICK, status **partial**)
- 화면: `AdminStoreCommissionLedgerPage.tsx` (1,198줄). 업무 카드 4개 + 탭: 전체 거래(ledger) · 매장 캐시(cash) · 취소·환불 검토(review) · 금융 예외(exceptions) · 플랫폼 지급 의무(payable) (`:666-720,755-1026`). 거름: 기간·상태·주문번호·`store_id`.
- 읽기: `/api/admin/store-commission-ledger` (+ `/integrity`, `/payable`, `/cash-ledger`) → RPC `store_commission_ledger_page`, `store_cash_ledger_page`, `store_commission_integrity_report`, `store_commission_breakdown`, `store_platform_payable_page` (`lib/stores/commission/store-commission-contract.ts:106-116`, `load-store-commission-ledger.ts:287,334,401,502,580`).
- 쓰기:
  - 주문 제한 정책: `POST /api/admin/store-commission-ledger/gate` (`:494`). 저장 위치는 `admin_settings` (`store-commission-writer.ts:151,172`).
  - 취소·환불 수수료 결정: `POST …/adjustments` (`:522`) → RPC `admin_decide_store_commission_adjustment`, `requireSuperAdmin` (`app/api/admin/store-commission-ledger/adjustments/route.ts:4-5`). SSOT 와 같다(`docs/store-commission-cash-settlement-ssot.md:12-14,402`).
  - 원장을 직접 고치는 기능은 없다(설계대로).
- 매장 1곳 상세: `?store_id=` 를 지원한다(`:223,315,722-725`). 매장 캐시 표의 줄 버튼으로 그 매장 원장을 연다(`:918`). 매장 운영 상세에서도 `businessCcSettlementsHref` 로 들어온다(`business-control-center-links.ts:28-30`) → **가능**. 단 「매장 재무」 링크는 D3 결함이 있다.
- partial 인 이유: 코드·메뉴 주석에서 찾지 못했다(**확인 못 함**).
- 결함: D3, D4, D7.
- 분류: **필요 · 배달전용 · 수수료 정본**. SSOT 문서가 Admin 정본을 이 화면으로 정한다(`docs/store-commission-cash-settlement-ssot.md:14,402,406`).

### A-3. 결제·정산 › 매장 재무 (공통 재무 작업 공간)

| 화면 | 읽는 원본 | 쓰기 | 다루는 데이터 범위 | 겹침 |
|---|---|---|---|---|
| `/admin/finance` 재무 관제 (`app/admin/finance/page.tsx:6-15`) | `/api/admin/finance/settlement` → RPC `admin_finance_member_ledger` / `admin_finance_store_ledger` / `admin_finance_queue_counts` (`app/api/admin/finance/settlement/route.ts:72,82,92`). 매장 쪽 RPC 는 `admin_finance_store_order_facts`, `business_cash_accounts`, `store_economic_point_accounts`, `coin_withdrawal_requests`, `store_sale_fee_obligations` 를 읽음 (`supabase/migrations/20271202150000_admin_finance_settlement_test_balance.sql:247-518`) | 매장 쪽 쓰기 없음. 회원 포인트 조정만 PATCH (`SettlementMemberPanel.tsx:547-548`) | 회원 + 매장 (공통) | 매장 탭의 수수료 금액이 A-2 와 같은 `store_sale_fee_obligations` 를 다른 RPC 로 다시 보여 줌. 처리 대기 → A-2 로 넘김 (`lib/finance/settlement/settlement-contract.ts:522-523`) |
| `/admin/finance/stores` 매장별 + `/[storeId]` 매장 재무 | `admin_finance_store_activity_page` (`lib/finance/store-index/load-finance-stores-index.ts:14,51`) · `store-statement` 는 A-2 와 같은 `loadStoreCommissionBreakdown` + `loadStorePlatformPayable` (`lib/finance/store-statement/load-store-statement.ts:20-23`) · `daily-statement` → `store_sale_fee_obligations` | 없음 | 매장만 | **A-2 `?store_id=` 와 같은 RPC 를 다시 보여 줌.** 매장 1곳 재무를 보는 화면이 3곳(A-2 `?store_id`, `/admin/finance/stores/[id]`, `/admin/finance?store=`) |
| `/admin/finance/orders` 주문별 금액 추적 | `/api/admin/finance/order-money-chain` (`AdminFinanceOrderDetailView.tsx:30-31`) | 없음 | 매장 주문만 | 「수수료는 A-2」 안내 링크 (`AdminFinanceOrdersIndexView.tsx:52`). 재무 상단 탭 이름은 「주문별 정산」(`lib/finance/routes.ts:245`)으로 사이드바와 다름 |
| `/admin/finance/outstanding` 수수료 / 미납 | 표 `store_sale_fee_obligations` 직접 조회 + RPC `admin_finance_outstanding_sums` (`app/api/admin/finance/outstanding/route.ts:27-40`) | 없음 | 매장만 | **A-2 「매장 캐시」 미납과 같은 표.** 정본은 A-2(SSOT). D7 |
| `/admin/finance/transactions` (`?wallet=COIN|CASH`) | `load-unified-transactions` → `business_cash_ledger`, `store_economic_point_ledger` (`lib/finance/unified-transaction/load-unified-transactions.ts:14-15,127,159`) | 없음 | 매장 지갑만 (회원 Point 는 `/admin/points/ledger` 로 넘김, `AdminFinanceTransactionsView.tsx:131`) | A-2 「캐시 거래」 탭(`store_cash_ledger_page`)과 Cash 원장 내용이 겹침 |
| `/admin/finance/ads` 광고 지출 | `admin_finance_ad_funding_page` 와 배달 BC 자금 표 (`lib/finance/ad-funding-trace/load-ad-funding-trace-page.ts:75-201,244`) | 없음 | delivery · partner · platform_popup · community · trade (**공통**) | 「매장 재무」 아래 있지만 회원 광고(거래·커뮤니티)도 포함. 위치·이름 불일치 |
| `/admin/finance/withdrawals` 출금 | `/api/admin/coin-withdrawals` (`AdminCoinWithdrawalsPanel.tsx:88,129`) | 승인/반려 POST | 매장 Coin | 없음 |
| `/admin/finance/settings` 재무 설정 | `/api/admin/finance/conversion-policy` GET/PATCH (`AdminFinanceSettingsView.tsx:34,90`) → `business_cash_conversion_rate_history` | PATCH (사유 + 감사) | 매장 Cash 전환 | 없음 |

**A 결론**
- 수수료(부과·결정·미납·지급 의무)의 정본은 **DIPICK `/admin/store-settlements`** 다. 쓰기는 이 화면에만 있다. 결제·정산 쪽은 읽기 전용으로 같은 표·같은 RPC 를 다시 보여 준다(중복 보기).
- DIPICK 에서 매장 1곳의 수수료·정산을 볼 수 있다: `/admin/store-settlements?store_id=`. 그런데 매장 1곳의 **수수료 정책 줄**로 바로 가는 링크는 없다(A-1 누락). 「매장 재무」 바로가기는 매장 거름을 잃는다(D3).
- `매장 재무` 하위 메뉴 7개 중 6개는 매장(=배달) 데이터만 다룬다(배달전용 데이터). 「광고 지출」 하나만 공통이다. Owner 규칙(회원/매장 장부 분리)상 재무 작업 공간에 두는 것은 맞다. 다만 DIPICK 쪽에서 매장 단위 drill-down 링크가 정확해야 한다(D3).
- 상품권의 매장 정산(`gift_certificate_revenue_ledger`)은 「플랫폼 운영 › 상품권 관리 › 정산 탭」에만 있다(`components/admin/gift/AdminGiftOpsCenter.tsx:23-30`). 배달 정산의 일부(매장 몫)가 재무에도 DIPICK 에도 없는 셈이다(SSOT `:233` 이 별도 레일로 정의). → C 절 참고.

---

## B. 화면 구성 (DIPICK › 화면 구성)

### B-1. `/admin/delivery-screens` DIPICK 화면 구성 (done)
- 화면: `AdminDeliveryScreensHub.tsx:25-49`. 탭은 `home | browse | taxonomy | launch` 4개다(파일 머리 주석 `:5` 은 3개라고 적혀 있어 다름). 탭 이름은 인라인 글자다(D6).

| 탭 | 편집 컴포넌트 | API / 저장 위치 | 고객 앱이 읽는 곳 | 판정 |
|---|---|---|---|---|
| 홈 화면 | `AdminStoresHomeShelvesEditor` + `AdminDeliveryAdHomePolicyPanel` (`DeliveryScreensHomeTab.tsx:18-19`) | `PUT /api/admin/stores-home-shelves` → RPC `save_store_composition_policy_surface_cas` (`lib/stores/composition/stores-composition-policy-db.ts:153`) · 휴식 전 배너 `PUT /api/admin/stores-home-before-rest-banner` (같은 composition 정책) | `app/api/stores/home-feed/route.ts` ← `stores-composition-home-feed-meta.ts` · `app/api/stores/home-before-rest-banners` | 읽는 곳 있음(코드). 실제 화면은 NOT_PROVEN |
| 업종 목록 화면 | `AdminStoresCategoryPolicyEditor` (`DeliveryScreensBrowseTab.tsx:18`) | `PUT /api/admin/stores-category-policy` → RPC `save_store_browse_scope_policy_cas`, 표 `store_browse_scope_policy` (`lib/stores/product/stores-browse-scope-policy-db.ts:67,132`) | `app/api/stores/browse/route.ts`, `browse-top-banners/route.ts` (`stores-browse-scope-customer-meta`) | 읽는 곳 있음(코드). 탭 이름 인라인(D6) |
| 업종 분류 | `AdminStoreTaxonomyManager` (`DeliveryScreensTaxonomyTab.tsx:9,38`) | `/api/admin/stores/taxonomy` GET/PATCH/POST → `store_categories`, `store_topics` | `app/api/stores/taxonomy` | 읽는 곳 있음. **`?menu=stores` 화면과 같은 컴포넌트(D5)** |
| 배달 오픈 관리 | `DeliveryScreensLaunchTab.tsx:219-343` | `/api/admin/delivery-launch` GET/PUT (super admin, CAS, 감사) + 이미지 업로드 + 검토자 추가/삭제 | `app/api/stores/launch-state`, `app/api/me/stores`, `app/api/me/store-orders`, 홈 피드 판매 가드 | 읽는 곳 있음. 감면 링크 `/admin/store-fee-policies?tab=relief` (`:543`) 동작함 |

- 흡수된 옛 주소(matchPaths `admin-menu.ts:682-687`): `/admin/stores-home-shelves`, `/admin/stores-category-policy` 는 **이동 없이 단독 화면**이다(D5). `?menu=stores` 는 업종 분류와 D2 설정을 함께 가진 단독 화면이다.
- 분류: **필요 · 배달전용**. 옛 주소 3개는 **중복** → 허브 탭으로 이동시키는 것이 맞다. 단 D2 설정(소요시간 기준)을 먼저 허브나 「배달 설정」으로 옮겨야 한다. 안 그러면 그 설정을 고칠 곳이 사라진다.

### B-2. `/admin/delivery-menus` 메뉴 관리 (done)
- 화면: `AdminDeliveryMenusPage.tsx` (1,160줄), API `components/admin/stores/delivery-menus/delivery-menus-admin-api.ts:16-17`.
- 쓰기: `/api/admin/stores/delivery-menus` GET/POST/PATCH/DELETE → `delivery_menus`, `delivery_menu_defaults`, `delivery_menu_shortcuts`, `delivery_menu_store_overrides` (`app/api/admin/stores/delivery-menus/route.ts:73-408`). 아이콘 업로드 `/api/admin/stores/taxonomy/upload-image`.
- 앱 반영: `loadDeliveryMenus` 를 `app/api/stores/browse/route.ts`, `app/api/stores/taxonomy/route.ts` 가 쓴다 → 읽는 곳 있음(코드).
- 결함: 언어 삼항 `ko ? … : …` 으로 키를 고르는 줄이 다수다(`:321,356,508`). 키는 쓰지만 i18n SSOT 의 「언어 삼항 신규 금지」에 걸린다(기존 코드라면 허용 개수 안인지는 확인 못 함).
- 분류: **필요 · 배달전용**.

### B-3. 하단 메뉴 `/admin/stores/bottom-nav` 와 `/admin/delivery/bottom-nav`
- 실제 화면은 하나다. `/admin/delivery/bottom-nav` 는 `/admin/stores/bottom-nav` 로 영구 이동한다(`app/admin/delivery/bottom-nav/page.tsx:1-5`). 메뉴도 matchPath 로 묶여 있다(`admin-menu.ts:739-744`). → 주소 2개는 중복 아님(옛 주소 이동).
- 화면 `components/admin/delivery/AdminDeliveryBottomNavPage.tsx`: 추가·수정·삭제·순서·가운데 지정을 사유와 감사 기록을 남기며 한다(`app/api/admin/stores/bottom-nav/route.ts:38-263`).
- **D1: 고객 앱이 이 저장값을 읽지 않음.** → 「앱에 나온다」는 **FAIL**(원인: 고객 하단 탭은 코드 고정, 로더를 부르는 곳 0). 고칠지(로더 연결) 지울지(메뉴 제거)는 Owner 결정이 필요하다. 지금 상태로는 운영자가 저장해도 아무 변화가 없다.
- 분류: 현재 **불필요(효과 없음)** 또는 **연결 누락**. 배달전용.

### B-4. 숨김 `/admin/stores-composition-policy`
- 주인 없는 화면(orphan)이 **아니다**. `/admin/stores-home-shelves` 로 영구 이동한다(`app/admin/stores-composition-policy/page.tsx:1-5`). 다만 도착지도 흡수된 옛 화면이라, 허브(`/admin/delivery-screens?tab=home`)가 아니라 옛 단독 화면으로 간다.
- API `/api/admin/stores-composition-policy` 는 아직 쓰인다(홈 정책 패널 GET `AdminDeliveryAdPlacementPolicyPanel.tsx:51`). 화면만 없어진 것이다.
- 메뉴 제목 표에 `stores-composition-policy`, `store-insertions-control`, `store-banner-ads-control`, `store-point-charges-admin`, `store-point-policies-admin` 키가 남아 있다. 메뉴 트리에는 이 키들이 없다(`admin-menu.ts:148,158,300,306,321`). → 쓰이지 않는 제목 키(정리 대상, 동작 영향 없음).

---

## C. DIPICK 밖에 있는 배달 관련 메뉴

| 메뉴 (위치) | 데이터·API | 쓰기 동작 | 다루는 서비스 | 분류 |
|---|---|---|---|---|
| 쿠폰 운영 `/admin/store-coupon-control` (플랫폼 운영) | `/api/admin/store-coupons` → `store_coupon_campaigns`, `coupon_user_entitlements`, `coupon_audit_events` (`app/api/admin/store-coupons/route.ts:43-232`) | POST 생성, PATCH 승인/반려(사유 필수)/일시정지/재개 (`:189-240`). 삭제는 없고 상태 전환만 | 매장 쿠폰만. 고객 쪽 `app/api/me/store-coupons`, `app/api/me/store-orders`, `lib/stores/**` | **배달전용** → DIPICK 「혜택·프로모션」 구역이 있어야 할 자리. 메뉴 제목 키 `delivery-section-promotions` 는 정의만 있고 트리에는 없음(`admin-menu.ts:291`) |
| 상품권 관리 `/admin/gift-certificates` | 탭 8개 (`AdminGiftOpsCenter.tsx:23-30`): 상품·신청·발급·사용·정산·내역·감사 | 패널별 | 메신저 선물(`lib/community-messenger/**`) + 매장 사용·정산(`lib/stores`, `lib/business`) → **공통** | 필요 · 공통. 단 「정산」 탭(매장 몫 정산)은 배달 정산의 일부인데 재무에도 DIPICK 에도 링크 없음 → DIPICK·재무에서 들어올 링크 **누락** |
| 기획 프로모션 `/admin/store-discovery` | `/api/admin/store-discovery/campaigns` GET/POST/PATCH (`route.ts:46,79,115`) | 등록·수정(오른쪽 서랍) | 매장 캠페인만, 고객 쪽 `lib/stores/stores-home-composer.ts`, `build-browse-category-promo-line.ts` | **배달전용** (DIPICK 소속이 맞음) |
| 이벤트 `/admin/platform-events` | `platform_events` + `platform_promotion_distributions` (`app/api/admin/platform-events/route.ts:99-263`, `[eventId]` GET/PATCH/DELETE) | 생성·수정·삭제 | `?domain=` 으로 서비스별 거름(`lib/platform-events/admin-event-domain-scope.ts:18-47`) → **공통** | 필요 · 공통 |
| 사장님 이벤트 신청 `/admin/platform-event-owner-requests` | `platform_event_owner_requests` → 승인 시 `platform_events` draft 생성 (`lib/platform-event-owner-requests/admin-review.ts:88-138`, `map-row.ts:82`) | 승인·반려 | 매장 사장님 신청만(`source_store_id`) | **배달전용** 큐인데 「플랫폼 운영」에 있음 |
| 광고·배너 배달 부분 `/admin/advertising/ads?domain=delivery` | 광고 콘솔 공통 | 공통 콘솔 | 공통 | 필요 · 공통. `/admin/advertising?domain=delivery` 는 거름 무시(D8) |
| 옛 `/admin/delivery-ads/**` | `page`→`/admin/advertising`, `manage`→`ads?domain=delivery`, `inventory`→`placements?domain=delivery`, `first-party/new`→`new/delivery_banner`, `[campaignId]`→수정 화면, `cash-charges`·`commercial-settings` 이동 (`lib/admin/ads-console/legacy-redirects.ts:131-140`) | — | — | 이동 정상(코드). `[campaignId]/creative` 는 이동 없이 배너 스튜디오 화면 그대로 (`app/admin/delivery-ads/[campaignId]/creative/page.tsx`) |
| `/admin/delivery-ads/partner` (이동 아님) | Partner 월정액 **가입 매장 관리** 화면: `/api/admin/delivery-ads/partner/memberships` GET/POST → partner config·membership 표 (`AdminDeliveryAdPartnerMembershipsView.tsx:102,166`, `lib/stores/advertising/delivery-ad-partner-membership-writer.ts:127,140`). 맨 위에 「가격은 상품·가격」 안내(`ADS_CONSOLE_EDITOR_SCREENS.partner`, `legacy-redirects.ts:233-238`) | 가입 상태 변경 POST | 매장만 | **배달전용**. 사이드바 항목이 없고 「상품·가격」 matchPath 로만 강조된다(`admin-menu.ts:1306`). 들어오는 링크는 쓰이지 않는 `AdminDeliveryAdCommercialSettingsView`(어느 page 도 import 안 함)와 같은 화면군 안의 탭(`AdminDeliveryAdsSectionNav.tsx:34`)뿐 → 운영자가 찾아 들어갈 길 **누락** |
| 고객지원 › 매장 문의 (조회) `/admin/support?view=store_inquiries` vs DIPICK `/admin/store-inquiries` | 둘 다 같은 `GET /api/admin/store-inquiries` → 표 `store_inquiries` (`AdminSupportStoreInquiriesPanel.tsx:70`, `AdminStoreInquiriesPage.tsx:81`, `app/api/admin/store-inquiries/route.ts:17-64`) | 둘 다 조회만. API 에 GET 만 있음 → 부적절 문의 숨김·삭제 수단 없음 | 매장만 | 고객지원 쪽 **중복**(정본은 DIPICK). 둘 다 숨김 동작 **누락** |
| telRING › 배달 주문 `/admin/chats?type=store_order` vs DIPICK `/admin/order-chats` | 메신저 방 목록(`/api/admin/community-messenger/rooms?type=store_order`) vs RPC `admin_store_order_chats_page` (`lib/admin-delivery-orders/list-admin-store-order-chats.ts:95`) | 둘 다 조회. 주문 채팅 열기는 `/admin/stores/orders/{id}/chat` 하나 (`app/admin/order-chats/page.tsx:10-15`) | 매장 주문 채팅 | telRING 쪽은 「전체 채팅」의 유형 거름이라 공통 관제로 유지 가능. 다만 다른 RPC 로 같은 방을 두 번 나열 → **중복 보기**. 정본은 DIPICK |
| 숨김 `/admin/store-banner-ads` | `/admin/delivery-ads/manage` → `/admin/advertising/ads?domain=delivery` (2단 이동) (`app/admin/store-banner-ads/page.tsx:4-6`) | — | — | 이동 정상(2단) |
| 숨김 `/admin/store-insertions` | `?focus=coupons` → 쿠폰 운영, 그 외 → 위와 같은 2단 이동 (`app/admin/store-insertions/page.tsx:10-15`) | — | — | 이동 정상 |
| 숨김 `/admin/store-point-charges`·`-policies`·`/admin/store-points` | 모두 `/admin/store-point-ledger` → `/admin/finance/transactions?wallet=COIN` (2단) | — | — | 이동은 됨. 단 「정책」·「충전」이 Coin 원장으로 가는 것은 의미가 맞지 않는다(정책은 `/admin/finance/settings`, 충전은 광고 충전 승인 쪽이 맞을 것으로 보임 — **확인 못 함**, 옛 화면 정의 미확인) |

---

## D. 분류 총표

| 화면 | 분류 | 공통/배달전용 | 정본 여부·조치 방향(제안) |
|---|---|---|---|
| `/admin/store-fee-policies` | 필요 | 배달전용 | 정본. 매장 1곳 바로가기(`?tab=stores&q=`) 누락 |
| `/admin/store-settlements` | 필요 | 배달전용 | 수수료 정본. D3·D4·D7 |
| `/admin/finance` (매장 탭) | 필요(읽기) | 공통 | A-2 와 같은 표를 읽기만 함 |
| `/admin/finance/stores`, `/[storeId]` | 중복(읽기) | 데이터는 배달전용 | A-2 `?store_id` 와 같은 RPC |
| `/admin/finance/orders` | 필요 | 데이터는 배달전용 | 재무 탭 이름 불일치(D6) |
| `/admin/finance/outstanding` | 중복 | 데이터는 배달전용 | A-2 매장 캐시 미납과 같은 표 |
| `/admin/finance/transactions?wallet=COIN|CASH` | 필요 | 데이터는 배달전용 | Cash 는 A-2 캐시 거래와 겹침 |
| `/admin/finance/ads` | 필요 | 공통 | 「매장 재무」 아래 있으나 회원 광고 포함 |
| `/admin/finance/withdrawals`, `/settings` | 필요 | 데이터는 배달전용 | — |
| `/admin/delivery-screens` | 필요 | 배달전용 | 정본 |
| `/admin/stores-home-shelves`, `/admin/stores-category-policy` | 중복 | 배달전용 | 허브 탭으로 이동 대상 |
| `/admin/stores/application-settings?menu=stores` | 중복 + D2 숨은 설정 | 배달전용 | 소요시간 기준을 먼저 옮긴 뒤 이동 |
| `/admin/stores-composition-policy` | 불필요(이동만) | — | 도착지를 허브로 바꾸는 것이 맞음 |
| `/admin/delivery-menus` | 필요 | 배달전용 | — |
| `/admin/stores/bottom-nav` (+`/admin/delivery/bottom-nav` 이동) | 효과 없음(D1) | 배달전용 | 연결 또는 제거 — Owner 결정 필요 |
| 쿠폰 운영 | 필요 | 배달전용 | DIPICK 「혜택·프로모션」으로 이동 또는 DIPICK 링크 |
| 상품권 관리 | 필요 | 공통 | 정산 탭으로 들어올 링크 누락 |
| 기획 프로모션 | 필요 | 배달전용 | DIPICK 소속이 맞음 |
| 이벤트 | 필요 | 공통 | — |
| 사장님 이벤트 신청 | 필요 | 배달전용 | DIPICK 소속이 맞음 |
| `/admin/delivery-ads/partner` | 필요 | 배달전용 | 메뉴 진입로 누락 |
| `/admin/support?view=store_inquiries` | 중복 | 배달전용 데이터 | 정본은 DIPICK. 숨김 동작 누락(둘 다) |
| `/admin/chats?type=store_order` | 중복 보기 | 공통 채팅 관제의 거름 | 정본은 DIPICK |
| 숨김 이동 주소들(store-banner-ads·insertions·store-point-*) | 불필요(이동만) | — | 2단 이동, 동작함 |

---

## E. 확인 못 한 것 (NOT_PROVEN / 확인 못 함)
- 위 모든 「앱 반영」은 **코드에 읽는 곳이 있다**는 뜻일 뿐이다. 운영 화면에 실제로 나오는지는 확인하지 않았다(운영 사이트·DB 미접속).
- `store-settlements` 가 메뉴에서 `partial` 인 이유: 코드·주석에서 찾지 못함.
- 운영 기본 수수료 정책 요율(D10 위험 판정에 필요): DB 미조회.
- `store-point-*` 옛 화면의 원래 용도와 맞는 이동 대상: 옛 정의를 확인하지 못함.
- `AdminDeliveryMenusPage` 등의 언어 삼항이 `check:i18n-quality` 허용 개수 안인지: 검사를 실행하지 않음.
- 참고(범위 밖, 보고만): `lib/currency/sale-fee-writer.ts` 의 TS 수수료 부과 함수 3개는 부르는 곳이 0이다(죽은 코드). SSOT 「수수료는 DB 트리거만」과 충돌할 여지가 있지만, 실행되지 않으므로 지금 영향은 없다.

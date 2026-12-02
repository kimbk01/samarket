# DIPICK 어드민 감사 A — 대시보드·매장 영역 (읽기 전용 코드 감사)

- 기준 트리: `wt-dlv` (origin/main 분리 워크트리). DB 조회·사이트 열기 없음 — **전부 코드 근거**. 운영 화면·데이터로 확인한 것은 없음(운영 판정은 전부 NOT_PROVEN).
- 경로 표기: `C/` = `components/admin/`, `L/` = `lib/`, `A/` = `app/api/admin/`.
- 메뉴 상태 `status:"partial"` 은 사이드바에 표시되지 않는 메타값(`C/admin-menu.ts:24` 타입만, 사이드바 사용처 없음) — 「미완」 표식으로만 남아 있음.

---

## 1. /admin/delivery — DIPICK 대시보드

| 항목 | 내용 |
|---|---|
| 목적·화면 | 현재 상태(매장 수·영업 중·영업 종료·운영 제한) / 지금 처리할 일 / 도메인 건강(오늘 주문·진행·배달 중·취소·환불 요청) / 위험(7일 초과 미종결 등) / 바로가기 8개 / 관련 화면 7개 (`L/admin/domain-dashboard/load-delivery-domain-dashboard.ts:78-199`, 셸 `C/domain-dashboard/AdminDomainDashboardShell.tsx`) |
| 데이터 | `loadDeliveryMetrics(sb)` → 지표 단일 정의 `L/admin/metrics/delivery-metrics.ts` (처리 대기 레지스트리 `admin_action_queue` 카테고리 + `store_orders`·`business_ops_kpi`·`delivery_operation_alert_actions` 직접 집계) |
| 동작 | 읽기 전용 (쓰기 없음, 파일 주석 :5). 모든 지표는 목록 화면(필터 포함)으로 이동 |
| 링크 | 확인한 대상 모두 존재: `/admin/business`(+`?open=`·`?restriction=` 필터 지원 `C/business/AdminBusinessListPage.tsx:56-65`), `/admin/stores`, `/admin/stores/orders`, `/admin/store-products`, `/admin/ops-console`, `/admin/delivery-operations`, `/admin/stores-home-shelves`, `/admin/store-settlements`, `/admin/support`, `/admin/finance`, `/admin/notifications`. **예외: 「배달 광고」 → `/admin/delivery-ads/manage#action-required` (:151) 는 리다이렉트 전용 옛 주소** (`app/admin/delivery-ads/manage/page.tsx:9-14` → 전체 광고) |
| 중복 | 「재무 현황」 `/admin/finance#action-required`(:172) 와 「매장 재무 명세서」 `/admin/finance`(:179) 가 **같은 화면** — 바로가기 2개가 한 화면 |
| 결함 | ① `recent: []` 고정(:197) → 「최근 활동」 구역이 **항상 안 나옴**(셸 :274 조건) ② 제목 `${B.DIPICK} 대시보드` 한국어 리터럴(:80) ③ 바로가기·관련 화면 `labelKo/labelEn` 인라인 한·영 쌍 16곳(:91-194) ④ 직접 지표 라벨 인라인 한국어 17곳(`delivery-metrics.ts:123,141,152,182,193,204,215,228,239,250,261,272,286,297,308,319` 등) — i18n SSOT(키만 사용) 위반 ⑤ **지표 누락**: 메뉴·상품 검수 대기, 숨김/신고 리뷰, 입점 계약 재동의 필요, 매장 문의 미답변(위험 구역에만 관찰용), 고객(주문자) 관련 지표 전무 |
| 분류 | **필요** (단, 위 누락·빈 구역 보완 필요) |

---

## 2. /admin/stores — 입점 심사

| 항목 | 내용 |
|---|---|
| 목적·화면 | 실매장 입점 신청 처리 시트 (`C/stores/AdminStoresPage.tsx:1-10`). 상태 칩+건수(:297-314), 검색(:325-334), 정렬(신청일·상태 :263-284), 서버 페이지(:503-511). 열: 신청일·매장·업종/주제·신청자·연락처(인증 여부)·지역·승인·판매·처리자/처리일·조치(:358-367) |
| 데이터 | `GET A/stores/route.ts` `scope=review`(샘플 제외, :113-123) — `stores`·`profiles`·`store_sales_permissions`·`audit_logs`(결정 기록) |
| 동작 | 행 클릭 = 심사 드로어(`AdminStoreReviewPanel`, :516-551). 승인·반려 행 버튼(:465-488) → `PATCH A/stores/[id]` → `L/admin-business/execute-admin-store-patch-action.server.ts` 가 실제 `stores`·`store_sales_permissions` 갱신: start_review·approve·reject·request_revision·reopen·suspend·resume(:211-362), set_launch_free_until(:371-434, `store_launch_free_overrides`), confirm_core_info_reverified(:451), set_owner_identity_editable(:498), set_store_visible(:515), featured(:575), memo(:603), name(:619), taxonomy(:633), contact(:656), location(:713), hours(:806), delivery flags(:826), radius(:868), distance(:904), 판매 승인/반려/중지(:1004-1041). **모두 실제 쓰기 확인 (stub 아님)** |
| 링크 | 드로어 「상세」 → `/admin/business/{id}` (:529, 존재) |
| 중복 | `/admin/business` 와 같은 `stores` 표지만 범위가 다름(심사 = 실매장 신청). 부분 중복 — 정상 분리 |
| 결함 | ① 실매장 **삭제 없음**(삭제는 샘플만 `A/stores/sample-delete/route.ts:28`) — 정지·숨김으로 대체 ② 화면이 `stores` 표 전체 `postgres_changes` 구독(:207-210) — 관리자마다 모든 매장 변경을 받음(요청 예산 관점 확인 필요, 미측정) |
| 분류 | **필요** |

---

## 3. /admin/stores/partner-agreements — 입점 계약

| 항목 | 내용 |
|---|---|
| 목적·화면 | 매장별 입점·수수료 계약 동의 현황, 조회 전용 (`C/stores/AdminStorePartnerAgreementsPage.tsx:37-40`). 필터 칩 승인 대기/승인/재동의 필요/전체(:96-100). 열: 매장·사장님·업종·버전(재동의 배지)·동의일·무료 종료일(개별 조정)·이후 요율·출시 정책·심사 상태(:121-129) |
| 데이터 | `GET A/stores/partner-agreements/route.ts` → `L/stores/partner/load-admin-store-partner-agreements.server.ts` (`stores` 최대 500 :27·53, `store_partner_agreements`, `store_launch_free_overrides`, `store_fee_policies`, `profiles`) |
| 동작 | 없음 (조회 전용). 무료 종료일 조정은 입점 심사 드로어의 `set_launch_free_until` 에서만 |
| 링크 | 매장명 → `/admin/stores?q={매장명}` (:140). **결함: 입점 심사 기본 상태가 「승인 대기(actionable)」(`AdminStoresPage.tsx:74`, `L/admin/list-query/admin-list-query.ts:162` 상태 없으면 기본값)라 승인 완료 매장은 이 링크로 열면 목록에 안 나옴.** 매장 운영 상세(`/admin/business/{id}`)로 가는 링크 없음 |
| 결함 | ① 페이지·검색 없음, 500건 잘림 안내만(:107-109) ② 행 클릭 상세 없음 ③ 위 링크 오도착 |
| 분류 | **필요** (링크·페이지 보완) |

---

## 4. /admin/stores/owner-notices (+create, [id]/edit) — 매장 공지

| 항목 | 내용 |
|---|---|
| 목적·화면 | 사장님 전용 운영 공지 목록 (`C/stores/AdminStoreOwnerNoticesPage.tsx:35-39`). 열: 고정·제목·대상·상태(게시/예약/종료/숨김/보관)·게시일(기간)·읽음/대상·알림 결과(:128-134) |
| 데이터 | `GET A/stores/owner-notices/route.ts` → `L/notices/admin-owner-notices.server.ts` (`app_notices` audience≠all, `customer_center_content_views`, `audit_logs`). 최대 200건(`L/notices/admin-owner-notices-model.ts:25`) |
| 동작 | 작성 `POST A/app-notices`, 수정 `PATCH A/app-notices/[id]`(`C/app/AdminAppNoticeForm.tsx:254-259`), 노출 on/off = 폼 `is_active`(:572), 사장님 알림 `POST .../notify-owners`(:281). **삭제 API 없음**(`[id]/route.ts` 에 GET·PATCH 만). API 는 보관(`archived` :129-130)을 지원하나 **폼·목록에 보관 버튼 없음** |
| 링크 | 제목 → `/admin/stores/owner-notices/{id}/edit` (존재) |
| 중복 | 회원 「공지관리」 `/admin/app/notices` 와 같은 `app_notices` 표·같은 쓰기 API지만 GET 이 audience=all 만 줌(`A/app-notices/route.ts:84`) → 정상 분리, 중복 아님 |
| 결함 | ① 삭제·보관 UI 누락 ② 목록에서 바로 숨김 불가(편집 화면 들어가야 함) ③ 페이지·검색 없음(200건 잘림) |
| 분류 | **필요** |

---

## 5. /admin/business (+[id], [id]/sample-menu/**) — 매장 운영

### 5-1 목록
| 항목 | 내용 |
|---|---|
| 화면 | KPI 칩 8개(전체·영업·종료·대기·제한·진행·정산·신고, `C/business/AdminBusinessFilterBar.tsx:72-128`), 필터 q·승인·영업·주문가능·배달·정산·신고·제한·업종·지역·유형(실/샘플/레거시)·노출·정렬(:12-44), 목록/카드 보기. 열: 매장·사장님·영업·주문/배달·오늘·크레딧·정산·평점·신고·최근 주문·관리(`C/business/AdminBusinessTable.tsx:300-310`) |
| 데이터 | `GET A/business/ops-list/route.ts` → `L/admin-business/load-admin-business-list.ts` RPC `admin_business_ops_store_scan`(:231,245) + `store_orders`·`stores`·`profiles` |
| 동작 | 행 숨김/노출(`set_store_visible`, `AdminBusinessListPage.tsx:310-348` — 실제 쓰기), 일괄(노출·영업·시간·반경·추천 `POST A/stores/bulk`, `L/admin-business/admin-store-bulk.ts:54-86`), 결과 전체 선택, 샘플 삭제 드로어(실매장 삭제 불가) |
| 링크 | 매장명·「상세」 → `/admin/business/{id}`(Table :119, :166), 사장님 → `/admin/users/{ownerId}`(:324-325) — 모두 존재 |

### 5-2 상세 `/admin/business/[id]` (= 매장 1곳 종합 화면)
| 항목 | 내용 |
|---|---|
| 화면 | 탭 12개: 개요·기본·영업시간·메뉴·주문·배달·포인트·수수료·정산·리뷰·신고·기록 (`C/business/AdminBusinessDetailPage.tsx:92-105`) |
| 데이터 | `GET A/stores/[id]` → `L/admin-business/load-business-control-center-detail.ts` (`stores`·`profiles`·`store_sales_permissions`·`store_fee_policies`·`audit_logs`·`store_orders`·`store_products`·`store_sale_fee_obligations`), `GET A/stores/[id]/hub-summary` (`store_inquiries`·`user_moderation_events`·`audit_logs`) |
| 직접 편집 가능 | 심사·판매·정지, 추천, 업종, 연락처, 위치, 메모(`set_admin_memo` :498), 영업시간, 영업/배달/포장 플래그, 배달 반경 예외, 수수료 예외, 빠른 조치(임시 휴무·재개·판매 제한 :587-595), 입점 계약 블록(`AdminStoreReviewPanel.tsx:518`), 최근 신고 목록(:781) |
| **링크만 있는 탭** | 메뉴·주문·포인트·정산·리뷰 탭은 요약 카드 + 다른 화면 링크뿐(:857-884) — 매장 상세 안에서 목록·처리 불가 |
| 누락 | **쿠폰**: 매장 상세 어디에도 쿠폰 링크·요약 없음(`components/admin/business` 전체 grep `coupon` 0건). 쿠폰 화면은 `store_id` 필터를 지원(`C/stores/AdminStoreCouponControlPage.tsx:56`)하는데 연결 안 됨. 광고는 `/admin/advertising?store_id=` 링크(리다이렉트로 필터 유지 `L/admin/ads-console/legacy-redirects.ts:85,148`) |
| 링크 검증 | `L/admin-business/business-control-center-links.ts` 의 대상 경로 모두 존재(by-store·store-orders·audit-logs·store-settlements·cancellations·refunds·finance/transactions·advertising·support·users/[id]), 각 화면이 `store_id` 를 읽음(products :64, reviews :39, reports :65, inquiries :55, 주문 ops `admin-store-order-ops-contract.ts:279`, 정산 `AdminStoreCommissionLedgerPage.tsx:223`). **결함**: 「입점 심사」 링크 `businessCcEntryReviewHref` → `/admin/stores?q=이름`(Panels :696) — 2-3절과 같은 이유로 승인 매장은 안 나옴. 「캐시 충전 요청」 → `/admin/delivery-ads/cash-charges`(리다이렉트 전용, `app/admin/delivery-ads/cash-charges/page.tsx:5-11`; 사용 :Panels 676, Overview 469, HubSummary 208). `businessCcDeliveryAdsHref` 는 테스트에서만 쓰는 **죽은 코드** |

### 5-3 샘플 메뉴 `/admin/business/[id]/sample-menu/**`
| 항목 | 내용 |
|---|---|
| 화면 | 사장님 메뉴 편집 컴포넌트 재사용(허브·카테고리·상품 new/edit, `C/business/AdminSampleMenuShell.tsx:256-272`), 라우트 4개 모두 존재 |
| API | `A/stores/[id]/sample-catalog/**` — 섹션 GET/POST/PATCH/DELETE/순서 PUT, 상품 GET/POST/PATCH, 이미지 업로드. **상품 DELETE 핸들러 없음**(섹션만 삭제 가능) |
| 분류 | **필요** (샘플 전용) |

---

## 6. /admin/store-products — 메뉴·상품 검수 (menu `partial`, `admin-menu.ts:552`)

| 항목 | 내용 |
|---|---|
| 화면 | 상태 필터 판매/임시/숨김/차단/품절(`C/stores/AdminStoreProductsPage.tsx:55-61`), 검색, store_id 딥링크, 열: 상품·매장·상태·검수·조치(:278-282), 상세 드로어 |
| 데이터 | `GET A/store-products/route.ts` (`store_products`, `stores`), 페이지 없으면 `limit(400)`(:47) |
| 동작 | `PATCH A/store-products/[productId]` 실제 `store_products` 갱신(:121-122): 차단·숨김·품절·활성·검수 반려·이름 수정·가격 수정(행 버튼 :183-226), 검수 승인은 **드로어에만**(:377-381). 삭제 없음(`L/stores/admin-store-product-ops.ts:12` 에 delete 없음, 테스트 :12) |
| 링크 | 매장 → `/admin/business/{id}` (:308) |
| 결함 | ① **「검수」 메뉴인데 검수 대기(admin_review_status) 필터가 없음** — 필터는 product_status 만(:55-61, API :42-44). 검수 대기 상품만 모아 볼 수 없음 ② 확인 문구 `PRODUCT_ACTIONS` 한국어 리터럴 8줄(:33-40) ③ 드로어 기술 정보에 원시 상태값 노출(:439) ④ 옵션·사진·설명 등 메뉴 상세 편집 없음(이름·가격만) |
| 분류 | **필요** (검수 대기 필터 누락) |

---

## 7. /admin/store-inquiries — 매장 문의

| 항목 | 내용 |
|---|---|
| 화면 | 고객→매장 문의 목록, 미답변(`status=open`) 보기, store_id 딥링크(`C/stores/AdminStoreInquiriesPage.tsx:51-55`). 열: 매장·상태·유형/작성자·일시·문의·사장님 답변(:141-146) |
| 데이터 | `GET A/store-inquiries/route.ts` (`store_inquiries`, `stores`) |
| 동작 | **없음 — 조회 전용** (답변은 사장님 몫, 지원 패널 주석 `C/support/AdminSupportStoreInquiriesPanel.tsx:16`). 숨김·삭제·종결·에스컬레이션 처리 불가 |
| 링크 | 매장 → `/admin/business/{id}`. 작성자(from_user_id)는 기술 정보에만(:166) — 회원 상세 링크 없음 |
| 중복 | **`/admin/support?view=store_inquiries` (고객지원 › 매장 문의 (조회)) 와 같은 API·같은 표** (`AdminSupportStoreInquiriesPanel.tsx:70`) — 완전 중복 |
| 결함 | 검색·유형·기간 필터 없음 |
| 분류 | **필요** (DIPICK 쪽 유지) / 고객지원 쪽 **중복** |

---

## 8. /admin/store-reports — 매장 신고 (menu `partial`, `admin-menu.ts:564`)

| 항목 | 내용 |
|---|---|
| 화면 | 신고 목록, 처리 대기(`status=open`) 보기·store_id 딥링크만, 필터 UI 없음(`C/stores/AdminStoreReportsPage.tsx:62-65`). 열: 매장/대상·상태·사유/신고자·일시·내용·처리(:254-259) |
| 데이터 | `GET A/store-reports/route.ts` (`store_reports`, `stores`, `store_products`) |
| 동작 | 기각·조치 완료 `PATCH A/store-reports/[reportId]` → `store_reports` 갱신(:67-75, open 일 때만) — 실제 쓰기. 매장 정지는 매장 상세로 이동 링크(:340) |
| 링크 | 매장 상세 `?tab=reports`·`?tab=basic`(:265-271). 신고 대상 **상품 링크 없음**, 신고자 **회원 링크 없음**(기술 정보만 :295-302) |
| 중복 | 통합 「전체 신고 현황」 `/admin/reports` 는 링크만 둠(`C/reports/AdminReportListPage.tsx:266`, 영어 하드코딩 "Delivery") — 데이터 중복 아님 |
| 결함 | ① **권한 불일치**: 조회 `reports` 권한(route.ts:18) vs 처리 `business` 권한([reportId]/route.ts:21) ② 사유 기본값에 정산 지급 방식 「기타」 키를 빌려 씀(:58 `admin_stores_settlements_payout_method_other`) ③ 상태·사유·기간·검색 필터 없음 |
| 분류 | **필요** |

---

## 9. /admin/store-reviews — 매장 리뷰 (menu `partial`, `admin-menu.ts:570`)

| 항목 | 내용 |
|---|---|
| 화면 | 리뷰 목록, store_id 딥링크만, 필터 UI 없음(`C/stores/AdminStoreReviewsPage.tsx:38-39`). 열: 매장·상태·일시/구매자·평점·리뷰·사장님 답글·처리(:164-170) |
| 데이터 | `GET A/store-reviews/route.ts` (`store_reviews`, `stores`) |
| 동작 | 숨김(사유 필수)·복구 `PATCH A/store-reviews/[reviewId]` → `store_reviews.status` 갱신(:60-63) + 공개 캐시 무효화(:78) — 실제 쓰기. 삭제 없음, 사장님 답글 숨김 없음 |
| 링크 | 매장 → `/admin/business/{id}`. **주문(order_id)·구매자는 기술 정보에만** — `/admin/stores/orders/{orderId}`·`/admin/users/{id}` 링크 없음 |
| 결함 | 상태·평점·기간·검색 필터 없음 |
| 분류 | **필요** |

---

## 10. 공통 결함 목록 (file:line)

1. **승인 매장 링크 오도착** — `/admin/stores?q=` 링크가 기본 「승인 대기」 필터에 걸려 승인 매장을 못 찾음: `C/stores/AdminStorePartnerAgreementsPage.tsx:140`, `L/admin-business/business-control-center-links.ts` `businessCcEntryReviewHref` (Panels :696 사용), 원인 `C/stores/AdminStoresPage.tsx:74` + `L/admin/list-query/admin-list-query.ts:162`.
2. **대시보드 최근 활동 항상 비어 있음** — `load-delivery-domain-dashboard.ts:197`.
3. **리다이렉트 전용 주소로 링크** — 대시보드 광고 :151(`/admin/delivery-ads/manage`), 매장 상세 캐시 충전(`/admin/delivery-ads/cash-charges`, Panels :676·Overview :469·HubSummary :208).
4. **i18n 리터럴** — `C/stores/AdminStoreReviewPanel.tsx:81-201`(약 41줄 한국어), `C/stores/AdminStoreProductsPage.tsx:33-40`, `load-delivery-domain-dashboard.ts:80,91-194`, `L/admin/metrics/delivery-metrics.ts:123~319`(직접 지표 라벨), `C/reports/AdminReportListPage.tsx:260-268`(영어 하드코딩, 범위 밖 참고).
5. **검수 메뉴에 검수 대기 필터 없음** — `AdminStoreProductsPage.tsx:55-61`, `A/store-products/route.ts:42-44`.
6. **필터 UI 없음(partial 의 실제 내용)** — 리뷰 `AdminStoreReviewsPage.tsx:38`, 신고 `AdminStoreReportsPage.tsx:62`, 문의 `AdminStoreInquiriesPage.tsx:52`.
7. **사람·주문 링크 없음(기술 정보에만)** — 리뷰 order_id/buyer, 문의 from_user(:166), 신고 reporter/product(:295-302).
8. **권한 키 불일치** — `A/store-reports/route.ts:18`(reports) vs `[reportId]/route.ts:21`(business).
9. **잘못된 번역 키 재사용** — `AdminStoreReportsPage.tsx:58`.
10. **삭제·보관 UI 누락** — 매장 공지(API archived 지원 `A/app-notices/[id]/route.ts:129`, UI 없음), 샘플 상품 DELETE 핸들러 없음.
11. **페이지 없음·잘림** — 입점 계약 500(`load-admin-store-partner-agreements.server.ts:27`), 매장 공지 200(`admin-owner-notices-model.ts:25`).
12. **죽은 코드** — `businessCcDeliveryAdsHref` (테스트 `admin-real-operation-cut-e-control-plane.test.ts:73` 만 사용).
13. **중복 메뉴** — 매장 문의: `/admin/store-inquiries` = `/admin/support?view=store_inquiries` (같은 API·표). 대시보드 재무 바로가기 2개 = 같은 `/admin/finance`.

## 11. 누락된 관리 기능 (Owner 요구 「매장/회원/주문 분리·모든 항목 관리」 기준)

- **고객(주문 회원) 구역 없음** — DIPICK 메뉴에 고객 목록이 없음. 고객별 주문 화면 `/admin/stores/orders/by-buyer/[buyerUserId]` 은 존재하나 메뉴 없음(주문 화면·회원 딥링크로만 진입 `L/admin-users/member-deep-links.ts`). 대시보드에도 고객 지표 0개.
- **매장 상세 안 목록·처리 없음** — 메뉴·주문·리뷰·정산·포인트 탭은 링크뿐(`AdminBusinessDetailPage.tsx:857-884`).
- **매장 상세에 쿠폰 없음**(링크·요약 0건).
- **실매장 삭제 없음**(정지·숨김만 — 설계상 의도인지 Owner 결정 필요).
- **상품 삭제 없음 · 옵션·사진 편집 없음**(이름·가격만).
- **리뷰 삭제·답글 관리 없음**, **문의 관리자 처리 0개**(조회 전용).
- **입점 계약 화면 행 상세·처리 없음**(무료 종료일 조정은 입점 심사 드로어에서만).

## 12. 분류 요약

| 화면 | 분류 | 근거 |
|---|---|---|
| /admin/delivery | 필요 | 단일 지표 정의 사용, 누락 지표·빈 구역 보완 |
| /admin/stores | 필요 | 심사 쓰기 전부 동작 |
| /admin/stores/partner-agreements | 필요 | 조회 전용, 링크 결함 |
| /admin/stores/owner-notices | 필요 | 작성·수정·알림 동작, 삭제/보관 UI 누락 |
| /admin/business (+상세·샘플 메뉴) | 필요 | 매장 1곳 종합 화면 역할 — 쿠폰·인라인 목록 누락 |
| /admin/store-products | 필요 | 검수 대기 필터 누락 |
| /admin/store-inquiries | 필요 | — |
| /admin/support?view=store_inquiries | 중복 | 같은 API·표 |
| /admin/store-reports | 필요 | 필터·권한 결함 |
| /admin/store-reviews | 필요 | 필터·링크 결함 |
| DIPICK 고객 구역 | 누락 | 메뉴 없음 |

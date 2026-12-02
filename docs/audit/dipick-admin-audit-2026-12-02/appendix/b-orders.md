# DIPICK 어드민 감사 B — 주문 영역 + 고객(회원) 시점

- 기준: 작업 트리 `wt-dlv` (최신 origin/main 분리 체크아웃), 코드 읽기만. DB 조회·화면 열기·실행 없음.
- 판정 표기: 코드에서 직접 확인 = **코드 확인**, 추적하지 못한 것 = **확인 못 함**. 화면·운영 동작은 전부 **NOT_PROVEN**(실행 안 함).
- 경로 약칭: `OPS` = `components/admin/store-orders/AdminOrderOpsScreen.tsx`, `CTR` = `lib/admin/store-orders/admin-store-order-ops-contract.ts`, `DV` = `components/admin/store-orders/AdminOrderDetailView.tsx`.

---

## 0. 구조 한눈에

| 메뉴(사이드바) | 경로 | 실제 화면 | 엔진 |
|---|---|---|---|
| 주문 목록 | `/admin/stores/orders` | `AdminOrderOpsScreen screen="list"` | RPC `admin_store_order_ops_page` / `_summary` |
| 처리 필요 주문 | `/admin/store-orders` | 같은 화면 `screen="exceptions"` (옛 링크 인자 있을 때만 이동) | 같은 RPC |
| 취소 요청 | `/admin/stores/orders/cancellations` | 같은 화면 `screen="cancellations"` | 같은 RPC |
| 환불 요청 | `/admin/stores/orders/refunds` | 같은 화면 `screen="refunds"` | 같은 RPC |
| 주문 처리 기록 | `/admin/stores/orders/logs` | `AdminOrderAuditLogsScreen` | `audit_logs` (target_type=store_order) |
| 주문 채팅 | `/admin/order-chats` | `AdminOrderChatList` + 링크 카드 | RPC `admin_store_order_chats_page` |
| (메뉴 없음) 주문 상세 | `/admin/stores/orders/[orderId]` | `AdminOrderDetailPage` → `DV` | `/api/admin/store-orders/[id]/detail` |
| (메뉴 없음) 주문 채팅 보기 | `/admin/stores/orders/[orderId]/chat` | `AdminStoreOrderChatViewer` | `/api/admin/order-chats/[id]` |
| (메뉴 없음) 고객별 | `/admin/stores/orders/by-buyer/[id]` | `screen="list"` + 구매자 고정 | 같은 RPC |
| (메뉴 없음) 매장별 | `/admin/stores/orders/by-store/[id]` | `screen="list"` + 매장 고정 | 같은 RPC |
| (리다이렉트) | `/admin/stores/orders/reports` | → `/admin/store-reports` | — |
| (리다이렉트) | `/admin/stores/orders/settlements` | → `/admin/store-settlements` | — |
| (리다이렉트 트리) | `/admin/delivery-orders/**` 10개 | 전부 `permanentRedirect` → `/admin/stores/orders/**` | — |
| telRING › 배달 주문 | `/admin/chats?type=store_order` | `AdminMessengerDomainRoomList mode="all"` 유형 필터 | `/api/admin/community-messenger/rooms` |
| 결제·정산 › 주문별 금액 추적 | `/admin/finance/orders` | 입력칸 1개(목록 없음) → `/admin/finance/orders/[id]` | `/api/admin/finance/order-money-chain` |

화면 4개(목록·처리 필요·취소·환불)는 하나의 엔진(`CTR`)을 씁니다 — 설계상 중복이 아니라 범위(scope)·탭·기준 시각만 다른 같은 화면입니다 (`CTR:1-10`, `CTR:72-142`).

---

## 1. 페이지별 표

### 1-1. 주문 목록 `/admin/stores/orders`

| 항목 | 내용 (근거) |
|---|---|
| 목적 | 전체 주문 조회. 「처리는 매장, 관리자는 조회·감독·예외 개입」 (`CTR:76-78`) |
| 보이는 것 | 요약 카드: 생성·진행·완료·취소요청·취소·환불요청·환불·수수료·금액 불일치 + 처리 기준(취소 대기/완료, 환불 대기/완료) (`OPS:448-460`). 탭: 전체/진행 중/완료/취소/환불 (`CTR:81-87`). 칼럼: 주문번호·주문시각·매장·구매자·품목·유형·주문/결제 금액·결제·상태·수수료·완료 (`OPS:535-545`) |
| 필터 | 통합 검색(주문번호·매장·구매자), 주문 상태, 결제 수단, 결제 상태, 수령 방식, 기간(오늘/7일/30일/이번 달/올해/직접/전체, 마닐라 기준), 금액 불일치만 (`OPS:851-907`, `CTR:144-153, 252-278`). 서버 페이지네이션 20/50/100 (`OPS:170-171`, `OPS:947` 부근 `AdminPagination`). CSV 내보내기 `/api/admin/store-orders/export` (`OPS:422-428, 791`) |
| 데이터 | `GET /api/admin/store-orders/ops` → `lib/admin/store-orders/load-admin-store-order-ops.ts:84` `sb.rpc("admin_store_order_ops_page")`, 요약 `:111` `admin_store_order_ops_summary`. 마이그레이션 `supabase/migrations/20270513120000_admin_store_order_ops.sql` |
| 동작 | 행 클릭 → 상세 모달(같은 URL에 `order=` 인자, 목록 재조회 없음) (`OPS:511, 614`). 「매장 결정 대기」 칩 → 취소/환불 화면 (`OPS:585`), 「예외」 칩 → `/admin/store-orders?order=…&section=admin` (`OPS:592`), 「금액 불일치」 → 결제 구역 모달 (`OPS:600`). 수수료 카드 → `/admin/store-settlements` 같은 기간 (`CTR:183-212`) |
| 쓰기 | 목록 자체에는 쓰기 없음 (조회 전용) |
| 판정 | **필요** |

### 1-2. 처리 필요 주문 `/admin/store-orders`

| 항목 | 내용 |
|---|---|
| 리다이렉트 여부 | **리다이렉트 전용 아님**. `app/admin/store-orders/page.tsx:22-27` — `legacyStoreOrdersRedirectTarget` 이 값이 있을 때만 이동, 없으면 `AdminOrderOpsScreen screen="exceptions"` 렌더. 이동 조건: `?order_id=<uuid>` → 상세, 목록용 옛 인자(`order_status`·`store_id`·`q`·`tab`·`period` 등, `CTR:409-424`) → 주문 목록. `queue=admin_attention` 있으면 이동 안 함 (`CTR:432-443`). 따라서 메뉴 SSOT 불변식(리다이렉트 전용 경로는 잎 금지, `lib/admin/__tests__/platform-admin-menu-ssot-contract.test.ts:28-36, 63-66`)에 **위반 아님** |
| 보이는 것 | 탭 1개 「운영 예외」 (`CTR:96-105`), 요약 카드 없음(`summaryScope:null`). 칼럼: 주문번호·매장·사유·주문시각·경과·상태·배달·결제액 (`OPS:628-635`). 사유 = 라이더 실패 보고 / SLA 경고 / 자동조치 복구 표시 / 기록 없음 (`CTR:385-391`) |
| 범위 | `needs_admin_attention` 표시 + 종료·매장결정 상태 제외 = 종 알림 `orders_attention` 과 같은 조건 (`CTR:342-343`) |
| 동작 | 「처리」 → 상세 모달 G 구역(관리자 작업) (`OPS:658-659`) |
| 메뉴 상태 | `partial` (`components/admin/admin-menu.ts:586-590`). 사유 코드·문서에 없음 (`docs/admin/dibay-admin-delivery-ops-audit-design.md:617` 도 「근거 없음」으로 기록) |
| 판정 | **필요** (상태 `partial` 근거 누락은 결함) |

### 1-3. 취소 요청 / 1-4. 환불 요청

| 항목 | 취소 `/admin/stores/orders/cancellations` | 환불 `/admin/stores/orders/refunds` |
|---|---|---|
| 탭 | 매장 결정 대기 / 취소 완료 / 전체 (`CTR:115-119`) | 매장 결정 대기 / 환불 완료 / 전체 (`CTR:131-135`) |
| 기준 시각 | 요청 시각 / 취소 시각 | 요청 시각 / `refunded_at` |
| 칼럼 | 주문번호·매장·요청자·사유·요청시각·경과·결제액·결정자·결과 (`OPS:673-682`) | + 수단/상품권·수수료 (`OPS:680`) |
| 행 동작 | 상세 모달(요청 구역), 「기록」 → `/admin/stores/orders/logs?q=` (`OPS:756-760`), 수수료 검토 → `/admin/store-settlements?state=review_required&order_no=` (`OPS:732`, 인자 지원 확인 `lib/stores/commission/store-commission-ledger-query.ts:207`) | 동일 |
| 결정 | 목록에서 결정 불가. 상세 G 구역 `관리자 개입` 에서만 (`CTR:111-112, 127-128`) | 동일 |
| 판정 | **필요** | **필요** |

### 1-5. 주문 상세 `/admin/stores/orders/[orderId]` (모달과 같은 내용)

| 항목 | 내용 |
|---|---|
| 구역 | A 기본·B 품목·C 결제/환불·D 배달·E 취소/환불 요청·F 수수료·G 관리자 작업(기본 접힘)·H 기록 (`DV:59-71`) |
| 데이터 | `GET /api/admin/store-orders/[id]/detail` → `lib/admin/store-orders/load-admin-store-order-detail.ts:191-215` (`store_orders`, `store_order_items`, `gift_certificate_redemptions`, `store_order_cancel_requests`, `stores`, `store_order_deliveries`, `audit_logs`, `profiles`/`test_users`). 기록 패널 `GET …/history` (`store_order_events`, `store_order_deliveries`) |
| 관련 링크 | 취소/환불 화면, 처리 기록, 주문 채팅(방 있을 때), 수수료 내역, 결제 수신 기록, 회원 상세 `/admin/users/{buyer}`, 매장별 주문, 고객센터 `/admin/support?reference_type=STORE_ORDER&reference_id=` (인자 지원 확인 `components/admin/support/AdminSupportPage.tsx:92-93, 232-233`), 전체 페이지 (`DV:246-276`). A 구역 매장명 → `/admin/business/{id}` (`app/admin/business/[id]/page.tsx` 존재), 구매자명 → 고객별 주문 (`DV:326-333`). **모든 대상 경로 존재 확인 (코드 확인)** |
| 쓰기 ① 관리자 개입 | `AdminStoreOrderInterventionPanel` → `POST /api/admin/store-orders/[id]/intervene` (`app/api/admin/store-orders/[orderId]/intervene/route.ts`). 권한 `business`, 사유 2~500자, `expected_status` 필수, `runAdminStoreOrderIntervention` → `applyStoreOrderStatusTransition`(CAS) + `appendAuditLog` (`lib/stores/admin-store-order-intervention.ts:6-14`). 행동: 취소요청 승인/반려, 환불 승인(=「환불 처리 기록」, 돈 이동 없음)/반려, 강제 취소(완료 주문 제외), 환불 요청 열기 (`lib/admin/store-orders/admin-store-order-intervention-contract.ts:15-71`). **실제 쓰기 경로 존재 (코드 확인)** |
| 쓰기 ② 메타 | `AdminOrderMetaControls` → `PATCH /api/admin/store-orders/[id]` (`DV:562-600`): 잠금·확인 필요·분쟁 상태(CAS 필수)·메모·운영 예외 표시(해제 시 사유 필수) → `adminPatchStoreOrderMeta` `store_orders.update` + `.eq("updated_at")` CAS (`lib/stores/apply-admin-store-order-operations.ts:274, 339-363`). **실제 쓰기 (코드 확인)** |
| 막힌 쓰기 | `admin-legacy-order-write-gate.ts:12-18` — `approve-refund`·`cancel-request`·`mark-paid`·PATCH 결정 필드 → 410. 화면 호출처 없음(grep 확인). `bulk-delete` → 410 (하드 삭제 금지 정책, `app/api/admin/store-orders/bulk-delete/route.ts:24-35`) |
| 배달(라이더) 조치 | 상세 D 구역은 **조회만**. 라이더 재배정·해제 `PATCH …/delivery` 는 실시간 상황판·라이더 화면에서만 호출 (`components/admin/ops-console/AdminOpsConsolePage.tsx:1098, 1200`, `components/admin/delivery-riders/AdminDeliveryRidersPage.tsx:288`) |
| 판정 | **필요** |

### 1-6. 고객별 `by-buyer/[buyerUserId]` / 매장별 `by-store/[storeId]`

| 항목 | 내용 |
|---|---|
| 구현 | 주문 목록 화면에 구매자/매장 고정 (`app/admin/stores/orders/by-buyer/[buyerUserId]/page.tsx`, `by-store/[storeId]/page.tsx`, `OPS:148-176`) |
| 차이 | 고객별은 요약 카드 숨김 (`OPS:815` `cfg.summaryScope && !fixed?.buyerUserId`). 제목은 둘 다 「주문 목록」 그대로 (`OPS:786`, `OPS:129-134`), 아래 한 줄 「구매자: 이름」 / 「매장: 이름」 일반 글자 (`OPS:494-498`) — 회원 상세·매장 상세로 가는 링크 없음. 행이 0건이면 이름 대신 **UUID 그대로** 표시 (`OPS:495-497`) |
| 들어오는 링크 | 회원 상세 배달 탭 「전체 보기」 (`components/admin/users/AdminMemberDeliveryPanel.tsx:102`), 회원 매장 탭 (`AdminMemberStorePanel.tsx:86`), 배달 경고 (`components/admin/delivery-alerts/AdminDeliveryAlertsPage.tsx:811`), 주문 상세 |
| 판정 | **필요** (제목·식별 표시는 결함) |

### 1-7. 주문 처리 기록 `/admin/stores/orders/logs`

| 항목 | 내용 |
|---|---|
| 데이터 | `GET /api/admin/store-orders/audit` → `audit_logs` 중 `target_type='store_order'` 만 (`lib/admin/store-orders/load-admin-store-order-audit.ts:103-106`) |
| 필터 | 분류(카테고리·QA 제외), 주문번호 검색, 기간, 페이지네이션 (`components/admin/store-orders/AdminOrderAuditLogsScreen.tsx:109-176`) |
| 한계 | 주문번호 검색은 `ilike` 로 최대 200개 주문만 먼저 고른 뒤 기록 조회 (`load-admin-store-order-audit.ts:96`) — 201번째 이후 일치 주문은 누락 가능. 매장·구매자 상태 변경(`store_order_events`)은 이 화면에 없음 — 상세 H 구역에만 있음 |
| 판정 | **필요** (이름 「주문 처리 기록」 vs 실제 「관리자 작업 기록」 범위 차이 → 명칭/범위 결함) |

### 1-8. 주문 채팅 `/admin/order-chats` / 채팅 보기 `[orderId]/chat`

| 항목 | 내용 |
|---|---|
| 목록 | `AdminOrderChatList` → `GET /api/admin/order-chats` → RPC `admin_store_order_chats_page` (`lib/admin-delivery-orders/list-admin-store-order-chats.ts:95`, 마이그레이션 `20270601133000_r7_store_order_chats_page.sql`). 검색(주문번호·매장·고객), 서버 페이지네이션 (`AdminOrderChatList.tsx:53, 93, 226`). 행 → `/admin/stores/orders/{id}/chat`, 고객 → `/admin/users/{id}` |
| 보기 | `AdminStoreOrderChatViewer` — 방 조회만(방 생성 없음, `app/admin/stores/orders/[orderId]/chat/page.tsx:1-30`), 이전 메시지 더 보기, 주문 상세 링크, 통합 채팅 상세 링크(`/admin/chats/messenger/{roomId}`), **메시지 숨김/해제·방 조치 시트 있음** (`AdminStoreOrderChatViewer.tsx:233, 284-315`). 시트의 쓰기 API 는 **확인 못 함**(공용 `AdminChatActionSheet` 경유, 추적 안 함). 파일 머리 주석 「read-only」는 실제(숨김 가능)와 다름 |
| 하단 링크 카드 | 처리 필요 주문·주문 목록·거래 채팅·커뮤니티 메신저·전체 채팅 (`app/admin/order-chats/page.tsx:33-72`) — 메뉴와 겹치는 단순 링크 모음 |
| 판정 | **필요** |

### 1-9. telRING › 배달 주문 `/admin/chats?type=store_order`

| 항목 | 내용 |
|---|---|
| 구현 | `app/admin/chats/page.tsx` → `AdminMessengerDomainRoomList mode="all"` 에 유형 필터 `store_order` (`components/admin/chats/AdminMessengerDomainRoomList.tsx:43-58, 108`) — `community_messenger_rooms` 목록 |
| 행 동작 | 방 이름 → `/admin/chats/messenger/{roomId}` (메신저 관리자 방 상세, `lib/admin-community-messenger/room-domain-links.ts:81-83`). 연결 주문 칸은 **글자만, 주문 링크 없음** (`AdminMessengerDomainRoomList.tsx:408-412`) |
| 중복 | 같은 주문 채팅 방을 `/admin/order-chats`(DIPICK) 와 여기(telRING) 두 메뉴가 서로 다른 목록·서로 다른 상세 화면으로 보여 줌. `/admin/order-chats/page.tsx:12-14` 주석은 「모든 주문 채팅 열기는 주문 채팅 보기로, 메신저 관리자 방 화면으로 가지 않는다(DEF-60/61)」인데, telRING 메뉴는 메신저 방 화면으로 감 → **설계 주석과 실제 경로 충돌** |
| 판정 | **중복** (권한 분리 목적이면 유지 가능하나, 상세 화면 2개는 결함) |

### 1-10. `/admin/delivery-orders/**` (10개)

| 항목 | 내용 |
|---|---|
| 구현 | 전부 `permanentRedirect` → `/admin/stores/orders/**` 같은 하위 경로 (`app/admin/delivery-orders/*/page.tsx`). 내용 없음 |
| 이중 이동 | `/admin/delivery-orders/reports` → `/admin/stores/orders/reports` → `/admin/store-reports` (2단 리다이렉트), `…/settlements` 도 동일 → `/admin/store-settlements` |
| 메뉴 | 잎으로 노출 안 됨, `matchPaths` 로만 (`admin-menu.ts:583`). 불변식 목록에 포함 (`platform-admin-menu-ssot-contract.test.ts:29`) |
| 살아 있는 링크 | 코드 내 `/admin/delivery-orders`·`/admin/stores/orders/reports|settlements`·`/admin/chats/business` 로 가는 링크 **0건** (grep, 메뉴 matchPaths·권한표 제외) |
| 판정 | **불필요(옛 주소 호환용)** — 북마크 호환 외 기능 없음. `/admin/stores/orders/reports`·`settlements` 도 같은 성격 |

### 1-11. 주문별 금액 추적 `/admin/finance/orders` (+ `[orderId]`)

| 항목 | 내용 |
|---|---|
| 화면 | 목록 없음. 입력칸 2개(「주문번호 또는 주문 ID」, 매장 ID 선택) + 검색 버튼 (`components/finance/AdminFinanceOrdersIndexView.tsx:22-46`) |
| 상세 | `GET /api/admin/finance/order-money-chain?orderId=` → `loadOrderMoneyChain` `store_orders.eq("id", orderId)` (`lib/finance/order-money-chain/load-order-money-chain.ts:32-39`) |
| 결함 | 안내 문구는 「주문번호 또는 주문 ID」(`lib/i18n/catalog/copy-admin-b4-finance.ts:263`)인데 서버는 **id(uuid)로만** 찾음 → 주문번호 입력 시 「불러오지 못함」. 상세 페이지 제목이 메뉴 이름과 다른 `admin_page_store_finance` (`app/admin/finance/orders/[orderId]/page.tsx:8`). 주문 상세(DV)에서 이 금액 추적 화면으로 가는 링크 없음(`DV:246-276` 목록에 없음) → 두 화면이 서로 연결 안 됨 |
| 겹침 | 주문 상세 C(결제/환불)·F(수수료) 구역과 같은 주문 금액을 다른 계산 경로로 보여 줌 (값 일치 여부 **확인 못 함**) |
| 판정 | **중복(부분)** — 주문 상세에 이미 금액·수수료가 있음. 남길 경우 주문번호 검색·주문 상세 상호 링크 **누락** |

---

## 2. 고객(회원) 시점

| 질문 | 답 (근거) |
|---|---|
| 한 고객의 배달 주문을 볼 곳 | 있음. 회원 상세 `/admin/users/[id]` 「배달」 탭 = `AdminMemberDeliveryPanel` (`components/admin/users/AdminMemberControlCenter.tsx:357-358`): 요약(전체·진행·완료·취소·마지막 주문), 최근 주문 10건씩 페이지, 주문 상세 링크, 「전체 보기」 → `by-buyer` (`AdminMemberDeliveryPanel.tsx:47, 86-131, 143`). 데이터 `GET /api/admin/users/[id]/orders` → `lib/admin-users/member-orders-tab.ts:54-83` (`store_orders.buyer_user_id`) |
| 표 칼럼 이름 결함 | 주문 시각 칼럼 제목이 **「가입일」** (`AdminMemberDeliveryPanel.tsx:114` `admin_users_col_joined` = 「가입일」, `lib/i18n/catalog/admin.ts:995`) — 실제 값은 주문 `createdAt` (`:127`) |
| 환불 건수 | 서버는 `refunded` 계산 (`member-orders-tab.ts:69, 77`) 하나 화면 요약에 표시 안 함 (`AdminMemberDeliveryPanel.tsx:86-90`) |
| 한 고객의 배달 쿠폰 | **없음(확인한 범위)**. `/api/admin/store-coupons` 인자 = status·funding·store_id·q·limit·offset 뿐 (`app/api/admin/store-coupons/route.ts:57-63, 124-129`), 회원 상세에 쿠폰 탭 없음 |
| 한 고객의 매장 리뷰 | **없음**. `/api/admin/store-reviews` 인자 = `store_id` 만 (`app/api/admin/store-reviews/route.ts:26`) |
| 한 고객의 매장 신고 | **없음**. `/api/admin/store-reports` 인자 = store_id·status·focus_position (`app/api/admin/store-reports/route.ts:26-32`). 회원 「신고」 탭은 계정 상태·운영 기록 안내만 (`components/admin/users/AdminMemberReportsPanel.tsx:29-49`) |
| 한 고객의 주문 채팅 | 회원 「채팅」 탭에 `store_order` 건수만 (`AdminMemberChatPanel.tsx:78-87`). 주문 채팅 목록은 고객 검색 가능 (`AdminOrderChatList.tsx:93`) |
| 고객별 주문 화면 → 회원 상세 | **링크 없음** (`OPS:494-498` 일반 글자) |

---

## 3. 결함 목록 (파일:줄)

| # | 분류 | 결함 | 근거 |
|---|---|---|---|
| D1 | 명칭 | 회원 상세 배달 탭 주문 시각 칼럼 제목 「가입일」 | `components/admin/users/AdminMemberDeliveryPanel.tsx:114`, `lib/i18n/catalog/admin.ts:995` |
| D2 | 기능 오류 | 주문별 금액 추적: 「주문번호 또는 주문 ID」 안내인데 id 로만 조회 → 주문번호로 찾을 수 없음 | `components/finance/AdminFinanceOrdersIndexView.tsx:33`, `lib/finance/order-money-chain/load-order-money-chain.ts:37` |
| D3 | 중복 | 주문 채팅 메뉴 2개(DIPICK `/admin/order-chats`, telRING `/admin/chats?type=store_order`)가 서로 다른 상세(주문 채팅 보기 vs 메신저 방 상세)로 감. DEF-60/61 주석과 충돌. telRING 목록의 연결 주문은 링크 없음 | `app/admin/order-chats/page.tsx:12-14`, `components/admin/chats/AdminMessengerDomainRoomList.tsx:393, 408-412`, `admin-menu.ts:1133-1137` |
| D4 | 메뉴 상태 | 「처리 필요 주문」 `status: "partial"` 사유 없음 | `components/admin/admin-menu.ts:586-590` |
| D5 | 식별 | 고객별·매장별 화면 제목이 「주문 목록」 그대로, 0건이면 UUID 표시, 회원/매장 상세 링크 없음 | `OPS:129-134, 494-498, 786` |
| D6 | 명칭/범위 | 「주문 처리 기록」= 관리자 `audit_logs` 만. 매장·고객 상태 변경(`store_order_events`)은 없음 | `lib/admin/store-orders/load-admin-store-order-audit.ts:103-106` |
| D7 | 검색 누락 | 처리 기록 주문번호 검색이 일치 주문 200개 상한 | `load-admin-store-order-audit.ts:96` |
| D8 | 연결 누락 | 주문 상세 ↔ 주문별 금액 추적 서로 링크 없음; 금액 추적 상세 제목이 메뉴명과 다름 | `DV:246-276`, `app/admin/finance/orders/[orderId]/page.tsx:8` |
| D9 | i18n | 화면 설명·탭 이름이 코드 안 한국어 문자열(`titleKo/descKo/ko:"전체"…`) + 언어 삼항으로 출력 — SSOT 「인라인 {ko,en}·언어 삼항·코드 안 한국어 금지」 위반 (기존분인지 기준선 포함 여부는 확인 못 함) | `CTR:72-142` (한국어 20줄), 출력 `OPS:786, 836` |
| D10 | i18n | 관리자 개입 확인 문구 4종이 코드 안 한국어 | `lib/admin/store-orders/admin-store-order-intervention-contract.ts:74-86` (5줄) |
| D11 | i18n | 언어 삼항 다수 `ko ? x.ko : x.en` | `OPS:406, 508, 869, 899`, `AdminOrderOpsParts.tsx:46, 145`, `DV:98, 234-241, 303, 499-501`, `AdminStoreOrderInterventionPanel.tsx:65-154`, `AdminOrderAuditTable.tsx:72-74`, `AdminOrderAuditLogsScreen.tsx:117` |
| D12 | i18n 재사용 | 결제 수단 「기타」 가 하단 메뉴 아이콘 분류 키 재사용 | `OPS:141` (`admin_menu_bottom_icon_cat_misc`) |
| D13 | 죽은 API | `GET /api/admin/store-orders` (옛 limit 방식, 주석 「대시보드 호출용」), `GET /api/admin/store-orders/list` (RPC `admin_store_orders_page`) — 화면 호출처 0건 | `app/api/admin/store-orders/route.ts:6, 190`, `app/api/admin/store-orders/list/route.ts:1-9` (grep 결과 0건) |
| D14 | 죽은 경로 | `/admin/delivery-orders/**` 10개 + `/admin/stores/orders/reports·settlements` 리다이렉트 전용, reports/settlements 는 2단 이동 | `app/admin/delivery-orders/reports/page.tsx`, `app/admin/stores/orders/reports/page.tsx:4` |
| D15 | 주석 불일치 | 주문 채팅 보기 파일 주석 「읽기 전용」인데 메시지 숨김·방 조치 가능 | `app/admin/stores/orders/[orderId]/chat/page.tsx:9-11` vs `AdminStoreOrderChatViewer.tsx:284-315` |
| D16 | 표시 누락 | 회원 배달 탭 요약에 환불 건수 미표시 | `AdminMemberDeliveryPanel.tsx:86-90` vs `lib/admin-users/member-orders-tab.ts:69` |

가짜/자리채움 데이터: 이 범위 화면에서 **발견 못 함** (모두 RPC·테이블 조회).

---

## 4. 관리 가능성 점검 (보기·유지·수정·삭제/숨김)

| 대상 | 보기 | 수정 | 삭제/숨김 | 비고 |
|---|---|---|---|---|
| 주문 | 있음 (목록·상세·CSV) | 상태: 예외 개입 6종만 / 메모·잠금·확인 필요·분쟁 | **없음** — 하드 삭제 410(정책), 숨김 기능 없음 | 주문 내용(품목·주소·금액) 수정 기능 없음 (정책상 의도로 보이나 문서 근거 확인 못 함) |
| 취소·환불 요청 | 있음 | 상세에서 승인/반려 | 해당 없음 | |
| 배달(라이더) | 상세 D 조회 | 상황판·라이더 화면에서만 | — | 주문 상세에서 바로 조치 **누락** |
| 주문 채팅 | 있음 (2곳) | — | 메시지 숨김(쓰기 API 확인 못 함) | 중복 D3 |
| 고객별 쿠폰·리뷰·신고 | **없음** | — | — | **누락** |

---

## 5. 분류 요약

| 분류 | 대상 |
|---|---|
| 필요 | 주문 목록, 처리 필요 주문, 취소 요청, 환불 요청, 주문 상세, 고객별·매장별, 주문 처리 기록, 주문 채팅(DIPICK), 회원 상세 배달 탭 |
| 중복 | telRING 「배달 주문」(`/admin/chats?type=store_order`) ↔ 주문 채팅; 주문별 금액 추적 ↔ 주문 상세 C·F 구역(부분) |
| 불필요 | `/admin/delivery-orders/**` 10개, `/admin/stores/orders/reports`, `/admin/stores/orders/settlements` (옛 주소 호환 리다이렉트), 죽은 API `GET /api/admin/store-orders`, `GET /api/admin/store-orders/list`, 410 고정 API 4종(게이트 뒤 보존 의도 — 문서상 유지) |
| 누락 | 고객별 쿠폰·리뷰·매장 신고 보기, 고객별/매장별 화면의 회원·매장 상세 링크, 주문 상세의 라이더 조치·금액 추적 링크, 금액 추적의 주문번호 검색·목록, 처리 기록의 매장/고객 상태 변경 기록 |

## 6. 확인 못 한 것

- 화면 실제 표시·운영 데이터 값 전부 NOT_PROVEN (실행·DB 조회 안 함).
- 주문 채팅 보기의 메시지 숨김 쓰기 API 경로.
- 금액 추적(order-money-chain)과 주문 상세 금액 값의 일치 여부.
- i18n 위반(D9~D11)이 `check:i18n-quality` 기준선에 이미 포함된 기존분인지.

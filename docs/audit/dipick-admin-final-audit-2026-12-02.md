# DIPICK 어드민 최종 감사 · 수정안 (2026-12-02 23:3x PHT)

- 기준: 운영 d9b79b6 (#800 포함) · 저장소 origin/main 89bfbc72c
- Owner 지시: 「최종 감사를 끝까지 해서 결함·남은 위험이 없도록, 오류·중복·누락·누수·과다호출·병목을 확인해서 수정안을 보고」 — **구현·배포 안 함. 승인 뒤 한 PR·한 번 배포.**
- 범위: DIPICK 사이드바 37개 화면(숨김 포함) + 상세·모달 + 그 화면들이 부르는 서버 기능 전부 + 어드민 공통 틀(머리글·종·사이드바)
- 증거:
  - (코드) 파일:줄
  - (운영 DB) 읽기 전용 조회 — 기록 종류 25개·상태값 전수
  - (운영 로그) Vercel 7일 오류 묶음
  - (운영 화면) 23:18~23:22 PHT 6곳
- 운영 데이터 한계: 운영 주문·신고·리뷰·배달·경고·결제 수신이 **모두 0건**이라 그 화면들의 실데이터 화면은 NOT_PROVEN(코드 판정).
- 운영 오류 기록 7일: **DIPICK 어드민 경로 오류 0건**. 요청 예산 초과 목록에도 DIPICK 경로 없음. 그래서 아래 과다호출 수치는 **코드 추정**(NOT_PROVEN)이다.

## 0. 작업자(나) 잘못 — 먼저

| # | 내용 | 근거 |
|---|---|---|
| 0-1 | 지난 두 번의 감사가 **고정 문구만** 검사하고, 운영 기록·서버 응답에서 오는 글자(기록 종류·오류 코드·상태 코드)는 검사하지 않음 → 「기타 기록 (store_commission.refund_approve)」 놓침. 이번에 동적 글자 전수로 바꿈 | 운영 audit_logs 25종 대조 |
| 0-2 | #800 감면 「진행 중」 칩이 표만 거르고 위 금액 칸은 전체 규칙 합계 그대로 | `AdminFeeReliefTab.tsx:133-134,207-217` |
| 0-3 | #800 `?status=active`·`?open=` 을 처음 한 번만 읽고 주소와 맞추지 않음 → 사이드바로 다시 들어가도 「진행 중」 이 남음 | `AdminStoreFeeReliefsPage.tsx:27`, `AdminFeeReliefTab.tsx:80` |
| 0-4 | #800 숨김 탭 `open` 이 주문 목록 조회마다 숫자 1개를 더 셈(안 고른 경우에도) | `admin-store-order-ops-contract.ts:104-111,350` |
| 0-5 | #800 입점 계약 → 입점 심사 `?open=` 이 매장을 못 찾으면 아무 안내 없이 빈 화면 | `AdminStoresPage.tsx:185-199` |
| 0-6 | #800 감면 「진행 중」 거름이 서버 200개 제한 뒤 화면에서만 → 규칙 200개 넘으면 숫자≠목록 | `fee-relief.server.ts:41-42` |

## 1. 결함표 — 화면에 틀린 글자·뜻 (동적 글자)

| # | 결함 | 증거 | 수정안 |
|---|---|---|---|
| T-1 | 수수료 환불 승인·거절 기록이 「기타 기록 (store_commission.refund_approve)」 (대시보드 최근 활동·주문 처리 기록·주문 이력) + 「관리자」 거름에서 빠짐 | 운영 1건(11-03), `adjustments/route.ts:92`, 이름표 `admin-store-order-audit-labels.ts:23-58` | 2종 이름표 「수수료 환불 승인/거절」(관리자 분류) |
| T-2 | 결제 수신 기록 2종 이름 없음 | `webhooks/store-order-payment/route.ts:69,117` | 「결제 수신 실패/완료」(시스템) |
| T-3 | 매장 기록 14종(시험 매장 생성·상품·사진·메뉴 칸, 매장 종류 변경, 매장 메뉴, 신청 재개, 핵심 정보 재확인, 추천 매장, 무료 종료일, 시험 매장 삭제 등)이 실제와 다른 **「매장 정보 변경」** | 운영 8종 확인(store.sample.* 6·set_store_kind·delivery_menus), 코드 6종 추가, `store-audit-action-labels.ts:14-41` | 14종 이름표 + 모르는 종류는 「기타 기록」(뜻 바꾸지 않음) |
| T-4 | 처리 기한 경고 사유 코드가 영어로(`unassigned_over_10m` 등 3종) | `admin-store-order-ops-contract.ts:425` → `AdminOrderOpsScreen.tsx:653` | 이름표 3종 + 일반 문구 |
| T-5 | 주문 이력: 결제 완료 2종이 주문 상태 변경처럼 2줄로, 처리자 `rider` 영어 | `AdminStoreOrderHistoryPanel.tsx:49,56,121-126,205` | 결제 이름표·「라이더」 |
| T-6 | 주문 상세: 모르는 상태·결제·수령·취소 요청 값과 주문 가능 판정 사유가 영어 원문 (목록은 「알 수 없는 상태」) | `AdminOrderDetailView.tsx:140,234,241,463,501` | 목록과 같은 대체 문구, 판정 사유 이름표 |
| T-7 | 수수료 장부 점검 「PASS · standard_eq_charged_plus_relief」 | `AdminStoreCommissionLedgerPage.tsx:159-166,967` | 이름표·「정상/불일치」 |
| T-8 | 감면 화면: 서버·연결 오류가 「잘못된 입력」으로 | `fee-relief-contract.ts:185`, `AdminFeeReliefDetail.tsx:164`, 만들기 시트 | 모르는 코드 = 「처리하지 못했습니다」, 연결 오류 코드 |
| T-9 | 매장 상세 수수료 칸 배달비 방식(`self`·`courier` 등)·적용 범위 영어, 개별 수수료 이름 「Store override …」 | `AdminBusinessCcPanels.tsx:365,414,423`, `AdminBusinessCcManageEditors.tsx:491` | 이름표·문구 키 |
| T-10 | 매장 신고에 리뷰 신고가 「매장 신고」로 보이고, 처리 버튼이 매장 정지·기각뿐 → 리뷰 신고 처리하다 **매장 전체 정지 위험** | `me/store-reports/route.ts:49,58`(review 허용), `AdminStoreReportsPage.tsx:350-352,397-410` | 「리뷰 신고」 이름·리뷰 링크·「리뷰 숨김」 처리 추가, 매장 정지는 매장 신고에만 |
| T-11 | 홈 선반: 불러오는 중·실패에도 「후보 0」, 오류 코드·예외 글자, 「YES」 | `AdminStoresHomeShelvesPage.tsx:255,268,584,609-622` | 상태 확인·이름표 |
| T-12 | 배달 오픈 관리 오류 코드 약 17종 「failed (코드)」 영어 | `DeliveryScreensLaunchTab.tsx:106-118,209-213` | 이름표 + 일반 문구 |
| T-13 | 배달 경고 기록 칸 원본 JSON 노출 | `DeliveryAlertLogTimeline.tsx:111` | 접힌 「기술 정보」 칸으로 |
| T-14 | 자동 조치 승인 창: 모르는 조치 종류가 「OFF」 | `AdminDeliveryAutoActionsPage.tsx:299` | 「알 수 없는 조치」 |
| T-15 | 배달 거리 안내에 필드 이름(`defaultMaxKm` 등) | `AdminDeliveryDistanceSettingsPage.tsx:521,527` | 필드 이름표 |
| T-16 | 사유를 잃는 오류 코드(일반 문구로만): 수수료 정책 7·조정 4·경고 7·라이더 2·출시 점검 4·매장 2·개별 수수료 4·메뉴 1·주문 기본값 | 각 화면 오류 표(감사 근거) | 코드별 운영자 문구 |
| T-17 | 서버가 DB 오류 원문을 화면으로 보냄 | `store-commission-writer.ts:121,185`, `load-admin-business-list.ts:666-674`, `ops-console/summary/route.ts:61,79`, `delivery-release-gate/route.ts:156,207` | 코드로 바꾸고 원문은 서버 기록에만 |

## 2. 결함표 — 오류를 0·없음·정상으로 숨김

| # | 결함 | 증거 | 수정안 |
|---|---|---|---|
| E-1 | 배달 통계 건강 표시: 점검 데이터가 없어도 「정상」 | `DeliveryOperationsDashboardPage.tsx:303-308` | 「확인 못 함」 |
| E-2 | 상황판·배달 경고 숫자 조회 실패가 0 | `ops-console/summary/route.ts:94-115`, `delivery-operation-alerts/route.ts:204-207` | 실패 = 「—」 |
| E-3 | 수수료 정책 점검 탭: 예약·이력·정산 조회 실패가 「불일치 0」 | `store-fee-policies/overview/route.ts:341-344,617`, 화면 `:435-462` | 실패 표시 |
| E-4 | 매장 재무: 미납·충전 조회 실패가 「없음」 | `store-finance/route.ts:68,98` | 실패 표시 |
| E-5 | 감면 상세 합계 실패가 「감면 주문 없음」 | `fee-reliefs/[id]` GET, `AdminFeeReliefDetail.tsx:262` | 실패 표시 |
| E-6 | 매장 목록·상세: 숫자·활동 기록 조회 실패가 0·「활동 없음」, 상태 칩 0 | `load-admin-business-list.ts:316-318`, `load-business-control-center-detail.ts:165,272-278`, `stores/route.ts:444-474` | 「확인 못 함」 |
| E-7 | 업종 목록 실패를 삼킴(선택지 「—」만) | `AdminBusinessCcManageEditors.tsx:64-71` | 오류 표시 |
| E-8 | DB 오류를 404 「주문 없음/상품 없음」으로, 배달 조회 오류 무시 | `store-orders/[orderId]/history/route.ts:34,76`, `admin-store-product-op.server.ts:52-54` | 500 「불러오지 못함」 |
| E-9 | 신고 처리: 매장 정지·상품 차단을 먼저 하고 신고 갱신이 실패하면 화면엔 「실패」(실제로는 정지됨) | `store-reports/[reportId]/route.ts:83-143` | 신고 갱신과 조치를 한 흐름으로, 부분 성공 그대로 알림 |
| E-10 | 입점 계약 목록: 최신 500개 자른 뒤 상태 거름·조회 실패 = 「없음」 | `load-admin-store-partner-agreements.server.ts:53,98,104,159` | 서버 거름·쪽 나눔·실패 표시 |
| E-11 | 문의·신고·리뷰·상품 화면 모든 오류를 `load_failed` 하나로 | 각 화면 | 원인 코드 유지 |
| E-12 | 여러 매장 수수료 일괄 적용: 중간 실패 시 앞 매장은 저장됐는데 「실패」만 | `AdminStoreFeePoliciesPage.tsx:639-669` | 성공·실패 개수 보고 |
| E-13 | 배달 화면 광고 수 실패가 「-」(로딩과 같음) | `DeliveryScreensBrowseTab.tsx:50-55` | 실패 표시·다시 시도 |

## 3. 결함표 — 숫자·목록 불일치·중복

| # | 결함 | 증거 | 수정안 |
|---|---|---|---|
| N-1 | 사이드바 「처리 필요 주문」 숫자는 최근 7일, 누르면 열리는 화면은 전체 기간 | `admin-action-queue-registry.ts:110-119`, `admin-menu.ts:605-608` | 화면 기본 기간 최근 7일 |
| N-2 | 사이드바 「매장 신고」 숫자는 미처리만, 화면 기본은 전체 | `admin-action-queue-registry.ts:225-234`, `AdminStoreReportsPage.tsx:74` | 기본 상태 「미처리」 |
| N-3 | 「진행 중 주문」 이 세 화면 모두 다른 범위(상황판 전 매장·통계 실매장·대시보드 최근 7일·요청 제외)인데 이름에 범위 표시 없음 | `ops-console/summary/route.ts:47`, `stats/delivery-operations/route.ts:35,61`, `load-delivery-metrics.ts:56,126` | 이름에 범위 표기(「전 매장」·「실매장」·「최근 7일·요청 제외」) |
| N-4 | 대시보드: 매장 수는 실매장, 주문 수는 전 매장 | `load-delivery-metrics.ts:118-126` | 주문 카드에 「전 매장」 표기(실매장 0 이라 지금은 차이 없음) |
| N-5 | 주문 상태 뱃지 색 정의가 두 곳에서 다름 | `r5-delivery-status-labels.ts:19-31` vs `delivery-status-labels.ts:110-122` | 한 곳으로 |
| N-6 | 주문 고객 → 고객별 주문: 목록 30일 3건인데 다음 화면 전체 12건 | `AdminOrderBuyersScreen.tsx:204` | 기간·조건 넘김 |
| N-7 | 주문 이력 → 수수료 장부 링크가 줄 상세를 못 엶 | `AdminStoreOrderHistoryPanel.tsx:128` vs 장부 `:428` | 장부 줄 번호 넘김 |
| N-8 | (0-2·0-3·0-6 감면) | 위 | 금액 칸 진행 중 합계·주소 동기화·서버 거름 |

## 4. 결함표 — 권한·개인정보

| # | 결함 | 증거 | 수정안 |
|---|---|---|---|
| P-1 | 주문 배달 상세 GET 이 권한 키 검사 없이 모든 관리자에게 받는 사람 이름·사진·위치 | `store-orders/[orderId]/delivery/route.ts:62` (`requireAdminApiUser`, 옆 기능은 `business`) | `business` 권한 |
| P-2 | 처리 버튼이 권한 없는 관리자에게 보이고 누르면 403 (서버는 막음) — 배달 경고·라이더·자동 조치·상황판·배달 거리·DIPICK 메뉴·상품 검수·리뷰·홈 선반·목록 노출 정책 | `admin-route-access.ts:84-104` | 경로 규칙 `action: business` + 버튼 숨김 |
| P-3 | 매장 목록·입점 신청 조회가 사장님 **개인 전화·개인 대표 주소**를 모든 관리자에게 | `stores/route.ts:65,73,81,299`, `stores/[id]/application/route.ts:39-48` | **Owner 결정 필요**: 권장 = `business` 권한일 때만 내려줌 |
| P-4 | 주문 채팅만 볼 수 있는 관리자가 주문 창을 열면 권한 없음 | `order-chats/route.ts:16` | 권한 없으면 주문 링크 숨김 |

## 5. 결함표 — 누락

| # | 결함 | 증거 | 수정안 |
|---|---|---|---|
| M-1 | 취소·환불 CSV 에 요청자·사유·요청 시각·결정자·결과·반려 사유·상품권 환원 없음(목록엔 있음) | `store-orders/export/route.ts:110-167` | 칸 추가 |
| M-2 | CSV 2만 줄에서 말없이 잘림, 오류가 .csv 로 저장 | `export/route.ts:34,128`, `AdminOrderOpsScreen.tsx:811` | 잘림 표시 줄, 먼저 확인 후 내려받기 |
| M-3 | 대시보드 최근 활동에 수수료 정책·감면·정산 관리자 작업이 안 나옴 | `load-delivery-recent-activity.ts:17,79` | 대상 종류 추가 |
| M-4 | 매장 상세 오늘·7일 추세가 서버 시간 자정 기준(필리핀 아님 가능), 7일 추세 5,000건에서 잘림 | `load-business-control-center-detail.ts:213-217,316-323,330,524-536` | 필리핀 날짜·SQL 집계 |
| M-5 | 주문 채팅 오류 시 검색창이 사라짐 | `AdminOrderChatList` | 오류 때도 검색창 |

## 6. 결함표 — 과다호출·병목·누수 (코드 추정, NOT_PROVEN)

| # | 결함 | 증거 | 추정 | 수정안 |
|---|---|---|---|---|
| C-1 | 실시간 상황판 15초마다 요청 2개, 손 안 대도 계속(쉬는 중 멈춤 없음), 숫자 2개는 순서대로 | `AdminOpsConsolePage.tsx:396`, `ops-console/summary/route.ts:41-104` | 창 하나 열어 두면 Supabase 분당 30여 회·시간당 약 2,000 | 10분 무입력 멈춤, 대기열만 15초·요약 60초, 동시 조회, 서버 짧은 공용 캐시 |
| C-2 | 어드민 화면을 새로 열 때마다 종 소리용 「이미 본 항목」 채우기로 요청 9개(넓은 목록 300줄 등) | `AdminStorePointPendingProvider.tsx:529-757,921-936` | 새로 열기마다 약 35~45회 | 번호만 주는 기능 1개로 |
| C-3 | 입점 심사 목록: 요청 1번에 Supabase 약 15~18회(상태 숫자 7번 따로, 상품 옵션 전체 읽기), 배달 거리 화면도 이 무거운 기능 사용 | `stores/route.ts:396-546`, `AdminDeliveryDistanceSettingsPage.tsx:182` | 열기·거름마다 15~18회 | 상태 숫자 1번(묶어 세기 DB 함수), 옵션 수는 DB에서, 배달 거리용 가벼운 기능 |
| C-4 | 입점 심사 화면 실시간 구독이 매장 표의 모든 변경(포인트 잔액 포함)마다 목록 전체 다시 읽기, 거름 바꿀 때마다 구독 다시 맺기, 공통 틀 구독과 중복 | `AdminStoresPage.tsx:211-232` | 매장 변경 1번마다 창당 약 17회 | 화면 구독 삭제, 공통 틀 신호 사용 |
| C-5 | 주문 목록 DB 함수가 조회마다 **전체 주문**의 계산값을 만든 뒤 정렬·세기, 요약 3번 따로, 주문번호·닉네임 부분 검색 색인 없음, 처리 필요 표시 색인 없음 | `20270513120000_admin_store_order_ops.sql:34-70,120-185`, `AdminOrderOpsScreen.tsx:256-258` | 주문 수에 비례해 느려짐(지금 0건) | 쪽 먼저 자르고 계산, 요약 1번, 색인 추가 — **DB 변경(승인 필요)** |
| C-6 | 수수료 장부 열면 같은 무거운 조회 2번, 탭 바꿀 때마다 전체 다시, 늦은 응답이 새 응답 덮음 | `AdminStoreCommissionLedgerPage.tsx:312-420` | 열기마다 약 25회 | 1번으로·탭별·순서 보호 |
| C-7 | DIPICK 대시보드 열 때마다 매장 전체 훑기 + 처리 대기 숫자 캐시 없이 + 주문 세기 12번 | `load-delivery-domain-dashboard.ts:77`, `load-delivery-metrics.ts:47-80` | 열기마다 20~25회 | 종 숫자 캐시 재사용, 묶어 세기 1번 |
| C-8 | 매장 운영 목록: 2쪽에서 거름 바꾸면 요청 2번, 늦은 응답 덮음 | `AdminBusinessListPage.tsx:149-261` | 거름마다 2배 | 한 번에 바꾸고 취소 처리 |
| C-9 | 배달 경고 60초마다 요약 5번 따로 + 공통 틀 실시간과 중복, 쉬는 중 멈춤 없음 | `AdminDeliveryAlertsPage.tsx:315-346`, `delivery-operation-alerts/route.ts:96-165` | 창당 분당 약 11회 | 묶어 세기, 쉬는 중 멈춤 |
| C-10 | 배달 통계 60초 갱신의 「앞 조회 진행 중이면 건너뜀」 이 동작 안 함, 쉬는 중 멈춤 없음 | `DeliveryOperationsDashboardPage.tsx:210-253` | 겹치는 조회 | 약속 반환·쉬는 중 멈춤 |
| C-11 | 어드민 조회 캐시가 만료돼도 지워지지 않아 오래 쓰면 계속 늘어남 | `admin-fetch-client.ts:20,69-75` | 메모리 누수(느림) | 만료 정리·최대 개수 |
| C-12 | 공통 틀 실시간 구독이 언어 전환 등에 다시 맺힘 | `AdminStorePointPendingProvider.tsx:1494-1517` | 가끔 | 처리 함수 ref |
| C-13 | 늦은 응답 덮어쓰기·화면 닫은 뒤 상태 변경: 주문 요약·배달 경고 기록·입점 심사·머리글 검색 | `AdminOrderOpsScreen.tsx:235-268` 등 | 잘못된 숫자 잠깐 | 취소·순서 보호 |
| C-14 | 순서대로 기다리는 독립 조회: 신고 3·출시 점검 8·주문 기본값 4 | 각 라우트 | 지연 | 동시 조회 |
| C-15 | DIPICK 목록·갱신 기능 대부분에 요청 예산 항목 없음 → 하루 자동 감시가 잡지 못함(대시보드 화면 그리기·종 채우기는 예산 밖) | `lib/perf/request-budget.ts` | — | 예산 항목 추가 |

## 7. 결함 아님 (근거)
- 상황판 「진행중」 → `tab=open` 범위 = SQL 범위 일치(매장 종류·기간 같음).
- 경로 표시 수정: 다른 구역 퇴행 없음.
- 키 입력마다 조회하는 화면 없음. 조회 안에서 줄마다 다시 조회(N+1) 없음. 주문 상세 약 11회·동시·취소 처리됨.
- 설정 연동: 배달 거리·시간 기준·메뉴·업종·홈 선반 저장은 공용 캐시 갱신 호출. 인기 메뉴 기준은 1분 안 반영(이미 확인).
- 410 으로 막힌 옛 쓰기 기능들은 결함 아님.
- 이미 결정: 하단 메뉴 = 메뉴 관리, 수수료 ₱ 유지, 매장 조회 권한(재감사 §3), 정산 수수료 bp 은퇴, 「기술 정보」 접힘 칸 유지.

## 8. 범위 밖 발견 (보고만)
- 미들웨어 오류 기록에 로그인 토큰 전체(접근·갱신 토큰, 이메일)가 그대로 찍힘 — 11-28 1건(Vercel 오류 묶음). 보안상 별도 작업 권장.

## 9. 구현·배포 계획 (승인 뒤)
- **한 PR, 한 번 배포.** 위 0·1~6 전부. 분류:
  - 웹: 대부분
  - DB(승인 필요):
    - C-5 주문 목록 함수·색인
    - C-3·C-9 묶어 세기 함수
  - 순서: DB 파일을 같은 PR 에 넣고 「DB 적용」 승인 → 운영 적용·확인 → PR 병합
  - DB 승인이 늦으면 DB 3건만 빼고 나머지를 먼저 반영하지 않는다(한 번 배포 원칙). 대기 중에는 보고만.
- P-3 개인 연락처는 Owner 결정 후 같은 PR(권장안 = `business` 권한일 때만).
- 검증:
  - 타입·전체 시험·문구 검사
  - 동적 글자 전수 시험 추가 — 운영 기록 종류·DB 허용값·서버 오류 코드 → 이름표 누락 0 을 시험으로 고정해 재발 방지
  - 호출 수 시험(상황판 쉬는 중 0회 등)
  - 독립 재감사
  - 자동 병합 1회
- 운영 확인: 열기 1회 안에서 대표 화면 + 상황판 쉬는 중 호출 멈춤(브라우저 네트워크 기록).

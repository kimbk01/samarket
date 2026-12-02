# DIPICK 어드민 감사 C — 배달 현장 · 기록 · 배달 설정 (읽기 전용 코드 감사)

- 기준: worktree `wt-dlv` (origin/main 분리 체크아웃, HEAD `a91950a2e`)
- 방법: 코드 읽기만 (grep/sed). **운영 DB 조회 없음 · 사이트 열지 않음** → 행 수·실제 데이터·cron 동작 여부는 모두 **NOT_PROVEN**.
- 메뉴 SSOT: `components/admin/admin-menu.ts` DELIVERY 절 (배달 현장 = 줄 620~653, 기록 = 767~777, 배달 설정 = 778~797).
- 선행 감사 재사용: `docs/admin/dibay-admin-delivery-ops-audit-design.md` (2026-10-18, 표 #17~#34). 이 문서는 그 뒤 바뀐 현재 코드 상태만 다시 확인했다.

---

## 0. 먼저 답해야 할 질문

### 0-1. DIPICK 앱에 라이더가 있는가?
- **코드는 있다, 운영은 안 한다.**
  - 라이더 앱 화면: `app/(main)/rider/page.tsx`, `app/(main)/rider/orders/page.tsx`, `app/(main)/rider/orders/[orderId]/page.tsx` + API `app/api/me/rider/**` (bootstrap·status·location·orders·pod-upload).
  - 테이블: `delivery_riders`, `store_order_deliveries` (`supabase/migrations/20260509110000_delivery_riders_and_order_deliveries.sql:6,22`).
  - 코드 스스로 미운영을 선언: `lib/stores/delivery-rider-ops-mode.ts:3-7` — "the live delivery model is store self-delivery. The rider stack … is not operated while no rider is registered."
  - 선행 감사: `docs/admin/dibay-admin-delivery-ops-audit-design.md:65` "`delivery_riders`(0행) … 미운영 (코드만 존재 · DLV-01)". 운영 행 수 0 인지 지금 시점은 **NOT_PROVEN** (DB 미조회).
  - **라이더 등록(추가) 경로가 앱·어드민 어디에도 없다** — `delivery_riders` 에 insert 하는 코드 0건 (`grep` 결과: admin `[riderId]` PATCH 의 update, 서비스의 select 뿐). 라이더는 DB 직접 입력으로만 생긴다.
  - 라이더 앱 진입 링크: `/rider` 를 가리키는 링크는 `components/rider/*` 내부뿐 (고객·사장님 화면에서 들어가는 버튼 없음).

### 0-2. 실시간 상황판(`/admin/ops-console`)은 배달 전용인가, 전역인가?
- **배달 전용이다.** 큐 RPC `admin_ops_console_queue_page` 의 출처는 SLA·ETA 초과·미배정·장시간 배달·보류 정산·환불 요청·긴급 표시 (`app/api/admin/ops-console/queue/route.ts:22-27`), 요약은 `admin_delivery_operations_dashboard` + `admin_delivery_operations_health` + `delivery_operation_alert_actions` (`app/api/admin/ops-console/summary/route.ts:29-39,86-95`). 회원·거래·메신저 데이터는 없다.
- 이름 「실시간 상황판」(`lib/i18n/catalog/admin-member-shared.ts:1620`) 만 보면 플랫폼 전체처럼 읽힌다 → **이름 불일치** (배달 실시간 상황판).

### 0-3. DIPICK 이 결제를 받는가? (`/admin/store-payment-events` 의미)
- **받지 않는다.** `docs/store-commission-cash-settlement-ssot.md:62` "고객 직접 결제 `payment_amount` | 매장이 직접 수령 — 플랫폼 지급 없음".
- `store_payment_events` 를 쓰는 코드는 범용 웹훅 하나뿐: `app/api/webhooks/store-order-payment/route.ts:52,88` → `lib/stores/append-store-payment-event.ts:14`. 비밀 헤더 `x-store-payment-webhook-secret` 로만 호출되며, 이 웹훅을 부르는 결제사 연동 코드(PayMongo·Xendit 등)는 저장소에 없다 (`grep paymongo|xendit` 0건).
- 관리자 「입금 확인」(`app/api/admin/store-orders/[orderId]/mark-paid/route.ts`) 은 이 표에 기록하지 않는다.
- 결론: 화면은 동작하지만 **정상 운영에서 쌓일 기록이 없는 화면**일 가능성이 높다 (실제 행 수 **NOT_PROVEN**).

---

## 1. 페이지별 표

### 1-1. 실시간 상황판 `/admin/ops-console`
| 항목 | 내용 |
|---|---|
| 파일 | `app/admin/ops-console/page.tsx` → `components/admin/ops-console/AdminOpsConsolePage.tsx` (1219줄) |
| 보이는 것 | KPI 8칸(진행 주문·SLA 주의·미배정·장시간 배달·자동조치 실패·승인 대기·보류 정산(이전 방식)·cron 경과) `:567-578,678`, 일괄 복구 버튼 5개 `:103-109`, 자동조치 카드(링크만) `:767-777`, 큐(탭 risk/sla/riders/settlements/incidents `:80`, 포커스·그룹·페이지) |
| 데이터 | GET `/api/admin/ops-console/queue` → RPC `admin_ops_console_queue_page`; GET `/api/admin/ops-console/summary?days=7` → RPC `admin_delivery_operations_dashboard`(p_include_test **true** `summary/route.ts:36`) + `admin_delivery_operations_health` + `delivery_operation_alert_actions` count; 재배정 후보 GET `/api/admin/delivery-riders` `:407` |
| 조치 | 일괄 복구 POST `/api/admin/delivery-operations/recovery` `:513` → RPC `admin_delivery_operation_recovery_execute` + 감사 기록 (`recovery/route.ts:101,139-145`), 사유·재입력 확인 L3 `:499-507`. 주의 표시 PATCH `/api/admin/store-orders/[id]` `:1071`, 배정 해제·재배정 PATCH `/api/admin/store-orders/[id]/delivery` `:1098,1200`. 코드상 쓰기 경로 있음 (**코드 PASS**, 운영 동작 NOT_PROVEN) |
| 연결 | 주문번호 → `/admin/stores/orders/[id]` `:930,999`, 경고 → 배달 경고 `:1004`, 정산 → `/admin/store-settlements` `:1009` (대상 경로 존재) |
| 자동 새로고침 | 15초 `:399` (큐+요약 = RPC 3개 + count 2개/회) |
| i18n | 화면 한국어 리터럴 없음 (한국어는 주석만) |
| 판정 | **필요 (단, 정리 필요)** |

결함:
- C-OC-1 라이더 탭·재배정·배정 해제·「라이더 대기 올리기」(`waiting_rider_bump` `:107`) 는 라이더 0 이면 쓸 일이 없는데, 라이더 화면과 달리 「미운영」 안내가 없다 (`deliveryRiderOpsMode` 미사용 — 라이더 화면만 `AdminDeliveryRidersPage.tsx:27,380` 에서 사용).
- C-OC-2 「보류 정산(이전 방식)」 KPI·settlements 탭이 레거시 `store_settlements.settlement_status='held'` 를 읽는다 (`supabase/migrations/20270708140200_admin_delivery_ops_dashboard_real_store_scope_db2.sql:79,173-175`). 직접 결제 SSOT (`docs/store-commission-cash-settlement-ssot.md:233,329` F13) 와 충돌 — 매장 지급 큐가 없는 모델에서 「보류 정산」 은 의미 없는 지표.
- C-OC-3 같은 RPC 를 상황판은 테스트 매장 **포함**(`summary/route.ts:36` p_include_test true), 배달 통계는 기본 **실매장만** 으로 집계 → 두 화면의 같은 KPI 숫자가 다르게 나온다 (화면에 차이 설명 여부 NOT_PROVEN).
- C-OC-4 이름 「실시간 상황판」 이 배달 전용임을 드러내지 않음 (0-2).

### 1-2. 배달 통계 `/admin/delivery-operations`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/delivery-operations/DeliveryOperationsDashboardPage.tsx` (730줄) — 상단 주석 「읽기 전용 (DUP-2)」 `:3-6` |
| 보이는 것 | 건강 상태·cron 경과, KPI(오늘 주문·환불·「오늘 지급 의무」·온라인 라이더 `:330-335`), 큐 요약(held 정산 포함 `:48`), 시간대 차트, 7/14/30일, 테스트 포함 토글 `:208` |
| 데이터 | `/api/admin/stats/delivery-operations` (`lib/admin/fetch-admin-delivery-operations-deduped.ts:24`) → 같은 RPC 2개 + 돈 KPI 는 수수료 SSOT `loadStorePlatformPayable` 로 덮어씀 (`app/api/admin/stats/delivery-operations/route.ts:102-121`) |
| 조치 | 없음 (상황판 링크 `:350`) — 설계대로 읽기 전용 |
| 연결 | 자동조치 `:411`, 상황판 `:350`, 큐 행 링크 `:157-167` |
| i18n | 한국어 리터럴 0 |
| 판정 | **필요** (상황판과 역할 분리돼 있음) |

결함:
- C-DO-1 「온라인 라이더」 KPI (`:335`) — 라이더 0 이면 늘 0, 미운영 표시 없음.
- C-DO-2 「held 정산」 큐 (`:48`, 카탈로그 `admin-delivery-operations.ts:42` "held 정산") — 레거시 지표 + 영어 상태값이 한국어 문구에 섞임.

### 1-3. 라이더 `/admin/delivery-riders`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/delivery-riders/AdminDeliveryRidersPage.tsx` (1016줄) |
| 보이는 것 | 라이더 목록·미배정 배달 큐·배정 가능 목록(뷰 riders/queue/assignable), 상세 패널(증빙 사진 링크 `:691,741`), 「미운영 — 매장 자체배달 (등록 라이더 0명)」 안내 `:380-383` (`lib/i18n/catalog/copy-store.ts:187`) |
| 데이터 | GET `/api/admin/delivery-riders` → RPC `admin_delivery_riders_page` / `admin_delivery_riders_operations_snapshot` (`route.ts:41,78`) |
| 조치 | 라이더 PATCH `/api/admin/delivery-riders/[id]` (온라인·admin_status·메모·정지/해제, CAS·사유) `[riderId]/route.ts:12-110`; 배차 PATCH `/api/admin/store-orders/[id]/delivery` `:288`; 주문 PATCH `:355` |
| **없는 조치** | **라이더 등록·삭제 없음** (insert/delete 코드 0건) |
| 연결 | 주문 상세 `:887`, 배달 통계 `:415` |
| 판정 | **불필요(현 운영 기준) / 보류** — 운영 라이더 0, 등록 수단 없음. 라이더 도입(D-6) 전까지 메뉴 숨김 후보. 메뉴 status 는 `done` (`admin-menu.ts:631`) 이라 실제 상태(미운영)와 불일치 |

### 1-4. 배달 경고 `/admin/delivery-alerts`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/delivery-alerts/AdminDeliveryAlertsPage.tsx` (1083줄) + `DeliveryAlertLogTimeline.tsx` |
| 보이는 것 | 규칙 기반 경고 목록·상세·처리 로그, 규칙 편집, 담당자 지정, 동기화 버튼 |
| 데이터 | GET `/api/admin/delivery-operation-alerts` → `delivery_operation_alert_rules`/`_events` (`route.ts:48-119`), 담당자 후보 `/operators` `:298` |
| 조치 | 경고 처리 PATCH `/events/[id]` → update + 감사 (`events/[eventId]/route.ts:147-163`); 규칙 PATCH `/rules/[id]` → update + 감사 (`rules/[ruleId]/route.ts:248-264`); 동기화 POST `/sync` → RPC `sync_delivery_operation_alert_events` + `run_delivery_operation_alert_auto_actions` (`sync/route.ts:23,32`). **코드 PASS** |
| 경고 생성 | DB cron `*/2` (`supabase/migrations/20260510120000_delivery_operation_alert_engine.sql:427-432`) — 운영 cron 등록 여부 **NOT_PROVEN** |
| 연결 | 주문 상세 `:799,917`, 매장별 주문 `/admin/stores/orders/by-store/[id]` `:811` (경로 존재 여부 미확인 → NOT_PROVEN), 자동조치 `:580` |
| i18n | 한국어 리터럴 0 |
| 판정 | **필요** |

결함:
- C-AL-1 규칙 키 `waiting_rider_overdue`·`held_settlement_overdue` (`…alert_engine.sql:146,184`) 는 라이더·레거시 정산 기반 → 현 모델에서 울릴 수 없거나 의미 없는 경고. 규칙 목록에 미운영 표시 없음.
- C-AL-2 「동기화」 버튼(`:340`) 과 상황판·자동조치의 복구 작업 `alert_sync`/`alert_pipeline` 이 같은 RPC 를 다른 경로로 실행 (중복 진입점, 기능 결함은 아님).

### 1-5. 자동 조치 승인 `/admin/delivery-auto-actions`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/delivery-alerts/AdminDeliveryAutoActionsPage.tsx` (791줄) |
| 보이는 것 | 승인 대기·실패 자동조치 목록, 켜기/끄기 스위치, 일괄 작업 3개(`bulk_retry_failed_auto_actions`·`auto_action_runner`·`alert_pipeline` `:44-46`) |
| 데이터 | `/api/admin/delivery-auto-actions` (목록), `/settings` → `delivery_auto_actions_runtime_settings` (`settings/route.ts:23,74`) |
| 조치 | 승인/거절/재시도 POST → RPC `approve_/reject_/retry_delivery_alert_auto_action` (`[actionId]/approve/route.ts:38` 등); 스위치 PATCH → update + 감사 (`settings/route.ts:74-98`). 스위치는 DB 함수가 실제로 읽음 (`20260514150000_delivery_auto_actions_safety.sql:358,585,817`) → **가짜 설정 아님 (코드 PASS)** |
| 연결 | 주문 `a.admin_order_url` `:697`, 배달 경고 `:542` |
| 판정 | **필요 (축소 검토)** |

결함:
- C-AA-1 자동조치 종류 `auto_hold_settlement` 가 레거시 `store_settlements` 를 직접 update (`20260513153000_delivery_alert_auto_actions_engine.sql:210,281`) — 직접 결제 SSOT 에서 「정산 보류」는 대상이 없다. `auto_reassign_rider` 는 라이더 0 이면 무의미 (`components/admin/i18n/admin-delivery-alerts-label-keys.ts:5,7`).
- C-AA-2 중복: 런타임 상태 화면(`/admin/runtime-health`) 의 `platform_runtime_settings.enable_auto_actions` 는 「어떤 러너도 읽지 않는다」 (`settings/route.ts:44-45` 주석) — 범위 밖 화면이지만 같은 이름의 스위치가 두 곳. 런타임 화면이 아직 그 토글을 보이는지는 NOT_PROVEN.

### 1-6. 배달 출시 점검 `/admin/delivery-release-gate` (master)
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/system/AdminDeliveryReleaseGatePage.tsx` (401줄) |
| 보이는 것 | 자동 점검(PG 버전·pg_cron·publication·`delivery_proofs` 버킷 비공개·health RPC·자동조치 스위치·실패 backlog·미해결 경고) + 수동 체크리스트 |
| 데이터 | GET `/api/admin/delivery-release-gate` → RPC `detect_platform_runtime_capabilities`, `admin_delivery_operations_health`, `delivery_auto_actions_runtime_settings`, `delivery_operation_alert_actions/events`, `delivery_release_gate_manual_checks` (`route.ts:71-282`) |
| 조치 | 수동 체크 PATCH → `requireSuperAdmin` + update + 감사 기록 (`route.ts:305-370`) — 선행 감사의 「감사 X」 결함은 **해소됨** |
| 연결 | 상황판 `:216`, 런타임 상태 `:219` (경로 존재) |
| 판정 | **불필요 후보(일회성 개발 도구)** — 출시 전 점검표이며 운영자가 매일 볼 화면이 아님. `delivery_proofs` 버킷 점검은 라이더 증빙용 (라이더 미운영) |

결함:
- C-RG-1 GET 은 `requireAdminApiUser` (모든 관리자, `route.ts:84`) — 메뉴는 master 전용 (`admin-menu.ts:648`). 쓰기는 super admin 이라 위험은 낮음 (권한 표기 불일치).

### 1-7. 결제 수신 기록 `/admin/store-payment-events`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/stores/AdminStorePaymentEventsPage.tsx` (264줄), 조회 전용 `:3-7` |
| 데이터 | GET `/api/admin/store-payment-events` → `store_payment_events` (`route.ts:34-43`), 필터 order_id·source·event_type, 서버 페이지 |
| 조치 | 없음 (읽기 전용) |
| 연결 | 주문 상세 `:125,219` |
| 판정 | **불필요 (또는 시스템·기술 기록으로 이동)** — 0-3 참고. 직접 결제 모델에서 쓰는 쪽이 범용 웹훅뿐이고 호출 연동이 없음. 메뉴 status `partial` (`admin-menu.ts:774`). 섹션 「기록」 에 이 메뉴 1개뿐 |

### 1-8. 배달 거리 정책 `/admin/delivery-distance`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/delivery/AdminDeliveryDistanceSettingsPage.tsx` (668줄) |
| 보이는 것 | 전역 거리 정책(켜기·계산 방식·기본 최대 km), 매장 목록(서버 페이지) + 매장별 모드(상속/켜기/끄기)·반경 |
| 데이터 | GET/PUT `/api/admin/delivery/settings` → `admin_settings` 키 `delivery_distance_policy`·`delivery_store_distance_overrides` (`lib/delivery/delivery-ops-settings.ts:4-12`), 매장 목록 `/api/admin/stores` `:182`, 매장 반경 PATCH `/api/admin/stores/[id]` `:326,346` |
| 조치 | 저장 CAS + 감사 + 캐시 무효화 (`app/api/admin/delivery/settings/route.ts` imports `:2-30`) |
| 앱 적용 | **실제로 읽음** — 매장 둘러보기 `app/api/stores/browse/route.ts:258`, 주문 생성 차단 `app/api/me/store-orders/route.ts:677`, 배달 범위 저장 `lib/stores/discovery/persist-store-delivery-coverage.ts:69`. 런타임 플래그 `DELIVERY_DISTANCE_POLICY_RUNTIME_ENABLED = true` (`delivery-ops-settings.ts:56`). **코드 PASS** (운영 화면 반영 NOT_PROVEN) |
| i18n | 한국어 리터럴 0 |
| 판정 | **필요** |

결함:
- C-DD-1 매장별 배달 반경(`delivery_radius_km`) 편집 경로가 3곳: 이 화면, 매장 운영 상세 편집기 `components/admin/business/AdminBusinessCcManageEditors.tsx`, 매장 목록 일괄 바 `components/admin/stores/AdminStoreListBulkBar.tsx` → **중복** (같은 열인지 정밀 확인은 미실시 — 파일명 grep 수준).

### 1-9. 매장 알림 설정 `/admin/stores/application-settings?menu=alerts` (+ `menu=stores`)
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/stores/AdminStoreApplicationSettingsPage.tsx` (341줄) — 한 컴포넌트가 `menu=alerts`/`menu=stores` 두 화면 `:40-41` |
| menu=alerts 에 보이는 것 | ① 「배송 추적 적용」 켜기/끄기 (`admin_settings.delivery_rider_location_enabled`) `:241-266` ② 알림 설정 안내 + `/admin/settings/notifications` 링크 `:258-263` ③ 오너 주문 알림음 업로드 (`store_delivery_alert_sound`) `:266-272` ④ 주문 매칭 채팅 알림음 (`order_match_chat_alert_sound`) `:274-280` |
| menu=stores 에 보이는 것 | 「라이드 시간 출처」(매장/구글, `delivery_ride_time_source`) `:287-330` + 업종 1·2차 관리 + 감사 기록 `:332-336` |
| 데이터·조치 | `/api/admin/delivery/settings` PUT (CAS) `:129,174`; 알림음 `/api/admin/store-delivery-alert-sound`, `/api/admin/order-match-chat-alert-sound` (POST/PUT/DELETE, `admin_settings` + storage) |
| 앱 적용 | 라이더 위치: `app/api/me/rider/location/route.ts:37`, `app/api/webhooks/delivery-rider-location/route.ts:42` (라이더 0 → 실제 영향 없음). 라이드 시간: `app/api/stores/browse/route.ts:313`, `app/api/stores/[slug]/delivery-eta/route.ts:15`, `app/api/app/delivery-ride-time-source/route.ts:17` (**적용됨**). 오너 알림음: `app/api/app/store-delivery-alert-sound/route.ts` ← `lib/business/store-order-alert-sound.ts` (**적용됨**) |
| 판정 | **중복 + 이름 불일치** |

결함:
- C-AS-1 이름 불일치: 메뉴 「매장 알림 설정」 안에 첫 칸이 「배송 추적 적용」(라이더 위치, ko `lib/i18n/catalog/admin.ts:2116`, en "Rider tracking" `:4376` — 한국어·영어 뜻도 다름). 라이더 미운영이라 이 스위치는 **실효 없음**.
- C-AS-2 중복: 알림음 두 개는 통합 알림 설정 SSOT 가 같은 `admin_settings` 키로 미러링한다 (`lib/notifications/notification-sound-legacy-mirror.ts:57-63`, `notification-sound-registry.ts:139,155`). 화면 스스로 「통합 알림음·벨소리는 알림 설정에서 관리합니다」 라고 안내 (`admin.ts:2122`) — 두 곳에서 같은 값을 쓴다. 이 화면 API 는 SSOT 매핑을 갱신하지 않음 (`store-delivery-alert-sound/route.ts` 에 notification_sound 참조 0) → 나중에 알림 설정에서 저장하면 덮어써질 수 있음 (덮어쓰기 실제 발생 여부 NOT_PROVEN).
- C-AS-3 권한 불일치: 오너 알림음 쓰기는 `requireAdminPermission("business")` (`store-delivery-alert-sound/route.ts:103,218,272`), 매칭 알림음 쓰기는 `isRouteAdmin` 만 (`order-match-chat-alert-sound/route.ts:114,228,282`).
- C-AS-4 숨은 설정: 「라이드 시간 출처」 는 `menu=stores` 화면에만 있고, 이 URL 의 사이드바 항목은 숨김(`admin-menu.ts:706-724` `sidebarPublic:false`)·「배달 화면 구성」 업종 탭(`DeliveryScreensTaxonomyTab.tsx:38`)에는 없음. 들어가는 길은 대시보드 카드(`lib/admin/domain-dashboard/load-delivery-domain-dashboard.ts:142`)·매장 운영 링크(`lib/admin-business/business-control-center-links.ts:119`)뿐 → 배달 ETA 에 영향을 주는 설정이 「배달 설정」 메뉴에서 **누락**.
- C-AS-5 라이더 위치 스위치는 확인 없이 누르는 즉시 저장 (`:244`, `saveRiderLocationSetting`) — 다른 설정 화면(확인·사유)과 기준 다름.

### 1-10. 커머스 기본값 `/admin/commerce-settings`
| 항목 | 내용 |
|---|---|
| 파일 | `components/admin/stores/AdminCommerceSettingsPage.tsx` (219줄) |
| 보이는 것 | 편집 칸 1개 「자동 완료 일수」(1~90), 폐지 안내(정산 수수료·지급 예정일), 기본값 복원(L2 확인·사유) |
| 데이터·조치 | GET/PUT `/api/admin/commerce-settings` → `admin_settings` 키 `store_auto_complete_days` (+ 레거시 `store_settlement_fee_bp`·`store_settlement_delay_days` null 정리만) (`lib/stores/commerce-settings-keys.ts:2-5`) |
| 앱 적용 | **실제로 읽음** — 주문 상태 전환 시 `auto_complete_at` 계산 `lib/stores/apply-store-order-status-transition.ts:368-374` (`loadCommerceSettings`) |
| 판정 | **필요한 값, 화면은 통합 후보** — 칸 1개짜리 메뉴. 메뉴 status `partial` (`admin-menu.ts:794`) |

결함:
- C-CS-1 설명 문구가 현재 화면과 안 맞음: `admin_stores_commerce_settings_desc_prefix`(`lib/i18n/catalog/admin.ts:1563-1566`) = 「DB에 값이 있으면 .env보다 우선합니다. "DB 제거"는 … 주문 채팅 일치 알림음은 매장 설정(매장 신청)에서 …」 — 「DB 제거」 버튼은 없고, 알림음은 이 화면과 무관, 링크(`AdminCommerceSettingsPage.tsx` 「매장 설정 (매장 신청)」 → `/admin/stores/application-settings`) 이름도 메뉴 이름(매장 알림 설정)과 다름. 「.env」「DB」 개발자 용어 노출 (i18n SSOT §4 위반).
- C-CS-2 같은 키 묶음의 인기 메뉴 값 4개(`popular_menu_window_days`·`_min_qty`·`_top_n`·`_recommended_max`, `commerce-settings-keys.ts:7-13`) 는 앱이 읽지만(`app/api/stores/home-feed/route.ts`, `lib/stores/enrich-browse-stores-platform-popular.ts` 등) **어드민 편집 화면이 없다** → 누락 (기본값 고정).

---

## 2. 분류 요약

| 메뉴 | 분류 | 근거 |
|---|---|---|
| 실시간 상황판 | 필요 (이름·레거시 지표 정리) | 배달 주문 처리 큐·일괄 복구의 유일한 실행 화면 (DUP-2) |
| 배달 통계 | 필요 | 읽기 전용 통계, 돈 KPI 는 SSOT 로 덮어씀 |
| 라이더 | 불필요(현 운영) / 보류 | 라이더 0·등록 수단 없음 (`delivery-rider-ops-mode.ts:3-7`) |
| 배달 경고 | 필요 (라이더·정산 규칙 정리) | 경고 처리·규칙 편집 쓰기 경로 있음 |
| 자동 조치 승인 | 필요 (축소) | 스위치 DB 함수가 읽음, 정산 보류·라이더 재배정 종류는 무의미 |
| 배달 출시 점검 | 불필요 후보 (개발 도구) | 출시 전 점검표, master 전용 |
| 결제 수신 기록 | 불필요 (또는 시스템 기록으로) | 직접 결제 모델, 결제사 연동 없음 |
| 배달 거리 정책 | 필요 (반경 편집 중복 정리) | 앱 browse·주문 생성에서 실제 사용 |
| 매장 알림 설정 | 중복 | 알림음 = 통합 알림 설정과 같은 키, 라이더 스위치는 실효 없음 |
| 커머스 기본값 | 필요한 값, 별도 메뉴는 통합 후보 | 자동 완료 일수 1칸, 설명 문구 틀림 |
| (누락) 라이드 시간 출처 | 누락 (메뉴 위치) | 배달 ETA 에 쓰이나 배달 설정 메뉴에 없음 |
| (누락) 인기 메뉴 기준값 4개 | 누락 | 앱이 읽는데 편집 화면 없음 |
| (누락) 라이더 등록·삭제 | 누락 (라이더 도입 시) | insert/delete 코드 0건 |

## 3. 확인 못 한 것 (NOT_PROVEN)
- 운영 `delivery_riders` 행 수, `store_payment_events` 행 수, `delivery_operation_alert_*` 행 수 — DB 미조회.
- pg_cron 등록 상태(sla_scan·alert sync·auto action runner).
- 각 화면의 실제 표시(로그인·휴대폰·데스크톱) — 사이트 미열람.
- `/admin/stores/orders/by-store/[id]` 경로 존재 여부 (배달 경고 링크 `AdminDeliveryAlertsPage.tsx:811`).
- C-DD-1 세 편집 경로가 같은 열을 쓰는지의 정밀 확인.
- `/admin/runtime-health` 가 지금도 `enable_auto_actions` 토글을 보이는지.

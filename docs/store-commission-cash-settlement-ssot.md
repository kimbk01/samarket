# 배달 정산 · 매장 캐시 — 금융 무결성 최종 감사 보고서 및 SSOT

**작성일:** 2026-10-17 · **브랜치:** `claude/sharp-cray-89pel0`
**상태:** 코드·마이그레이션 보완 완료 / **운영 DB 미적용 · 운영 배포 전 (OWNER 승인 대기)**
**판정 표기:** PASS = 증거로 확인 · FAIL = 결함 확인 · NOT_PROVEN = 증거 부족(추정 금지)

| 구분 | 위치 |
|---|---|
| 금전 권한(SQL) | `supabase/migrations/20270510120000_store_commission_cash_ssot.sql` |
| 계약(라벨·타입·순수 함수) | `lib/stores/commission/store-commission-contract.ts` |
| 서버 진입점 | `lib/stores/commission/store-commission-writer.ts` |
| 조회(Admin = Owner) | `lib/stores/commission/load-store-commission-ledger.ts`, `store-commission-ledger-query.ts` |
| 공용 UI | `components/stores/commission/StoreCommissionLedgerParts.tsx` |
| Admin / Owner 화면 | `components/admin/stores/AdminStoreCommissionLedgerPage.tsx`, `components/business/owner/OwnerStoreSettlementsView.tsx` |
| 테스트 | `lib/stores/commission/__tests__/store-commission-ssot.test.ts` (+ 갱신된 기존 계약 테스트) |

운영 수치는 모두 2026-10-17 운영 DB(`ckdosyydvgzqwpbwuhon`) **읽기 전용** 집계다. 운영 데이터는 한 건도 변경하지 않았다.

---

## 수수료 감면 (기간 무료·요율 인하) — 단일 정의 (2026-11-30)

설계·검증: `docs/audit/delivery-fee-relief-design-2026-11-30.md` (v4) · DB `supabase/migrations/20271130120000_store_fee_reliefs.sql` · 계약 `lib/stores/fee-relief/fee-relief-contract.ts`.

| 항목 | 정의 |
|---|---|
| 규칙 | `store_fee_reliefs` 1행 = 이름(ko·en) · 무료(`free`) 또는 감면 후 요율(`rate`) · 대상(전체·업종·세부업종·매장) · [시작, 끝). 업종 요율 표는 바꾸지 않는다 |
| 판단 시각 | **부과 시각 = 조리 이후 상태 첫 진입**(게시 약관 1.0 제4조 2항). 정상 요율·감면·정산 월·캐시 차감이 같은 시각 |
| 금액 | 정상 수수료(지금 산식) → 무료면 0(요율·고정·배달비 수입 전부), 인하면 요율만 min(X, 정상). 감면액 = 정상 − 부과 |
| 기록 | 의무 행 `standard_fee_minor`(정상) · `original_fee_due_minor`(부과, 뜻 그대로) · `relief_minor` · `relief_id` · 스냅샷 `applied`. 0원도 행을 만든다: 상태 `relief`(감면 무료) / `no_fee`(정상 0) — 캐시 원장 행 없음, 이후 상태에서 재부과 없음 |
| 겹침 | 가장 유리한 1개(무료 > 낮은 요율), 같으면 매장 > 세부업종 > 업종 > 전체 > 이른 시작 > id |
| 변경 | 시작은 지금 이후만. 시작 후 끝 시각만 지금 이후로 변경·중지(끝 = 지금). 시작 전이면 취소. 소급 없음 |
| 서명 보호 | 오픈 기념 약속·매장 전용 무료 규칙(`launch_free_store:<id>`)을 줄이거나 중지·취소해 **그 매장**의 무료가 입점 서약 날짜보다 일찍 끝나면 거절(`store_fee_relief_signed_violation`, 바뀌는 매장만 검사 · 2026-11-30 마무리 감사) |
| 오픈 기념 약속 | 전체 매장·무료 규칙 하나 = 배너·입점 신청·서명의 「~까지 무료」 출처(시작된 것만). 기간이 겹치지 않으면 끝난 뒤 감면 탭에서 다시 만들 수 있다. 바꾸면 배달 오픈 저장본(60초)을 바로 비운다 |
| 표시 | 수수료를 실제로 줄이는 감면만 「감면 중·예정」으로 보인다(`store_fee_relief_lowers_fee` — 수수료 0 매장·정상 이상 요율은 제외). 수수료 표기는 한 함수(`feeReliefFeeLabel`: 「7%」·「7% + ₱10」·「₱10」) — 관리자 허브·사장님 카드·홈 띠·다음 일정 공용 |
| 순감면액 | 감면액 − (최종 취소·환불이고 매장 순수수료 0 인 주문의 감면액) |
| 무결성 | `standard_eq_charged_plus_relief`, `status_matches_amounts`(relief/no_fee 규칙) — 예외 알림 연결 |
| 화면 | 관리자 수수료 정책 › 감면 탭 · 정산 원장(관리자 = 사장님 같은 함수) · 사장님 정산 카드·홈 띠. 고객 화면 노출 없음 |

---

## 2단계 2-B. 판매 수수료 계약(D-3) · 플랫폼 지급 레일(D-2 안 A) — 단일 정의 (2026-10-21)

Owner 결정(고정): **D-3 = 현행 계약 유지 + 명문화 + `delivery_fee_mode='percent'` 저장 거부**, **D-2 = 안 A(레일 분리)**, **D-5 = 과거 데이터 정정·소급 없음**. 근거 문서: `docs/audit/delivery-owner-2026-10-20/H-stage2-money-policy.md`.

### 판매 수수료 산식 (D-3 · 운영 `store_commission_charge_order_internal` 원문 그대로)

| 항목 | 정의 |
|---|---|
| 기준액 `base` (PHP) | `payment_amount` **(배달비 포함)** + `gift_redemption_amount` **(상품권 사용 총액)** + `platform_funded_amount` (플랫폼 부담 쿠폰). 매장 부담 쿠폰(`store_funded_amount`)은 결제액에서 이미 빠져 기준액에 없다. |
| 요율 수수료 | `min(base, floor(base × fee_percent / 100))` — 원 단위 절사 |
| 판매 수수료 | `min(base, 요율 수수료 + fixed_fee)` → × 100 = 캐시 minor(센타보) |
| 배달비 수수료 | `delivery_fee_mode='percent'` 이면 배달비 × % 를 **추가** 부과하는 분기가 함수에 남아 있으나, 배달비가 이미 기준액(`payment_amount`) 안에 있어 **이중 부과**가 된다 → 정책 저장 거부: 관리자 API(`/api/admin/store-fee-policies` POST·PATCH, 오류 `delivery_fee_percent_mode_disabled`) + DB `store_fee_policies_delivery_fee_mode_not_percent_chk` (NOT VALID — 기존 행 재검사 안 함, 운영 percent 정책 0건 확인). |
| 상품권 사용분 | **상품권 수수료(`platform_fee_rate`, 운영 10%)와 판매 수수료(7%)를 모두 부담**한다(현행 계약 — 변경은 별도 Owner 결정). |
| 부과 시점 | 조리 이후 상태 첫 진입 시 1회, 같은 상태 UPDATE 트랜잭션(트리거). TS 는 수수료 금액을 쓰지 않는다. 취소·환불 환급은 `admin_decide_store_commission_adjustment` 로만. |
| TS 미러(표시·테스트 전용) | `computeStoreSaleCommissionPhp` (`lib/stores/commission/store-commission-contract.ts`) |

### 플랫폼 → 매장 지급 레일 (D-2 안 A · 자산 통합 금지)

| 돈 | 레일 | 기록 |
|---|---|---|
| 고객 직접 결제 `payment_amount` | 매장이 직접 수령 — 플랫폼 지급 없음 | `store_orders.payment_amount` |
| 상품권 사용 순액 `merchant_net_amount` | **상품권 정산 레일**: 주문 완료 시 `gift_certificate_revenue_ledger` REVENUE_AVAILABLE → 관리자 지급 `gift_certificate_admin_store_payout`(관리자 재확인 · 지급 가능액 이하 · 참조번호 필수·중복 금지 · 멱등키 · `PAYOUT_PAID` 원장 + `audit_logs`) → `gift_certificate_store_payouts`. **Coin 에 넣지 않는다.** | 사용 `gift_certificate_redemptions`, 지급 가능 `gift_certificate_store_revenue_available`, 지급 현황 `gift_certificate_store_payout_summary` (관리자·오너 동일 SQL) |
| 플랫폼 부담 쿠폰 `platform_funded_amount` | **Coin**: 주문 완료 시 `sale_coin:{orderId}` 로 그 금액만 적립(`credit_coin_from_confirmed_sale` 가 초과 시 `coin_mint_exceeds_platform_held`) → 기존 Coin 출금 | `store_economic_point_ledger` |

분류 SQL `store_platform_payable_page`: `coin_due_php` = 플랫폼 쿠폰, `gift_rail_net_php` = 상품권 순액, `platform_owes_php` = 상품권 순액 + 쿠폰 Coin, `payable_php` = 아직 Coin 미적립 쿠폰. 항등식: **직접 수령 + 상품권 레일 순액 + Coin = 매장 판매 수령액(상품권 수수료 차감 후)**.

### 계산 사례 (H §2 · 운영 판단 기준 예시)

주문: 상품 ₱1,000 · 배달비 ₱50 · 매장 부담 쿠폰 ₱100 · 플랫폼 부담 쿠폰 ₱40 · 상품권 ₱300(수수료 10%) · 정책 7%, 고정 0.

| 단계 | 금액 |
|---|---|
| 고객 → 매장 직접 결제 `payment_amount` | 1,050 − 140 − 300 = **610** (배달비 50 포함) |
| 상품권 수수료(플랫폼 수익) / 매장 순액 | 300 × 10% = 30 / **270** (상품권 정산 레일) |
| 플랫폼 부담 쿠폰 → Coin | **40** |
| **플랫폼 → 매장 지급** | 상품권 270(레일) + Coin 40 = **310** |
| 판매 수수료 기준액 | 610 + 300 + 40 = **950** (배달비 50 포함, 상품권 총액 포함) |
| 판매 수수료 | min(950, floor(950 × 7 / 100)) + 0 = **66** (캐시 차감 6,600 minor) |
| 매장 최종 | 610 + 310 − 66 = **854** = 1,050 − 매장 쿠폰 100 − 상품권 수수료 30 − 판매 수수료 66 |
| 항등식 | 610 + 270 + 40 = 920 = 1,050 − 100 − 30 |

### 적용 시점 · 과거 데이터 (D-5)

- 새 규칙은 반영 이후 완료 주문부터. 기준 시각 **2026-10-20 20:30 UTC** 이전에 적립된 `sale_coin` 행(이전 규칙: 상품권 총액 + 쿠폰)은 **정정·회수·재적립하지 않는다** — `store_platform_payable_page` 의 `legacy_preserved` 와 무결성 보고 `store_commission_integrity_report` → `sale_coin_le_platform_coupon.legacy_preserved` 로 분류만 한다(신규 위반만 `violations`).
- 상품권 레일의 기존 REVENUE_AVAILABLE 잔액은 정리하지 않는다 — 관리자가 실제 이체 후 지급 RPC 로 기록할 때만 줄어든다.
- 마이그레이션: `20270603120000`(상품권 지급 레일) · `20270603120100`(Coin = 쿠폰만, 분류) · `20270603120200`(무결성 검사) · `20270603120300`(percent 거부). 격리 테스트: `supabase/tests/isolated/stage2-2b/run.sh`.

---

## 4차. 관리자·오너 정산 UI/UX/CTA 통합 (2026-10-17)

### 4-1. 현재 운영 화면 문제 (첨부 `/admin/store-settlements?unpaid_only=1`)
- 운영 화면은 main 의 구 컴포넌트 `AdminStoreSettlementsPage` 다(이 브랜치는 미배포). 모든 주문 행에 [정산 검토] 반복, `store_settlements` 스냅샷(정산 예정 ₱3,119,420·미처리 501)을 지급 큐로 표시, 주문·수수료·지급·환불·상태가 한 표에 혼재.
- 이 브랜치에서는 같은 경로가 `AdminStoreCommissionLedgerPage`(수수료·캐시 원장)로 교체되어 있으나, 구 링크(`?unpaid_only=1`, `?settlement_status=…`, `?id=…`)는 기본 탭으로 떨어지고 안내가 없었다.

### 4-2. 수정
| 항목 | 내용 |
|---|---|
| 정산 메뉴 구조 | 상단 업무 카드 4개(자동 수수료 · 미납 관리 · 환불 검토 · 원장 대조, 전체 기간·필터 무관) → 탭 A 전체 거래 / B 취소·환불 검토(검토 대기·환급 승인·환급 반려·전체 결정) / C 매장 캐시(매장별 잔액·미납·순잔액·주문 제한 + 차단 정책 + 캐시 거래) / D 금융 예외(무결성 검사 · 코인 과다·과거 수동 지급, 확인 전용) / 별도 레일 플랫폼 지급 의무 |
| CTA | 정상 주문: [상세]만. [수수료 결정]은 `review_required` 행에만. 결정 = 2단계(선택+사유 2자 이상 → 확정), 모달별 멱등 키, `busyRef` 연타 방지, 처리 결과 배너. 금융 예외 탭에 정정 CTA 없음 |
| 행 상태 디자인 | 검토 대기=warning-soft, 환급 승인=success-soft, 환급 반려=danger-soft, 원장 이상=danger-soft+경고 배지, 정상=기본. **결정이 상태보다 우선**(반려됐지만 미납이 남은 행도 '환급 반려'로 표시 + 미납 칩). 색 + 텍스트 배지 동시, 디자인 토큰 |
| 상세 패널 | 관리자·오너 공용 `CommissionOrderDetailPanel`: 기준액·원래 수수료·실제 캐시 차감·현재 미납·캐시 환급·미납 취소·환급 가능액·순수수료, 부과 시점 고정 정책(정책명·범위·요율·요율/고정/배달 수수료), 처리 이력(부과→검토 대기→결정·사유·관리자), 주문 상세 링크. PC 우측 패널 / 모바일 하단 시트, Esc 닫기 |
| 표 | 공용 `CommissionLedgerTable`: 주문번호 열(좌)·액션 열(우) 고정, 표 내부 가로 스크롤 + 안내 문구 + 우측 그림자, 페이지 세로 스크롤 분리, 상·하단 페이지 바(전체 N건 중 a–b · 이 페이지 n건 · « 이전 n/m 다음 »), 로딩/빈 결과/오류 상태 |
| SQL | 원장 필터 `approved`(approve·legacy_auto)/`rejected`(reject) 추가, 지급 의무 함수 `p_view`(payable·exceptions·all) — 금융 예외 목록을 SQL 에서 페이지 단위로 필터 |
| 구 링크 | `unpaid_only`/`settlement_status`/`id` → [플랫폼 지급 의무] 탭 + "주문별 정산 큐 폐지" 안내. 대시보드 소스 매트릭스 링크를 검토 큐로 교정 |
| 오너 | 같은 표·패널·필터·탭(전체 거래·취소·환불·캐시·지급 의무), 결정 CTA 없음, 검토 중 안내 문구 |
| 관리자 대비 | `data-admin` 에서 sam-primary 가 의도적으로 옅어져 주요 버튼을 `--admin-action-primary-*` 로 고정. 페이지 배경은 관리자 콘솔 기본 배경 유지. 일별 합계는 접이식(원장 표가 위로) |

### 4-3. 실측 검증
| 검증 | 결과 |
|---|---|
| 테스트 DB(dibay-test) 실제 SQL — 마이그레이션+시드(매장 2, 주문 532)+결정, **트랜잭션 롤백** | PASS — 부과 531(중복 0, 조리 전 취소 무부과), 관리자 vs 오너 행 불일치 0, 일=월=매장=전체 순수수료 3,938,900, Manila 9월 354건·일별 합 일치·기간 밖 0, 무결성 6항목 0, 부분 승인·반려·멱등 재전송·이중 결정 거부, 지급 의무 ₱40·예외 1. 원장 UPDATE 시도는 `business_cash_ledger is immutable` 로 거부 |
| 브라우저(Playwright/Chromium) — 실제 관리자 셸·컴포넌트·로더·쿼리 파서, API 응답은 위 SQL 결과와 16개 값이 일치하는 복제 데이터 | **88/88 PASS** (복제 데이터 = SQL 값 16개 일치 검사 포함) — PC 1440·태블릿 가로 1194/1024(라이트·다크)·모바일 390: 페이지 가로 스크롤 0, 헤더·데이터 열 정렬, 표 가로 스크롤 시 안내 표시, 주문번호 열 고정·액션 열 도달, 상태별 행 색(라이트·다크 서로 다름·불투명)+배지, 상세 패널 뷰포트 내. 페이지 531건 1/6→6/6(31건), 빈 결과, 오류 상태, Manila 기간 354건(서버 경계 계산), 구 URL 안내, 정상 행 CTA 없음, 결정 다음 버튼 사유 검증, 확인 단계 닫기 시 전송 0, 확정 더블클릭 → 결정 1건, 결과 배너, 승인 필터 이동, 관리자=오너 상세 금액(3건) 일치, 오너 결정 CTA 0, 오너에 결정 반영, 매장 캐시·금융 예외·지급 의무 탭(태블릿·모바일) |
| `npm run ci` | 4-5 참조 |

### 4-4. 남은 문제
1. **실제 인증 E2E (실서버 로그인 + 실 DB API) — NOT_PROVEN**: 서비스 키가 없어 API 라우트 계층(권한 검사·HTTP)은 모의로 대체했다. 로더·쿼리 파서·SQL·UI 는 실제 코드.
2. **별도 DB 세션 동시성 — NOT_PROVEN**: 테스트 DB에 마이그레이션 영구 적용이 권한 정책(Blind Apply)으로 차단됨. 단일 세션 롤백 검증만 수행. 영구 적용 승인 시 실행 가능.
3. 기존 결함(이번 변경 무관, 별도 작업 제안): 오너 URL 훅 `useOwnerAdminUrlSearchParams` 하이드레이션 불일치 경고.
4. 운영 데이터 결정(₱225, Coin, 진행 중 19건, 차단 정책) — 3차와 동일, 미실행.

### 4-5. 판정
- UI/UX/CTA: 실측 PASS (모의 API 경계 명시). 금융 SSOT: 테스트 DB SQL PASS(롤백). 실서버 E2E·동시성 NOT_PROVEN.
- **HARD LOCK: 미완료** — 운영 마이그레이션·배포 전 4-4 의 1·2 와 OWNER 결정 필요.

## 4차 추가. 관리자 금융 알림 SSOT — 예외만 알림 (2026-10-17)

### N-1. 정책 (`SETTLEMENT_SILENT_EVENTS` 테스트로 고정)
| 이벤트 | 관리자 알림 |
|---|---|
| 신규 주문 · 접수 · 조리 시작 수수료 부과 · 배달 진행 · 완료 · 캐시 충전 · 미납 자동 상계 | 없음 (원장·정산 화면에서 조회) |
| 조리 이후 취소·환불 → 수수료 검토 필요 | **1건** (`settlement_commission_review`, warning) |
| 환급 승인·반려 완료 | 새 알림 없음 — 기존 알림의 처리 상태가 큐 기준으로 바뀜 |
| 수수료 부과 실패 (상태 변경 거부) | **1건** / (주문, 목표 상태) (`settlement_financial_exception`, critical) |
| 캐시 잔액 ≠ 원장 합계 · 무결성 위반(이중 차감·환급 의심 포함) | **1건** / 매장·차이값 또는 의무 건 |
| 코인 과다 지급(중복 지급 의심) · 과거 수동 지급 | **1건** / 주문 |
| 캐시 부족 주문 자동 차단 | 없음 (매장 캐시·금융 예외 화면) |

알림이 없어도 모든 주문은 정산 원장에서 조회된다.

### N-2. 설계 (기존 R13 관리자 알림 재사용 — 일반 주문·오너 알림 무변경)
- 생성: SQL → `admin_notification_outbox_enqueue` (source_key UNIQUE) → 기존 워커 → `admin_notifications`(수신자별, `UNIQUE(recipient, dedupe_key)`) · 권한 `business` 보유 관리자에게만 팬아웃·조회.
  - 검토: 상태 전환 트리거의 취소·환불 분기에서만 `store_commission_notify_review` (키 `settlement_review:<의무 id>`). 부과 경로·결정 함수·차단 트리거에는 알림 호출 없음.
  - 부과 실패: 상태 전환 409 경로에서 `store_commission_notify_charge_failure` (best effort, 주문 응답을 막지 않음).
  - 예외 스캔: cron `admin-notification-delivery` 가 워커 전에 `store_commission_enqueue_exception_notifications()` 호출 — 누락 검토 재생, 잔액≠원장, 무결성 위반, 코인 과다·과거 수동 지급. 키가 고정이라 재실행 시 추가 0.
  - 알림 함수 실패는 RAISE WARNING 후 false — 주문·수수료 트랜잭션을 롤백시키지 않는다.
- 표시: 제목 `[취소·환불 수수료 검토] 매장명 · #주문번호`, 본문 부과·캐시 차감·미납, 발생 시간. 링크 `/admin/store-settlements?tab=ledger&order_no=…&open=<의무 id>` → 해당 주문 상세 자동 열림.
- 처리 상태: 알림에 저장하지 않고 조회 시 `store_sale_fee_obligations.adjustment_status` 를 읽어 계산(`withSettlementWorkStatus`) — 검토 대기(노랑) / 환급 승인 완료·환급 반려 완료(초록) / 확인 필요(경고색). 텍스트 배지 동시 표기. **읽음(`read_at`)과 분리**.
- 권한: 헬퍼·스캔은 service_role 전용, `notify_review` 는 내부 전용(service_role 포함 회수).

### N-3. 검증
| 검증 | 결과 |
|---|---|
| dibay-test 실제 SQL(마이그레이션 알림 함수·트리거 원문), **트랜잭션 롤백** | PASS — 정상 주문 60건 전체 수명주기 + 조리 전 취소 → outbox 0 · 취소/환불 5 → 5 · 재플래그·직접 재호출·동일 상태 UPDATE·재스캔 → 5 유지 · 결정 3건 → 5 유지(큐 상태만 변경) · 코인 과다·잔액 불일치 → 각 1, 재스캔 추가 0 · 부과 실패 true→재시도 false |
| 단위·정적 테스트 `lib/admin/notifications/__tests__/settlement-admin-notification-ssot.test.ts` | 16/16 PASS (정책·키·권한·cron·라이브 상태·읽음 분리·비관리자 차단·기준선·부과 실패 가드) |
| 기존 알림 회귀 (관리자 R13·회원 제외·주문·오너·배지) | 581 파일 / 4,099 테스트 PASS |
| 브라우저(실제 `AdminInboxPageClient` + 정산 페이지, 모의 API · 처리 상태는 실제 `withSettlementWorkStatus`) | **50/50 PASS** — 태블릿 1024(라이트·다크)·1194, PC 1440 다크, 모바일 390: 7건 각 1회, 상태 배지 텍스트+색 구분, 읽음 배지 분리, 기존 고객센터 알림 무변경, 가로 스크롤 0 · 태블릿 탭 → 해당 주문 상세 자동 열림 → 결정 → 같은 알림이 '환급 승인 완료'로 변경·새 알림 0·읽음 유지 · business 권한 없는 관리자: 정산 알림 숨김 · 비관리자: 항목 0 |

운영 기존 예외(읽기 전용 산출, 모두 QA 매장 `19085860…` 나의 오른손딸방 · 최근 30일 주문 0): 잔액≠원장 1(₱225) · 코인 과다 6(SO1789099652781eb6d, SO1788671604551373f, SO178863377838119c6, SO1788493493431a806, SO178830923261613b7, SO1788306059685407a) · 과거 수동 지급 2(SO17873208610169997, SO1787315863815a9ab, 2026-08-21 paid) = **9건**, 검토 백필 0(취소·환불 의무 3건 모두 waived). 모두 3차 보고서에 기록된 OWNER 결정 대기 항목이라 신규 알림 대상이 아니다 → 마이그레이션 §12 **알림 시작 기준선**: 적용 시점 예외를 같은 source_key 로 outbox 에 `delivered`(delivered_at NULL, payload.baseline, last_error `baseline_preexisting`)로 기록 — 워커는 pending 만 처리, enqueue 는 `ON CONFLICT DO NOTHING`, 상태 통계는 dead·pending 만, 알림함·배지는 `admin_notifications` 만 읽으므로 발송·읽음·배지·통계 영향 없음. 원장·예외 화면 조회는 그대로. 무결성 위반 알림 수는 마이그레이션 적용 전이라 NOT_PROVEN.

수수료 부과 실패: 거부된 상태 변경(트리거 RAISE)은 요청 트랜잭션 전체가 롤백되고, 알림은 409 응답 경로에서 **별도 RPC 트랜잭션**으로 기록(대상 상태에 실제 도달했으면 기록 안 함). 같은 트랜잭션 안에서 기록하지 않으므로 원자성은 유지된다. 실제 DB에서 "거부·롤백 후 알림 1건 잔존"을 재현하는 검증은 실행 타임아웃(3회)으로 **NOT_PROVEN**.

### N-4. 남은 문제
- 실서버 로그인 + 운영 DB 기반 알림 E2E, 실제 푸시 수신 — **NOT_PROVEN** (모의 API 브라우저 검증만).
- 알림 본문 금액은 플래그 시점 값(고정). 이후 상태는 배지(라이브)로 확인.

---

## 4차 추가 2. 관리자 · 매장 오너 · 주문자 3자 금융 SSOT (2026-10-17)

### 역할별 금액 정의 (같은 주문 원장)
| 값 | 원천 | 관리자 | 오너 | 주문자 |
|---|---|---|---|---|
| 고객 결제액 | `store_orders.payment_amount` + `buyer_payment_method` | 주문 상세 | 주문 카드 "고객 추가 결제" | 목록 카드 금액 = 상세 "총액" (`buyerPaidAmountPhp`) |
| 상품권 · 쿠폰 할인 | `gift_redemption_amount` · `discount_amount` | ○ | ○ | 영수증 줄 |
| 플랫폼 쿠폰 부담 | `platform_funded_amount` | ○ | ○ | **비노출** |
| 수수료 기준액 = 고객 결제 + 상품권 + 플랫폼 쿠폰 | 수수료 의무(부과 시점 고정) | 원장 상세 | 원장 상세 (관리자와 동일 컴포넌트·동일 SQL) | **비노출** |
| 수수료 · 캐시 차감 · 미납 · 수수료 환급(관리자 결정) | `store_sale_fee_obligations` · `business_cash_ledger` · `store_commission_adjustments` | ○ + 결정 CTA | ○ 조회 전용 | **비노출** |
| 고객 환불 | `order_status`/`payment_status` (`refund_requested` → `refunded`) | ○ | ○ | 환불 요청·상태 |

- 고객 환불과 매장 수수료 환급은 다른 사건이다. 주문자 문구에 정산·수수료·캐시·미납·환급을 쓰지 않는다(테스트로 고정).
- 주문자 API(목록·상세)는 `stripStoreInternalOrderFields` 로 `admin_note`·`admin_flagged`·`dispute_status`·`commission_base_amount`·`store_funded_amount`·`platform_funded_amount`·`funding_mode`·`merchant_revenue_amount` 를 제거한다(`lib/stores/buyer-store-order-money.ts`). 이전에는 `to_jsonb(o.*)` 전체가 노출됐다.

### 수정
| # | 결함 | 수정 |
|---|---|---|
| D1 | 주문자 목록 카드 금액이 매장 귀속 매출(결제+상품권+플랫폼 쿠폰) | 고객 결제액(상세 총액과 동일) |
| D2 | 주문자 API 에 내부·관리자 필드 노출 | 목록·상세 응답에서 제거 |
| D3 | 주문자 문구 "현장·직접 정산" · "금액 정산은 매장과 직접" | "매장에 직접 결제" · "결제 금액은 매장과 직접 주고받으시면 됩니다" |
| D4 | 오너 원장 "캐시 충전" → 거래 내역 탭 | 충전 폼(`section=convert`) |
| D5 | 오너 재무 미납 행 링크의 `orderId` 를 원장이 무시 | `order_no`+`open` → 원장이 전체 기간·해당 주문으로 필터하고 상세 자동 열림 |
| D6 | `ownerOrderFinanceHref` → 존재하지 않는 `/stores/owner/orders/{id}` (404) | 기존 주문 화면(`order_id` 펼침) |
| D7 | 오너 수수료 이의 제기 수단 없음 | 상세 패널 "이 주문 수수료 문의·이의 제기" → 고객센터 정산 문의(관련 항목 = 주문, `SETTLEMENT` 에 `STORE_ORDER` 참조 허용) |

### 검증
| 검증 | 결과 |
|---|---|
| 단위·정적 `lib/stores/__tests__/three-party-order-money-ssot.test.ts` | 14/14 PASS (실제 조립 함수로 목록·상세 응답에 내부 필드 0, 카드 금액, 문구, 오너 CTA·딥링크, 지원 카테고리 + UI/UX/CTA 계약 5건: 관리자 결정·차단 대화상자 = `DibayDialog` + 위험색 확정, 관리자 콘솔 배경 유지, 터치·눌림 피드백과 행 키보드·터치 조작, 오너 CTA = `OwnerCta` 계약 + 지원 시트 전 패널 닫기, 주문자 상세의 결제 수단·결제 상태 분리) |
| 영향 범위 기존 테스트 (finance·support·stores·delivery·mypage) | 297 파일 / 2,258 PASS |
| 브라우저 3자 대조 (실제 화면 컴포넌트, API 응답 = 실제 조립 함수·로더 + SQL 결과 복제 데이터; 모의 API) | **58/58 PASS** — iPhone 390 · Android 폰 412(다크) · Android 태블릿 800 · 태블릿 1024(다크) · PC 1440. 같은 주문 S0QACOUPON: 주문자 상세 총액·목록 카드 ₱460, 수수료·관리자 문구 0, 응답 내부 필드 0, 가로 스크롤 0 / 오너 딥링크 → 상세 자동 열림, 기준액 ₱500 = ₱460 + 플랫폼 쿠폰 ₱40, 충전 CTA → 충전 폼, 문의 CTA → 정산 문의 모달(관련 항목 주문), 결정 CTA 0 / 관리자 = 오너 금액 블록 문자 단위 일치 |
| 실제 계정 · 실제 DB 3자 E2E | **NOT_PROVEN** (모의 API) |

## 4차 추가 3. 레거시 UI/UX/CTA 정합 (2026-10-17)

DIBAY 는 다크 모드가 없다 — 배경은 레거시(관리자 콘솔 · 매장 사장님 `data-biz` · 주문자 화면) 그대로 유지하고, 이전 라운드의 다크 대응 배경 변경(관리자 정산 페이지 · 알림함 루트 `bg-sam-app`)은 되돌렸다. 검증 기준은 라이트 화면.

### 수정
| 영역 | 레거시 기준 | 수정 |
|---|---|---|
| 관리자 결정 · 차단 정책 모달 | `DibayDialog` + `DibayOverlayButton` (좌 보조 · 우 주색/위험, 눌림 0.98, 로딩 스피너, Esc/배경 닫기) | 자체 div 모달 → `DibayDialog`. 확인 단계 [이전] 으로 입력 유지 복귀, 승인 = 주색(녹), 반려 = 위험(적), 차단 정책 적용 = 위험. 실패 시 "처리하지 못했습니다. 내용은 그대로 두었으니 다시 시도해 주세요." + 입력 유지 + 같은 멱등 키로 재시도 |
| 칩 · 페이지 버튼 · 행 버튼 · 관리자 주요 버튼 · KPI 카드 | `touch-manipulation`, `active:` 피드백, 터치 높이 | `COMMISSION_PRESS` / `ROW_ACTION_BTN` 공용 클래스, 관리자 주요 버튼 `active:` + `focus-visible` |
| 표 행 | 행 전체 클릭 + 행 내부 버튼 `stopPropagation` | 행 눌림 피드백, Enter/Space 진입, 선택 행 외곽선 유지 |
| 상세 패널 닫기 · 관리자 새로고침 | `sam-btn--cancel` · 외곽선 버튼 | 적용 (관리자 콘솔에서 글자처럼 보이던 새로고침을 버튼으로) |
| 오너 CTA | `OwnerCta.primary / secondary / tertiary` | 적용. **공통 결함 원천 수정**: 레거시 `.sam-btn*:active` 는 `@layer components` 라 `OwnerCta` 의 `bg-*` 유틸리티가 항상 이겨 눌림이 보이지 않았다(primary 재현). `lib/business/owner-cta-classes.ts` 각 변형에 같은 의도의 `not-disabled:active:` 유틸 추가(primary=hover 색, secondary=brightness .97, tertiary/ghost=primary-soft, danger=brightness .95) — 평상시 스타일 불변, `<a>`·`<button>` 모두 적용, 비활성 무반응. 정산 화면 전용 보강은 제거. 브라우저 회귀(레거시 vs 수정 클래스 나란히, iPhone 390·Android 태블릿 가로·PC) **111/111 PASS** ×2회. `primaryCombo`/`secondaryCombo` 는 레거시에서도 평상시 배경 투명 — 저장소 사용 0곳, 별도 결함 |
| 오너 문의 | 고객센터 시트 | 문의 시 상세 패널을 먼저 닫아 시트 중첩 제거 |
| 주문자 결제 칸 | — | "결제 방법" 칸에 결제 상태가 표시되던 결함 → [결제 수단: GCash/COD…] · [결제 상태: 결제 완료(매장에 직접 결제)…] 분리, `paymentMethodLabel` → `paymentStatusLabel` 로 의미 정정 |
| 보조 문구 대비 | — | 정산 화면 `text-sam-meta`(라이트 2.4~2.6:1) → `text-sam-muted` |

### 검증 (실제 컴포넌트 · 모의 API · 라이트)
**130/130 PASS** — iPhone 390 · Android 폰 412 · Android 태블릿 가로 1280×800 · 태블릿 1024 · PC 1440.
- 관리자: 제목, 활성 탭 1개·시각 구분, 탭/행/주요 버튼/대화상자 버튼 눌림(CDP `:active` 강제 후 계산 스타일 비교), 행 내부 [수수료 결정] → 대화상자만 열림(상세 패널 0), 사유 2자 미만 [다음] 비활성, [취소]·Esc → 요청 0, 반려 = destructive · 승인 = primary, [이전] 입력 유지, 처리 중 버튼 비활성 + 스피너, 실패 → 안내·입력 유지·원장 무변경, 재시도 + 연타 → 요청 2(실패 1 + 성공 1)·결정 1건, 성공 배너 + 검토 대기 목록에서 사라짐, 새로고침 외곽선 버튼, 터치 높이 ≥36px, 가로 스크롤 0, 글자 대비 ≥3:1.
- 오너: 충전·주문 관리 = `OwnerCta` + 눌림, ≥44px, 충전 → `/stores/owner/finance?…section=convert`, 주문 관리 → `/stores/owner/orders?storeId=…`, 상세 [주문 상세 보기] → 해당 주문(`order_id`), 결정 CTA 0, 문의 → 정산 문의(관련 항목 주문) + 상세 패널 닫힘, 가로 스크롤 0, 대비 ≥3:1.
- 주문자: 결제 수단 = GCash / 결제 상태 = 결제 완료 분리, 기존 CTA(주문 진행 채팅·매장 보기·다시 주문하기·리뷰) 유지, 수수료·캐시·정산·관리자 문구 0, 대비 ≥3:1, 대기 주문 [주문 취소] → PATCH 1회 · 취소 상태 반영.
- 실제 계정 · 실제 DB · 실제 Android/iOS WebView 기기: **NOT_PROVEN** (Chromium 모바일 에뮬레이션).

## 0. 3차 보완 보고 — 원인 → 수정 → 검증 증거 → 미해결 → 최종 판정

### 0-1. 원인

| # | 결함 | 원인 (증거) |
|---|---|---|
| A | 재무 컨트롤 플레인·매장 재무제표·배달 운영 KPI·업체 목록이 **₱3,119,420 "지급 대기"** 표시 | 화면이 레거시 `store_settlements.settlement_status IN (scheduled, held, processing)` 를 지급 큐로 읽음. 직접 결제 모델에서 이 501건(₱3,119,420)은 **매장이 이미 고객에게 받은 돈의 스냅샷**이다. 플랫폼 보유분(선물·플랫폼 쿠폰) ₱21,040 중 ₱21,000(23건)은 상품권 정산 레일(`gift_certificate_redemptions` → `gift_certificate_revenue_ledger`, 매장 순액 ₱18,900)에서 이미 매장 몫으로 기록·지급되므로, 배달 정산의 실제 플랫폼 지급 의무는 **플랫폼 쿠폰 ₱40 (1건)** 이다. (3차 중간 수치 ₱18,040은 상품권 레일과 **이중 계산** — 최종 검증에서 발견·수정, §0-3) |
| B | 매장 `19085860…`(나의 오른손딸방) 잔액 ₱0 ≠ 원장 합계 ₱225 | 원장 체인 단절 4곳(−37,000 / +10,000 / −5,500 / +10,000 centavo = −₱225, 2026-09-01 13:40:01–13:40:19 UTC)이 원장 행 없이 잔액만 움직였다. 9/7 단절(−6,300 / +13,600 / −7,300)은 같은 트랜잭션 정렬 문제로 합 0. 직후 QA 주문(LC…: 248f9015, dcf56823, a11bac5e, 63652c9d — 2026-08-28 생성, 앱 감사로그 없음)의 수수료 처리가 이어지며, 완료 주문 248f9015·a11bac5e의 수수료가 자동 역분개됨 → **운영 DB에 직접 RPC를 호출한 QA 스크립트**가 원인일 가능성이 높다. 스크립트 원문은 git 이력(10/14 시작)에 없어 **NOT_PROVEN**. |
| C | "미징수 수수료 ₱97,356" | 2026-05~09 완료 주문 503건(11개 매장)의 정산 스냅샷 수수료(당시 3% + 배달비) 합(3차 재집계 ₱97,408 — 2차 수치와의 차이 ₱52는 집계 범위 차이로 원인 미확정). 당시에는 캐시 차감 제도 자체가 없었다(현 정책 7%). **받을 돈(채권)이 아니다.** 주문별 분류: 이미 부과 10건(납부 ₱684·미납 ₱38), 스냅샷 없음 6건, 종료+의무 있음 3건, 종료·미부과 175건(스냅샷 ₱280), 나머지 완료 주문. `store_sale_fee_obligations.order_id` UNIQUE → 중복 청구 불가. |
| D | Coin 과다 6,050 + 출처 불명 5,820 | 모두 QA 패턴 매장(`19085860…`). 완료 주문 발행 9,050 = 직접 결제분 과다 6,050 + 선물 3,000(정상). 환불 2,700은 전액 역분개. 삭제된 주문의 SALE_EARN 5,820(주문 행 없음 → 출처 추적 불가). 판매코인이 없는 완료 주문 5건에 REVERSAL 4,620. 그 외 GIFT_REDEMPTION_EARN 900, 전환 −211, 출금 지급 8. 잔액 10,931 = 원장 합계(일치). QA 키(qa / prod-e2e / cut-i-p0 / prod_wd) 15행, LC 주문 10건. 다른 활동 매장(만두네집)은 정상. **6,050과 5,820은 서로 다른 행 집합**(완료 주문 연결 vs 삭제 주문) → 이중 계산 없음. |
| E | 진행 중 19건 부과 시점 미정 | 마이그레이션 이전에 조리를 시작한 주문은 의무 행이 없다. 트리거는 "조리 이후 상태로 바뀌는 순간" 부과하므로 **다음 상태 전이 1회에 그 시점 정책으로 부과**된다(취소요청 53건은 조리 상태로 복원될 때만). |
| T | 1·2차 보고의 "tsc PASS" | `npx tsc --noEmit -p .` 는 루트 `tsconfig.json`(`files: []`)을 써서 **아무 파일도 검사하지 않았다.** CI가 쓰는 `typecheck:build`(`tsconfig.build.json`)는 `adjustments/route.ts:88` TS2783(`ok` 중복)으로 실패했고 Vercel 빌드(ed21422)도 같은 이유로 실패. **이전 보고의 tsc PASS는 무효.** |

### 0-2. 수정 (코드 · 운영 데이터 변경 없음)

| 영역 | 변경 |
|---|---|
| A — 분류 SSOT | SQL `store_platform_payable_page` 신설: 완료 주문을 `direct_collected`(매장 직접 수령, 지급 대상 아님) / `payable`(플랫폼 보유 − 상품권 레일분 − 코인 지급분 > 0) / `gift_rail`(상품권 정산 레일에서 지급, 여기서 지급 안 함) / `legacy_manual_paid`(과거 수동 지급, 검토) 로 분류. "지급 의무만" 보기는 `payable`·`legacy_manual_paid` 만 표시. 원본 `store_settlements` 는 읽기만 하고 변경하지 않는다. |
| A — 화면 | 재무 컨트롤 플레인(큐·현재상태·바로가기·섹션), 매장 재무제표(판매·수수료·지급 의무·수수료 행), 배달 운영 KPI(오늘 순수수료·오늘 지급 의무), 배달 도메인 대시보드 링크, 업체 목록/상세 배지·KPI, 오너 재무 화면, Admin/Owner 정산 화면 "플랫폼 지급 의무" 탭 — **모두 같은 SQL 함수**. 레거시 스냅샷은 "참고 · 지급 의무 아님 · 원본 보존"으로만 표시. 주문별 지급 버튼 없음. |
| 기간 SSOT | 기간 = **Asia/Manila 영업일**, 저장은 UTC 유지. 서버 `resolveStoreCommissionPeriod` 가 [마닐라 자정, 다음 자정) UTC 경계를 계산(브라우저 계산 없음), SQL 일/월 버킷은 `AT TIME ZONE 'Asia/Manila'`. 화면 시각 표기 `YYYY-MM-DD HH:mm PHT`. 매장 재무제표도 같은 해석기로 전환(이전: 마닐라 날짜를 UTC 자정으로 잘못 변환). |
| 기간 기준 열 (2026-11-03 사장님 매출 1단계, `20271104100000`) | 지급 의무 `store_platform_payable_page` 기간 = 주문 **완료 시각** `store_orders.completed_at`(트리거가 첫 완료 때 채움 · 백필 = 완료 이벤트 시각, 없으면 updated_at). 매출 집계 `store_sales_period_summary`(일/월·PHT·누적 없음)·사장님 홈 스냅샷도 같은 열. 수수료 원장·`store_commission_breakdown` 은 부과 시각 그대로(완료 트리거와 같은 순간). |
| 일/월/매장 합계 | SQL `store_commission_breakdown` (day / month / store) — Admin(3종)·Owner(day/month, 자기 매장) 동일 함수·동일 컴포넌트 `CommissionBreakdownTable`. |
| 레거시 백필 | 취소·환불이 아닌 주문의 과거 자동 역분개를 `trigger_status = 'legacy_other'` 로 기록(이전: 누락). `legacy_other` 는 `legacy_auto` 결정에만 허용(CHECK). |
| 빌드 | `adjustments/route.ts` 중복 `ok` 제거(TS2783). i18n 카탈로그 타입이 TS 직렬화 한계(TS7056)에 걸려 있어 새 라벨을 원문 이하 길이로 유지. |
| 권한 | 신규 함수 2개 `service_role` 전용(anon/authenticated REVOKE). 오너 API는 `getStoreIfOwner` 후 `storeIds: [sid]` 고정 → 타 매장 조회 불가. |

### 0-3. 검증 증거

| 검증 | 결과 |
|---|---|
| `npm run ci` 1회차(UI 반영 전 스냅샷) | `typecheck:build`·`typecheck:test`·`lint`·verify 전 단계 PASS, vitest 13,311 PASS / 2 FAIL(기간 테스트 UTC→Manila 갱신 대상) → 테스트 갱신 |
| `npm run ci` 최종(상품권 레일 수정 반영 후) | **EXIT=0** — verify 전 단계·`typecheck:build`·`typecheck:test`·`lint` PASS, vitest 1,991 파일 / 13,322 PASS (실패 0, skip 1, todo 6) |
| 신규 함수 테스트 DB(`dibay-test`) 원문 실행, 트랜잭션 롤백 | PASS — 스키마·백필(legacy_other CHECK 포함)·`store_commission_breakdown`(day/month/store)·`store_platform_payable_page` 실행, 마닐라 버킷 `2026-10-15T16:30Z → 2026-10-16`. 테스트 DB에 주문 데이터 없음 → 수치 검증은 아래 운영 읽기 |
| 동일 SQL 본문 운영 **읽기 전용** 실행 (최종) | 완료 519 · 직접 수령 ₱3,238,434 · 플랫폼 보유 ₱21,040 = 상품권 레일 ₱21,000(23건, 매장 순액 ₱18,900) + 코인 지급 ₱0 + **지급 의무 ₱40 (1건)** (항등식 일치) · 레거시 미지급 스냅샷 501건 ₱3,119,420 · 레거시 수동 지급 2건 ₱1,954 · 분류 payable 1 / gift_rail 23 / direct_collected 493 / legacy_manual_paid 2 · 소수 금액 0건 |
| 이중 계산 점검 (최종) | 1차 분류(보유 − 코인)는 상품권 상환 ₱18,000(20건)을 지급 의무로 셌으나 해당 상환은 `gift_certificate_revenue_ledger` REVENUE_CREATE ₱16,200으로 이미 매장 몫 기록 → **이중 계산 FAIL 발견 → 수정 후 PASS**. 코인 초과는 6,050 → **9,050**으로 정정: 상품권 레일 수익과 판매 코인을 동시에 받은 주문 3건(코인 5,900) 존재 → 상품권 이중 지급 **의심(NOT_PROVEN, 정정 안 함)** |
| Manila 경계·합계 일치 (운영 읽기) | 마닐라 2026-09 = [08-31T16Z, 09-30T16Z): 주문별 상세 13건 72,200 = 일별 합 = 월별 합 = 매장별 합, 기간 밖 버킷 0. UTC 날짜 ≠ 마닐라 날짜인 의무 4건 존재(시간대 전환 필요성 확인) |
| 정적 계약 테스트 | 화면 5곳이 `settlement_status=scheduled` 를 지급 큐로 쓰지 않음, Admin·Owner가 같은 payable/breakdown 컴포넌트·함수 사용, 오너 경로 소유 검증, 신규 함수 권한 |
| 실제 동시 DB 세션(중복 부과·중복 환급·충전 경합) | **NOT_PROVEN** — 롤백 블록은 단일 세션. 실검증에는 테스트 DB에 마이그레이션을 **영구 적용**해야 함(불변 테스트 기록이 남음) → OWNER 승인 필요 |
| 관리자·오너 브라우저 금액 비교 | **NOT_PROVEN** — 컨테이너에 테스트 env(.env) 없음. 코드상 동일 SQL·동일 컴포넌트이므로 같은 주문·기간은 같은 숫자를 받는다(정적 증거), 런타임 증거는 없음 |
| `verify:three-currency-product` | FAIL — `AdminDeliveryAdCashChargeQueuePage.tsx`(본 변경 미수정 파일, base 브랜치에서도 동일 실패). 본 변경 컴포넌트는 스캔 통과 → **무관** |

### 0-4. 미해결 사항 (OWNER 결정 필요 — 실행하지 않음)

1. **B 정정 제안(문서 전용, 미실행):** 근거가 "QA 스크립트 직접 호출" 추정(NOT_PROVEN)이므로 임의 ±₱225 없이 **원장을 실제 잔액에 맞추는 기록 1행**만 제안한다. 돈은 움직이지 않는다(잔액 ₱0 유지).
   ```sql
   -- 승인 시에만 실행. 사전조건: 잔액 0, 원장합 22,500 재확인.
   INSERT INTO public.business_cash_ledger (store_id, entry_kind, direction, amount_minor, balance_after_minor,
     related_type, related_id, idempotency_key, actor_type, meta)
   VALUES ('19085860-…', 'SYSTEM', 'debit', 22500, 0, 'reconciliation', 'f10-2026-09-01',
     'reconcile:f10:19085860', 'system',
     jsonb_build_object('reason','off-ledger balance moves 2026-09-01 13:40:01–13:40:19Z (QA RPC suspected)',
       'breaks_minor', jsonb_build_array(-37000, 10000, -5500, 10000), 'approved_by', '<OWNER>'));
   ```
2. **C:** 소급 부과하지 않음(권고). 매장 합의 시에만 주문별 정정 거래(중복 불가: order_id UNIQUE).
3. **D:** 6,050(직접 결제분 과다)은 주문별 근거가 있어 정정 거래로 회수 가능, 5,820(삭제 주문)은 근거 없음 → 회수 금지, 기록만. QA 매장 1곳에 한정. 상품권 레일 수익과 판매 코인을 동시에 받은 주문 3건(코인 5,900, 코인 초과 9,050에 포함)은 상품권 이중 지급 의심 — **NOT_PROVEN, 정정하지 않음**.
4. **E:** 진행 중 19건 = 다음 전이 1회 부과(현행) 유지 여부.
5. **차단 정책:** ON 즉시 16/17 매장 차단(최근 30일 활동 매장 1곳·2건). 충전 안내 → 적용일 공지 → 관리자 화면에서 사유 입력·확인 후 ON 권장. OFF는 최종 정책이 아님.
6. 테스트 DB 영구 적용(동시성 실검증) · 브라우저 런타임 검증용 테스트 계정/env 제공.
7. 운영 마이그레이션 · 커밋/푸시 · 배포 — 전부 OWNER 승인 전 미실행.

### 0-5. 최종 판정

- 코드·SQL 설계: A(지급 의무 분류 — 상품권 레일 이중 계산 수정 포함)·기간(Asia/Manila)·Admin=Owner 동일 SQL **PASS(정적 + 운영 읽기 증거)**.
- B·C·D: 원인 추적 완료, 정정은 **미실행(승인 대기)** — B 원인은 NOT_PROVEN.
- 동시성 실검증·브라우저 런타임: **NOT_PROVEN**.
- 운영 DB 미적용·미배포.
- **금융 시스템 HARD LOCK: 미완료 (NOT PASS).** 코드 통과를 금융 완료로 보고하지 않는다.

---

## 1. 현재 운영 구조와 기존 수정 코드(1차 커밋)의 차이

| 항목 | 운영(현재) | 1차 커밋 | 최종(이번 보완) |
|---|---|---|---|
| 수수료 부과 시점 | `completed` + env 플래그 ON일 때만 (사실상 미징수) | `preparing` 전이 **후** TS에서 호출 | **주문 상태 UPDATE와 같은 DB 트랜잭션**(트리거) |
| 부과 실패 시 | 로그만 | 로그만 → 주문은 진행 (회피 가능) | **상태 변경 자체가 롤백** |
| 조리 단계 건너뛰기 | — | 미부과 가능 | 조리 이후 어떤 상태로 진입해도 1회 부과 |
| 취소·환불 후 수수료 | 환불 시 자동 전액 환급 | TS에서 검토 플래그(사후) | 트리거가 같은 트랜잭션에서 검토 대기로 전환, 자동 환급 함수 실행 권한 회수 |
| 관리자 결정 | 없음 | 전액 환급/유지, 결정 기록이 의무 행 컬럼(덮어쓰기) | **전액·부분 승인 / 반려**, 불변 결정 원장 1건, 멱등 키 |
| 주문 차단 | 없음 | INSERT 트리거 + 체크아웃 사전확인 | 동일(검증 보강), 정책 변경 사유·확인 필수 |
| Admin/Owner 숫자 | 서로 다른 계산식 | 같은 TS 로더(5,000건 스캔) | **같은 SQL 함수**(전체 합계·상태 SQL 계산, 페이지만 500행) |
| 원장 보호 | anon/authenticated에 INSERT/UPDATE/DELETE/TRUNCATE 권한 존재(RLS로 DML만 차단), 주문 삭제 시 수수료 의무 CASCADE 삭제 | 동일 | 쓰기 권한 회수, FK `ON DELETE RESTRICT` |
| Coin 적립 | 결제액 전액(직접결제분 포함) | 플랫폼 보유분만 | 동일(유지) |

---

## 2. 확인된 결함과 정확한 원인

| # | 결함 | 원인 | 판정 | 조치 |
|---|---|---|---|---|
| F1 | 주문별 수동 "정산(지급)" | 플랫폼 지급형(배민식 온라인결제) 모델로 설계. 실제는 100% 매장 직접 결제 | FAIL(운영) | 1차에서 지급 PATCH 410, CTA 제거 — 유지 |
| F2 | 수수료가 거의 징수되지 않음 | 부과가 `completed` + `DIBAY_CURRENCY_SALE_RECOGNITION_LIVE`에 묶임 | FAIL(운영) | 트리거로 부과(플래그 무관) |
| F3 | 1차 커밋: 부과 실패해도 주문 진행 | 상태 CAS 이후 별도 호출, 오류는 로그만 | FAIL(1차) | 트리거에서 RAISE → 상태 변경 롤백 |
| F4 | 1차 커밋: 조리 이후 상태로 직접 이동 시 회피 가능 | 부과 조건이 `nextStatus === "preparing"` 하나 | FAIL(1차) | 조리 이후 5개 상태 모두 부과 조건 |
| F5 | 취소·환불 시 자동 전액 환급 | `reverse_sale_fee_for_order` 자동 호출 | FAIL(운영) | 실행 권한 회수, 검토 대기만 |
| F6 | 1차 커밋: 결정 기록이 덮어쓰기, 결정 시점 차감/미납 미보존, 부분 승인 불가 | 의무 행 컬럼에 기록 | FAIL(1차) | `store_commission_adjustments` 불변 원장 |
| F7 | 클라이언트 롤에 원장 테이블 쓰기·TRUNCATE 권한 | Supabase 기본 GRANT, 마이그레이션이 `PUBLIC`만 회수 | FAIL(운영, PostgREST 경유 악용 경로는 RLS로 차단 — 실제 악용 증거 없음) | anon/authenticated/service_role 쓰기·TRUNCATE 회수 |
| F8 | 주문 삭제 시 수수료 의무 CASCADE 삭제 | FK `ON DELETE CASCADE` | FAIL(운영: Coin 원장에 주문이 사라진 SALE_EARN 6행 존재) | `ON DELETE RESTRICT` |
| F9 | 직접 결제액을 Coin으로 적립(이중 지급) | `confirmedSaleRevenue = payment + gift + platform` | FAIL(운영) | 1차에서 플랫폼 보유분만 적립 — 유지 |
| F10 | 매장 1곳 캐시 잔액 ≠ 원장 합계 (₱0 vs ₱225) | 2026-09-01 13:40 원장 밖 잔액 변경(잔액 ₱390 → ₱20, 원장 행 없음). QA 매장으로 보임 | FAIL(운영) | **정정 안 함**(증거 부족) — 화면 경고·무결성 검사로 노출, OWNER 결정 대기 |
| F11 | 같은 트랜잭션 원장 행의 `created_at` 동일 → "마지막 잔액" 판별 불가 | `created_at default now()` | FAIL(설계) | 기간 잔액을 순서 무관 합계식으로 계산 |
| F12 | 1차 커밋: 부분 환급 후 남은 미납이 '환급'으로 표시되어 가려짐 | 상태 우선순위 | FAIL(1차, 테스트 DB에서 발견) | 우선순위 검토 > 미납 > 환급 > 반려 > 차감완료 |
| F13 | 재무 컨트롤 플레인·매장 재무제표가 여전히 `store_settlements` scheduled를 지급 대기로 표시 | 지급형 모델 잔존 | **FAIL(미보완)** | 전환 설계 §9-B, OWNER 승인 필요 |
| F14 | 이전 보고 수치 정정 | "차감 12건"은 원장 행 수. 주문 기준 수수료 의무 13건(완료 10·환불 3). "과다 Coin 8,750"은 이미 회수된 2,700 포함 → 현재 잔존 과다 6,050 | 정정 | §9-C |

---

## 3. 기존 구현에서 유지하는 부분 (PASS)

- `business_cash_accounts.balance_minor >= 0` CHECK, 원장 `amount_minor > 0`, 원장 UPDATE/DELETE 금지 트리거.
- `store_sale_fee_obligations` (주문당 1행 UNIQUE, `paid + outstanding = due` CHECK).
- `settle_store_sale_fee_obligations` (충전·Coin 전환 시 오래된 미납부터 정산) — 테스트 DB에서 동작 확인.
- 수수료 정책 우선순위(매장 → 2차 카테고리 → 1차 카테고리 → 플랫폼 기본) — SQL로 동일 이식.
- 1차 커밋의 지급 PATCH 410, 운영 콘솔 지급 버튼 제거, 액션센터 "수수료 검토" 큐, Coin 플랫폼 보유분 한정.

## 4. 반드시 보완해야 할 부분 — 이번에 반영 / 남은 것

| 보완 | 상태 |
|---|---|
| 부과·검토 플래그를 상태 트랜잭션 안으로 (F3·F4) | 반영 |
| 부분 승인·불변 결정 원장·멱등 (F6) | 반영 |
| 권한·FK 보호 (F7·F8) | 반영 |
| SQL 단일 계산(합계·상태·기간 잔액), 500행 절단 제거 | 반영 |
| 관리자 탭(현황/원장/검토/조정 이력/캐시 거래), 기간·유형 필터, 확인 팝업, 중복 클릭 방지 | 반영 |
| 정책 누락 매장은 조리 시작 불가(오너에게 안내 문구) | 반영 |
| F10 잔액 불일치 정정 | **OWNER 결정** |
| F13 재무 화면의 지급 대기 표시 전환 | **OWNER 승인 후 별도 작업** |
| 과거 미징수 수수료(완료 주문) 소급 | **OWNER 결정** — 자동 소급하지 않음 |

---

## 5. 수수료 부과 · 차감 · 미납 · 차단 상태 전환표

| 주문 상태 전환 | 수수료 | 캐시 | 판정 근거 |
|---|---|---|---|
| (생성) → `pending` | 없음 | 없음 | DB 시나리오 S1a |
| `pending → accepted` | 없음 | 없음 | S1a (의무 0행) |
| `accepted → cancelled` (조리 전 취소) | **부과 안 됨** | 없음 | S3 |
| `→ preparing` (조리 시작) | **1회 부과** (정책 동결 스냅샷) | `min(잔액, 수수료)` 차감, 나머지 미납 | S1b(전액), S6(잔액 0 → 전액 미납), S7(부분) |
| `preparing → ready/delivering/arrived/completed` | 추가 부과 없음 | 없음 | S2 (의무 1행·원장 1행) |
| `pending/accepted → delivering` 등 조리 단계 우회 | 우회 시점에 1회 부과 | 위와 동일 | S4 (stage=delivering) |
| 정책 없음 매장의 조리 시작 | 부과 불가 → **상태 변경 거부** (주문은 이전 상태 유지) | 없음 | S8 |
| 완료 버튼 미클릭 | 이미 부과된 수수료 유지 | — | 트리거는 조리 시작 시점 부과 |
| 캐시 충전 승인 / Coin→캐시 | — | 오래된 미납부터 정산 | S16 |
| 충전 **요청 대기** | — | 잔액 불변(승인 시 반영) | 기존 RPC 구조 (PASS, 코드) |

**마이너스와 차단 시점**
- 순잔액 = 캐시 잔액 − 미납 합계. 잔액이 부족한 주문의 차액은 그 주문의 미납으로 남고 순잔액이 정확히 그만큼 마이너스가 된다(S6: −₱70).
- 차단 정책 ON일 때 **순잔액 ≤ 0인 매장의 신규 주문 INSERT가 거부**된다(S9: `store_cash_insufficient`). 체크아웃 API도 같은 규칙으로 사전 거부, 고객에게는 "준비 중" 문구만 표시.
- **이미 생성된 주문은 계속 처리된다**(S9c). 차단은 "주문 생성" 단계에만 적용(접수 거부까지 확장할지는 OWNER 결정 §12).
- 충전으로 미납이 정산되어 순잔액 > 0이 되는 즉시 자동 재개(별도 해제 작업 없음).
- 차단은 잔액 예약이 아니다: 순잔액이 양수인 순간 동시에 들어온 여러 주문은 모두 생성되고, 조리 시작 시 각자 부과·미납이 쌓인다. (정책 의도대로 "부족분은 마이너스")

## 6. 취소 · 환불 · 수수료 복구 상태 전환표

| 상황 | 자동 처리 | 관리자 결정 | 돈의 이동 |
|---|---|---|---|
| 조리 전 취소 | 없음(의무 없음) | 대상 아님 | 없음 |
| 조리 후 `cancelled` / `refunded` | 같은 트랜잭션에서 `review_required` | 필수 | 결정 전 없음 |
| 승인(전액) | — | 사유 필수 | 미납 전액 취소 + 실제 차감액 전액 캐시 환급 (S13: 미납 ₱40 취소 + 캐시 ₱30) |
| 승인(부분 X) | — | 사유 필수, 0 < X ≤ 남은 수수료 | **미납 먼저 취소**, 나머지만 실제 차감액 한도로 캐시 환급 (S12: X=₱30 → 미납 ₱30 취소, 캐시 0) |
| 반려 | — | 사유 필수 | 없음, 미납 계속 청구 (S14) |
| 같은 요청 재전송(더블클릭·재시도) | — | 같은 멱등 키 | 기록된 결정 반환, **재실행 없음** (S12 replay) |
| 승인 후 재요청 / 두 번째 결정 | — | 거부 `not_in_review` | 없음 (S12 second) |
| 동시 승인 두 건 | — | 의무 행 `FOR UPDATE` + 결정 UNIQUE(obligation) | 1건만 성공 (코드·제약 PASS, 실제 동시 세션 실행은 NOT_PROVEN) |
| 미검토 주문에 결정 | — | 거부 (S11) | 없음 |

결정 기록(`store_commission_adjustments`, 수정·삭제 불가): 주문 ID, 매장 ID, 원부과액, 결정 시점 실제 차감액, 결정 시점 미납액, 승인액(= 캐시 환급 + 미납 취소), 사유, 관리자 ID, 처리 시각, 캐시 원장 거래 ID, 멱등 키. DB CHECK가 "실제 차감되지 않은 금액의 캐시 환급"과 "남은 미납 초과 취소"를 금지한다.

**부분 주문 취소/부분 환불:** 주문 도메인 계약상 전액 환불만 존재(`partialRefundSupported: false`). 수수료의 부분 승인은 지원.

## 7. 관리자 · 오너 UI / UX / CTA SSOT

| 화면 | 구성 | 금융 CTA |
|---|---|---|
| 관리자 `/admin/store-settlements` (배달 → 정산) | 차단 정책 · 탭: 매장별 현황(잔액/미납/순잔액/접수 상태, 무결성 검사 PASS/FAIL) · 수수료 원장 · 취소·환불 검토 · 조정 이력 · 캐시 거래 · 기간(전체/오늘/이번 주/이번 달/지정, UTC) · 상태/거래유형/주문번호 필터 · 페이지네이션 | **수수료 결정**(검토 대기 행에만): 승인 전액/부분 · 반려 → 사유 → 확인 화면(미납 취소/캐시 환급 미리보기) → 확정. **차단 정책 변경**: 사유 → 확인(즉시 차단될 매장 수 표시) → 적용. 처리 중 버튼 잠금 + 서버 멱등 |
| 오너 `/stores/owner/settlements` | 캐시·수수료 현황(같은 카드) · 탭: 수수료 원장 · 검토 · 조정 이력 · 캐시 거래 · 같은 기간/필터 | 캐시 충전 · 주문 관리 (조회 전용, 자기 매장만 — 경로 store_id + 소유 검증) |
| 원장 직접 수정 | **없음** | 정정은 결정 기록/반대 거래로만 |

같은 SQL 함수(`store_commission_ledger_page`, `store_cash_ledger_page`)와 같은 컴포넌트를 쓰므로 같은 필터에서 Admin·Owner 숫자는 동일하다. 브라우저는 금액을 계산하지 않는다(확인 팝업의 승인 분할 미리보기만 DB와 동일 규칙의 표시용 계산).

## 8. 금융 원장 무결성 검증 결과

**불변식(재정의, 부호 포함)** — `store_commission_integrity_report()`

| 불변식 | 의미 | 테스트 DB | 운영(동일 쿼리, 읽기 전용) |
|---|---|---|---|
| I1 원부과액 = 잔여 부과 + 승인액 | 환급해도 원래 부과액 보존 | PASS | 신규 컬럼 — 적용 후 측정 |
| I2 납부액 = SALE_FEE + SALE_FEE_SETTLEMENT − SALE_FEE_REVERSAL (캐시 원장) | 의무와 캐시 원장 일치 | PASS | **PASS** (위반 0) |
| I3 상태 ↔ 금액 (open⇔미납>0, waived⇔due=0) | | PASS | **PASS** (0) |
| I4 조리 후 취소·환불 주문은 검토/결정됨 | 자동 환급 없이 누락 없음 | PASS | **PASS** (0) |
| I6 캐시 잔액 = 원장 합계(credit − debit) | | PASS | **FAIL 1곳** (F10) |
| 요약 대사: 부과 = 차감 + 미납 + 캐시환급 + 미납취소 | | PASS | 적용 후 측정 |

| 무결성 항목 | 판정 | 근거 |
|---|---|---|
| 원자적 트랜잭션 | PASS | 부과·플래그 = 상태 UPDATE 트리거, 결정 = 단일 함수 (S8 롤백 확인) |
| 멱등성 | PASS | 주문당 1의무(UNIQUE), 결정 멱등 키 UNIQUE + 재전송 반환 (S2, S12) |
| 동시성 제어 | PASS(코드) / NOT_PROVEN(실세션) | 상태 CAS 행잠금 → 캐시 계정 `FOR UPDATE` → 의무 행. 결정·정산·부과 모두 캐시 → 의무 순서로 잠금. 두 세션 동시 실행 테스트는 공유 테스트 DB에 마이그레이션을 영구 적용해야 해서 수행하지 않음 |
| DB 제약 | PASS | 결정 원장 CHECK 7종, 의무 원부과액 CHECK, FK RESTRICT (S15, S17) |
| 권한·RLS | PASS(코드) | 쓰기 권한 회수, 결정 함수는 service_role + 플랫폼 관리자 재확인, 오너 SELECT RLS |
| 감사 로그 | PASS | 결정·정책 변경 `audit_logs` + 결정 원장 자체 |
| 금액 정밀도 | PASS | 정수 centavo(bigint), SQL numeric 계산 → floor (S5: ₱999×7% = ₱69) |
| 과거 거래 보존 | PASS | 원장·결정 수정/삭제 불가, 주문 삭제 시 RESTRICT |
| 실패 시 전체 롤백 | PASS | S8 |
| 재시도 중복 방지 | PASS | S2, S12 |

## 9. 기존 운영 데이터 전환 및 복구 설계

### A. 결제 방식별 돈의 흐름 (완료 주문 519건)

| 결제 | 주문 | 고객→매장 직접 | 플랫폼 보유(상품권·플랫폼 쿠폰) | 정산표 '지급 예정' | 실제 플랫폼 지급 의무 |
|---|---|---|---|---|---|
| COD | 381 | ₱2,733,464 | ₱16,040 | 378건 ₱2,649,518 | 플랫폼 보유분만 |
| GCash(매장) | 90 | ₱353,355 | 0 | 89건 ₱339,376 | 없음 |
| 계좌이체(매장) | 23 | ₱84,705 | 0 | 23건 ₱82,168 | 없음 |
| 기타 | 3 | ₱23,634 | 0 | 3건 ₱22,925 | 없음 |
| 미기재 | 22 | ₱43,276 | ₱5,000 | 8건 ₱25,433 | 플랫폼 보유분만 |
| **합계** | 519 | ₱3,238,434 | ₱21,040 (전부 1개 매장) | **501건 ₱3,119,420** (재검증 일치) | ≈ 플랫폼 보유분 |

- `store_settlements` 스냅샷상 수수료 합계 ₱98,040 중 **실제 캐시로 징수된 수수료 ₱684**, 미납 ₱38 (의무 13건). 나머지는 부과된 적이 없다 → 소급 부과는 OWNER 결정.
- 상품권 매출의 매장 지급 경로(`gift_certificate_revenue_ledger`, 2개 매장 102행)와 Coin의 관계는 **NOT_PROVEN** — 플랫폼 보유분 ₱21,040이 이미 지급됐는지 상품권 도메인 확인 필요.

### B. `store_settlements` 501건 전환 설계 (승인 후 별도 마이그레이션, 원본 보존)

1. 원본 행은 수정·삭제하지 않는다.
2. 신규 분류 컬럼(예: `payout_basis` = `direct_collected` | `platform_held`)과 `payable_php`(= 상품권 + 플랫폼 쿠폰)를 **추가**하고 계산값으로 채운다.
3. 재무 컨트롤 플레인·매장 재무제표·도메인 대시보드는 `payable_php > 0`인 행만 지급 대상으로 표시(F13 해소).
4. 플랫폼 보유분 지급 경로를 하나로 확정: Coin(`DIBAY_CURRENCY_SALE_RECOGNITION_LIVE`) 또는 상품권 정산 — 둘 중 하나만.

### C. Coin 추적 (매장 `19085860…` "나의 오른손딸방" 단일 매장)

| 구분 | Coin |
|---|---|
| SALE_EARN 15행 | 17,570 |
| ├ 완료 주문 6건 | 9,050 = 고객 직접결제분 **6,050**(과다) + 상품권 3,000 |
| ├ 환불 주문 3건 | 2,700 → 전액 REVERSAL로 회수됨 |
| └ 주문 삭제됨 6행 | 5,820 — 원인 **NOT_PROVEN** (F8) |
| GIFT_REDEMPTION_EARN | 900 |
| REVERSAL 합계 | −7,320 |
| 캐시 전환 / 출금 신청 / 출금 완료 / 반려 반환 | −211 / −15 / 8 지급 / +7 |
| 현재 잔액 | **10,931** (원장 합계와 일치) |

Coin은 대체 가능 풀이라 출금·전환된 Coin이 어느 적립에서 왔는지는 귀속 불가(설계상). 현재 잔액(10,931)이 과다분(6,050)보다 크다. **회수는 하지 않았다.** 회수 시 방식: 주문별 Coin 정정 거래(부분 REVERSAL) — 신규 RPC 필요, OWNER 승인 후.

### D. 마이그레이션이 하는 데이터 변경 (돈 이동 없음)

- `original_fee_due_minor` 채움: 일반 행 = 현재 부과액, 레거시 자동환급 5행 = 환급 원장 meta(차감 환급 + 미납 취소)로 복원.
- 레거시 자동환급 5건 → `legacy_auto` 결정 기록(관리자 없음, 사유 고정, 원장 ID 연결).
- 이미 종료됐는데 수수료가 살아 있는 의무 → 검토 대기(운영 현재 0건).
- 롤백: 신규 테이블·함수·트리거 DROP, 컬럼 DROP, 권한·FK 원복 — 금액 컬럼(`fee_due/paid/outstanding`)과 원장은 마이그레이션이 바꾸지 않으므로 금전 롤백 불필요.

## 10. 자동화 · DB · 런타임 검증 결과

| 검증 | 결과 |
|---|---|
| `tsc --noEmit` | **무효** — 루트 tsconfig(`files: []`)로 실행되어 아무것도 검사하지 않음. 올바른 검사는 `npm run typecheck:build` / `typecheck:test` (§0-3) |
| vitest 전체 | PASS — 1,991 파일 / 13,313 테스트 (skip 1, todo 6) |
| 신규 계약 테스트 `store-commission-ssot.test.ts` | PASS |
| DB 시나리오 S1–S18 (테스트 DB, 마이그레이션 함수 원문, 트랜잭션 롤백) | PASS — 조리 전 무부과, 조리 시 1회 부과, 단계 우회 부과, floor 정밀도, 잔액 0/부족 분리, 정책 없음 거부·롤백, 차단 ON 시 순잔액 ≤0 매장 신규 주문 거부, 기존 주문 계속, 취소 검토, 사유/금액/권한/미종료 거부, 부분·전액 승인, 멱등 재전송, 재결정 거부, 반려, 결정 불변, 충전 정산, 주문 삭제 RESTRICT, 무결성 0 |
| 레거시 백필 시뮬레이션 | PASS — 원부과액 복원 4,500, legacy_auto 1건, 검토 대기 전환, 요약 대사 일치, I1·I2 0 |
| 조회 함수 원문 실행 | PASS — 페이지(1행) ≠ 합계(전체), decided/주문번호 필터, 기간 시작·종료 잔액, 유형 필터. (F12 발견 → 수정) |
| 운영 원장 불변식(읽기 전용) | I2·I3·I4 PASS, I6 FAIL 1곳 (F10) |
| 실제 동시 세션 테스트 | NOT_PROVEN |
| 브라우저 E2E (화면 렌더·클릭) | NOT_PROVEN (미실행) |
| `verify:three-currency-product` | FAIL — 기존 파일 `AdminDeliveryAdCashChargeQueuePage.tsx`(본 변경 무관, main에서도 동일 실패) |

테스트 DB 메모: MCP 실행 환경에서 특정 `DROP TRIGGER IF EXISTS … ON store_orders` 문만 응답 없이 시간초과(DB 잠금·대기 없음 확인). 검증 시 테스트 DB에 없는 객체의 DROP IF EXISTS만 생략하고 나머지를 원문 실행했다. 운영 적용은 Supabase CLI/대시보드로 수행해야 한다.

## 11. 운영 적용 전 차단 사항

1. **F10** 매장 잔액 ≠ 원장(₱225 차이) — 정정 방식 결정 전에는 해당 매장 기간 잔액이 원장 기준으로만 표시됨.
2. **차단 정책 기본 OFF와 OWNER 목표의 충돌**: 목표는 "마이너스 이후 주문 비활성화". ON으로 배포하면 **승인 매장 17곳 중 16곳이 즉시 신규 주문 차단**(순잔액 > 0은 1곳). 기본 OFF로 두고, 충전 안내 후 관리자 화면에서 사유 입력 → 확인으로 켜는 순서를 권장.
3. **진행 중 주문 19건**(조리중 2·픽업준비 7·배달중 10)은 수수료 의무가 없다 → 적용 후 다음 상태 변경 시 그 시점 정책으로 1회 부과된다(취소 요청 53건도 조리 이후 상태로 복원되면 부과). 이 정책을 그대로 둘지 OWNER 확인.
4. 수수료 정책: 플랫폼 기본 0%, 카테고리 7개 7%. 카테고리 없는 매장은 0% → 의무 행 미생성(정상). 정책이 전혀 없는 매장은 조리 시작이 거부됨.
5. **F13** 재무 컨트롤 플레인·재무제표의 '지급 대기' 표시 — **3차에서 수정**(§0-2 A): 모든 화면이 `store_platform_payable_page` 분류 사용.
6. Coin 적립 플래그는 여전히 OFF가 기본 — 플랫폼 보유분 지급 경로(§9-B4) 확정 전 ON 금지.

## 12. OWNER 승인이 필요한 사항

| # | 결정 | 선택지 |
|---|---|---|
| 1 | 운영 DB 마이그레이션 적용 시점 | 백업 후 적용 / 보류 |
| 2 | 차단 정책 ON 시점 | 충전 안내 후 / 즉시(16곳 차단) |
| 3 | 차단 범위 | 신규 생성만(현재) / 대기 중(pending) 주문 접수까지 차단 |
| 4 | 진행 중 19건 부과 | 다음 전이 시 부과(현재) / 적용 시점 이전 주문 제외(추가 개발) |
| 5 | 과거 미징수 수수료(완료 주문, 스냅샷 기준 ≈ ₱97,356) | 소급 부과 안 함 / 매장 합의 후 정정 거래로 부과 |
| 6 | F10 잔액 불일치(₱225) | 원장 기준으로 조정 거래(ADMIN_ADJUST) / 현 잔액 유지 + 원장 보정 / 조사 |
| 7 | 과다 Coin 6,050 (+ 출처 불명 5,820) | 회수 안 함 / 주문별 정정 거래로 회수(신규 RPC) |
| 8 | `store_settlements` 전환(§9-B)과 플랫폼 보유분 지급 경로 | Coin / 상품권 정산 |
| 9 | 기간 기준 시간대 | **결정됨: Asia/Manila (저장 UTC)** — 3차 반영 |

---

## 부록 A. 배민 · 요기요 · 쿠팡이츠 비교 (공개 자료 기준)

공식 사장님 사이트(ceo.baemin.com 등)는 이 환경에서 접속이 차단되어 기사·공개 자료로 확인했다. 확인 못 한 항목은 NOT_PROVEN.

| 항목 | 배민 | 쿠팡이츠 | 요기요 | DIBAY |
|---|---|---|---|---|
| 주문금액과 수수료 | 중개이용료 정률(배민배달 2.0–7.8% 차등, 가게배달 6.8%) + 결제수수료 3%, VAT 별도 [기사·계산기] | 2.0–7.8% 차등 + 결제수수료 + 배달비 + VAT [블로그·계산기] | 과거 12.5% 보도(2020), 현재 NOT_PROVEN | 정책(매장/카테고리/기본) × (결제+상품권+플랫폼쿠폰), 현재 카테고리 7% |
| 수수료 확정 시점 | NOT_PROVEN | NOT_PROVEN | NOT_PROVEN | **조리 시작** |
| 정산 주기 | 일 단위 집계, 영업일 D+3 [부산일보 2022, 배민스토어 안내] | 매출일 +4영업일 [가이드 사이트] | NOT_PROVEN | 정산금 없음(직접결제) — 수수료는 즉시 캐시 차감 |
| 직접(현장) 결제 | 만나서결제 존재, 수수료 회수 방식 NOT_PROVEN | NOT_PROVEN | NOT_PROVEN | 100% 직접결제 → 선불 캐시 |
| 취소·환불 정산 | NOT_PROVEN | 플랫폼 장애 취소 100% 보상(2026-10) [헤럴드경제·뉴스핌], 일반 귀책 기준 NOT_PROVEN | NOT_PROVEN | 조리 전 무부과, 조리 후 관리자 결정 |
| 미수금·상계 | NOT_PROVEN | 상위 요율 선공제 후 차액 환급 설명 [계산기 사이트, 비공식] | NOT_PROVEN | 미납 의무 → 충전 시 자동 상계, 순잔액 마이너스 |
| 정산 명세서 | 정산내역 조회 메뉴 존재 | 사장님 포털 정산 관리 | 사장님 사이트 정산내역·부가세 자료 | 수수료 원장·조정 이력·캐시 거래(기간 잔액) |
| 분쟁·정정 이력 | NOT_PROVEN | NOT_PROVEN | NOT_PROVEN | 불변 결정 원장 + 감사 로그 |

차이의 핵심: 세 서비스는 **플랫폼이 고객 결제를 받아 공제 후 지급**하는 구조가 기본이다. DIBAY는 플랫폼이 고객 돈을 받지 않으므로 지급 단계가 없고, 수수료는 선불 캐시에서만 회수할 수 있다. 따라서 "정산 버튼"이 아니라 "부과 원장 + 캐시 원장 + 예외 결정 원장"이 SSOT다.

출처: 부산일보(배민 정산주기 3일), 디지털데일리(배민·쿠팡이츠 상생안), 헤럴드경제·뉴스핌(쿠팡이츠 장애 취소 보상), 뉴시스(요기요 수수료 2020), glasswallet·marketpilot(비공식 계산기·가이드).

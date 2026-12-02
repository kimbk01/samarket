# 금액 정수 PHP(센타보 없음) 설계 — 2026-12-02

## 0. 지시·근거

- Owner 2026-12-02: 「금액적인 부분은 센타보는 없는 부분」 → 「소수점 없이 표시」 → 「너의 권장안을 따르겠다」 → 「설계부터 시작」.
- 권장안(같은 날 보고): **DB 칸은 센타보 단위 그대로 두고, 들어가는 금액은 정수 PHP 만 허용, 화면도 정수로만.**
  칸 단위 자체를 바꾸면 Cash·수수료·광고 금액 표와 함수 전부를 옮겨야 해서 위험이 크다.
- 범위: Cash(사장님 잔액·충전·조정), 판매 수수료·감면·환급, 배달 광고 요금(Cash 차감). Point·Coin 은 이미 정수.

### 기존 설계와 충돌 (Owner 확인 필요 — 이 설계는 12-02 지시를 따른다)

| 기존 | 내용 | 12-02 지시와 다른 점 |
|---|---|---|
| `docs/dibay-currency-ssot-hard-lock.md` §3 표 | CASH 표기 `₱8,400.00` (회원·사장님 카드) | 소수점 표기 |
| 2026-11-03 실기 FAIL (`lib/currency/currency-display-contract.ts:61` 주석) | 「₱0 처럼 소수점 없이 보였음」을 결함으로 판정 → 2자리 고정 | 그때는 소수점 없음이 FAIL |
| `lib/admin/__tests__/admin-finance-cash-two-decimals-ratchet.test.ts` (R7, 11-03) | 관리자 재무 Cash 는 소수 2자리 고정 강제 | 시험이 정수 표시를 막는다 |

정산 화면(`/admin/finance`)은 PR #780 에서 이미 정수로 바꾸고 문서 §154 를 고쳤다. 아래 1단계는 나머지 화면 전부다.

## 1. 현재 상태 (코드·운영 DB 확인)

### 1-1. 이미 정수 PHP 인 것 — 바꿀 것 없음
| 항목 | 근거 |
|---|---|
| 판매 수수료 | `floor(base × fee_percent / 100)` PHP → ×100 (`store_commission_*`, `lib/stores/commission/store-commission-contract.ts:165`) |
| 수수료 감면 | `floor(v_base * v_pct / 100)` (`20271130120000_store_fee_reliefs.sql:423,426,443`) |
| 쿠폰 할인 | `Math.floor` (`lib/stores/store-coupon-funding-math.ts:10-51`) |
| 상품 가격·주문 금액 | 정수 칸 (운영 `information_schema` — 소수 칸은 쿠폰 부담액 `numeric(12,2)` 뿐이고 값은 floor 정수) |
| 운영 데이터 | 12-02 운영 조회: Cash·수수료·광고·주문 표 모두 0건 → **옮길 기존 데이터 없음** |

### 1-2. 센타보가 생길 수 있는 곳 — 이번 작업 대상
| # | 곳 | 지금 | 운영 현재 정의 |
|---|---|---|---|
| A1 | 사장님 Cash 충전 신청 `owner_create_business_cash_charge_request(p_amount_minor)` | `> 0` 만 검사 | 확인함 |
| A2 | 관리자 Cash 잔액 조정 `admin_adjust_business_cash(p_amount_minor)` | `> 0` 만 | 확인함 |
| A3 | 관리자 수수료 환급 결정 `admin_decide_store_commission_adjustment(p_approved_minor)` | 검사 없음 | 확인함 |
| A4 | 관리자 광고 Cash 지급 `admin_delivery_ad_business_cash_credit(p_amount_minor)` | `> 0` 만 | 확인함 |
| A5 | 광고 연장 `admin_delivery_ad_extend(p_amount_minor, p_unit_price_minor)` | `> 0` 만 | 확인함 |
| A6 | 팝업 광고 상품 가격 `admin_update_platform_popup_ad_package(p_price_minor)` | `1 ~ 100,000,000` | 확인함 |
| A7 | 파트너 멤버십 월 요금 (설정 `monthly_fee_minor`, `owner_apply_partner_membership` 이 그대로 차감) | `> 0` 만 | 확인함 |
| B1 | 파트너 광고 할인 `delivery-ad-commercial-contract.ts:236` | `floor(base_minor × pct / 100)` → **센타보 단위 내림** (예: 333 × 15% → 283.05) | 코드 |
| B2 | 주문 비율 광고 요금 `delivery-ad-billing-contract.ts:104` | `floor(order_minor × bp / 10000)` → 센타보 단위 | 코드 |
| C1 | 관리자 입력칸: Cash 조정·환급 승인액·광고 가격·추가일 가격·파트너 월 요금 | 소수 2자리 입력·표시 (`toFixed(2)`) | 코드 |
| D1 | 화면 표시 원천 `formatCashPhp2` · `formatCurrencyAmount({currency:"cash"})` · `formatFinanceAmount({wallet:"CASH"})` | 소수 2자리 고정 | 31개 파일이 이 셋을 씀 |

12-01 이전 시험 데이터(보관 기록)에는 Cash 원장 3줄·Cash 충전 신청 1건이 센타보 금액이었다 — A1·A2 입구가 열려 있다는 증거.

## 2. 설계 — 3단계 (한 PR, 단계마다 화면이 깨지지 않게)

### 1단계 — 표시 (웹)
| 바꾸는 것 | 내용 |
|---|---|
| `lib/currency/currency-display-contract.ts` `formatCashPhp2` | 정수 PHP (`₱8,400`), 0.5 는 0 에서 먼 쪽 반올림. 이름은 그대로(31개 호출처 유지) |
| 같은 파일 `formatCurrencyAmount` cash | 위 함수 사용 → 자동 |
| `lib/finance/presentation.ts` `formatFinanceAmount` CASH | 위 함수 사용 → 자동 |
| 직접 `toFixed(2)` 쓰는 광고 화면 | `AdminDeliveryAdCommercialSettingsView.tsx`(7곳)·`AdminDeliveryAdPartnerConfigForm.tsx`(2)·`AdminDeliveryAdDetailWorkspace.tsx`(2)·`OwnerDeliveryAdDetailView.tsx`·`DeliveryAdPerformancePanel.tsx` → 같은 정수 함수 |
| 시험 | R7 ratchet(2자리 강제) → 「정수 고정」으로 뒤집기. `commission-cash-format-o2`·`finance-p0-currency-fixes` 기대값 갱신 |
| 문서 | `docs/dibay-currency-ssot-hard-lock.md` §3 표 `₱8,400.00` → `₱8,400`, 11-03 결정 대체 기록 |

영향 화면: 사장님 재무·Cash 내역·Coin 전환, 관리자 재무(매장별·주문별·미납·전환·광고)·Cash 정합성·Coin 출금·잔액 보정·상품권 패널·포인트 조정·주문 운영·광고 Cash 충전 대기·광고 설정. 모두 표시만 바뀐다(값·계산 불변).
깨질 수 있는 것: 합계 줄과 줄 합이 반올림으로 1~2 PHP 차이 → 저장값이 이미 정수(1-1)라 실제 차이 없음. 2·3단계 뒤에는 원천적으로 없음.

### 2단계 — 계산 (웹, 광고 금액)
| 곳 | 바꾸는 규칙 |
|---|---|
| B1 파트너 할인 | 할인액 = `floor(base_PHP × pct / 100)` **PHP** → ×100. 결제액 = base − 할인 (정수 PHP). 고객에게 불리하지 않은 쪽(할인 내림 = 결제 올림)은 Owner 결정 필요 → **권장: 할인 내림**(수수료·감면·쿠폰과 같은 방향) |
| B2 주문 비율 요금 | 요금 = `floor(order_PHP × bp / 10000)` PHP → ×100 (판매 수수료와 같은 방향) |
| `assertDeliveryAdMoneyMinor` | `% 100 = 0` 검사 추가 → 광고 금액 쓰는 모든 경로가 한 번에 막힘 |

영향: 광고 신청·연장 견적(사장님·관리자 화면), 광고 Cash 차감(`business_cash_delivery_ad_spend` 는 견적값과 같아야 통과 — TS·DB 가 같은 값을 쓰므로 함께 바뀜), 광고 결제 기록. 진행 중 캠페인 0건(운영) → 옛 견적과 충돌 없음.

### 3단계 — 입구 (DB · 운영 적용 승인 필요)
| 곳 | 바꾸는 것 |
|---|---|
| A1~A6 DB 함수 | `p_*_minor % 100 <> 0` 이면 `amount_not_whole_php` 로 거절 (기존 검사 바로 뒤 한 줄). 나머지 본문은 운영 현재 정의 그대로 복사 |
| A7 파트너 월 요금 설정 | 설정 저장 경로(관리자 writer)에서 `% 100` 검사 + `owner_apply_partner_membership` 에 같은 검사 |
| C1 입력칸 | 정수만(`inputMode="numeric"`, 소수점 입력 거절), 기존 값 표시도 정수 |
| 오류 문구 | `amount_not_whole_php` → ko「금액은 1페소 단위로 입력해 주세요」 / en「Enter whole pesos only」 (i18n 키) |

영향: 사장님 Cash 충전(웹·Apple 인앱) · 관리자 Cash 조정 · 환급 결정 · 광고 Cash 지급·연장 · 팝업 상품 가격 · 파트너 설정.
**Apple 인앱 충전**: 운영 `apple_iap_products` 12-02 조회 = 포인트 상품 3개뿐, Cash 상품 0개 → 3단계와 충돌 없음. 나중에 Cash 상품을 만들면 `cash_amount_minor` 도 정수 PHP 여야 한다(같은 검사를 상품 표 CHECK 에 추가).
**설치된 구 바이너리**: 금액 입력·표시는 모두 웹(서버 화면)이라 앱 재설치 없이 바뀐다. `android/`·`ios/` 에 A1~A7 함수 이름 없음(12-02 `grep` 확인) — 웹 API 경유만.

## 3. 롤백
- 웹: PR 되돌리기(Instant Rollback 가능, 재빌드 없음).
- DB: 3단계 함수는 운영 현재 정의를 그대로 복사해 한 줄만 더하므로, 이전 정의(운영에서 `pg_get_functiondef` 로 받아 설계 부록에 보관)로 되돌린다. 데이터 변경 없음.

## 4. 검증 (완료 판정 = 코드 + 운영 + 화면)
| 단계 | 확인 |
|---|---|
| 1 | 단위 시험(반올림 `10.5→11`, `−0.4→0`) · 31개 호출처 정적 검사 · 사장님 재무·관리자 재무·광고 설정 화면 PC·휴대폰 폭 캡처 |
| 2 | 견적 시험(333 × 15% → 할인 49 · 결제 284) · 광고 Cash 차감 견적=DB 값 일치 시험 |
| 3 | 운영 DB 되돌리는 시험 실행: 12.50 PHP(1250) 거절 · 12 PHP(1200) 통과 — 7개 함수 모두 · 적용 뒤 같은 조회 · 화면에서 소수 입력 시 안내 문구 |
| 공통 | typecheck·eslint·i18n·관련 vitest · 독립 재감사 통과 뒤 자동 병합 |

## 5. Owner 결정 필요
1. 위 「기존 설계와 충돌」 3건을 12-02 지시로 대체한다 (권장: 대체).
2. 광고 파트너 할인 반올림 방향 (권장: 할인 내림 = 판매 수수료·감면·쿠폰과 같은 방향).
3. 3단계 DB 함수 7개 운영 적용 (구현·되돌리는 시험 실행 뒤 별도 승인).

# 설치 출처 「첫 실행 때 저장」 설계 (A안) — 2026-12-02 · 광고 담당

Owner 지시: 「A안 설계」 (근거 `docs/audit/install-source-google-gap-2026-12-02.md` §3).
목적: 채널(Google·Meta·TikTok·자연)별로 **설치(첫 실행) → 로그인 → 약관 동의 → 가입 완료** 단계 이탈을 숫자로 본다. Google 「첫 실행 전환」과 같은 단계에서 비교한다.
**코드·DB 변경 없음 — 설계 승인 뒤 구현, DB 적용은 별도 승인.** 기준 코드 origin/main `3d71b5f`.

## 1. 지금 구조 (확인)
| 항목 | 지금 | 근거 |
|---|---|---|
| 출처 읽기 | 앱 부품 `DibayAdEvents.installReferrer()` (Android 1.2.9(95)+, iOS 1.3.0(75)+ — iOS 는 리퍼러 없음 → `ios_unknown`) | `android/.../DibayAdEventsPlugin.java`, 운영 기록 |
| 출처 분류 | `lib/ads-measurement/install-source.ts` (gclid → google_ads, apps.facebook.com → meta …) — 서버에서만 | 12-02 google_ads 1건 정상 분류 |
| 저장 시점 | **가입 완료 뒤**(`sendAdSignupEventIfDue` 안) → `POST /api/me/install-source` → `user_install_sources` | `lib/ads-measurement/signup-ad-event.client.ts` |
| 결과 | 가입 전에 떠난 사람(첫 실행만·약관 멈춤·전화 전)은 출처 기록 0 | 11-30 20:48 이후 새 계정 26 중 11 기록 없음 |

## 2. 바꿀 것

### 2-1. 새 표 `public.install_referrals` (DB 적용 승인 필요)
| 열 | 뜻 |
|---|---|
| `install_key text primary key` | 앱 설치마다 앱이 만든 무작위 키(`ik_` + 32자). 앱 지우면 사라짐. 사람·기기 고유번호 아님 |
| `platform text` | android·ios |
| `source text` | 기존 분류 그대로 (google_ads·meta·tiktok·organic·other·ios_unknown·unavailable) |
| `utm_source·utm_medium·utm_campaign·utm_content text` | 각 120자 (지금 `user_install_sources` 와 같음) |
| `has_gclid boolean` | 클릭 ID 는 「있음/없음」만 — 값 저장 안 함 |
| `referrer_click_at·install_begin_at timestamptz` | Play 가 준 광고 클릭·설치 시각 (배포 전 설치자도 실제 설치 시각을 앎) |
| `app_version text` · `first_open_at timestamptz default now()` | 처음 보낸 앱 판·시각 |
| `user_id uuid null` (auth.users, 지우면 null) · `linked_at timestamptz` | 로그인하면 연결 |
- 처음 값 유지(`on conflict do nothing`), 연결은 비어 있을 때만 1회.
- RLS 켬, 회원·비회원 정책 없음(서버 서비스 키만 읽고 씀).
- 보관: 연결 안 된 행 90일 뒤 삭제 — **Owner 결정 필요**(기간). 삭제를 맡을 정리 작업(cron)은 구현 때 기존 작업 중에서 정해 PR 에 적는다(새 cron 추가 안 함 목표).

### 2-2. 서버 경로 2개
| 경로 | 인증 | 하는 일 |
|---|---|---|
| `POST /api/telemetry/install-referral` | 없음 (로그인 전) | 키·플랫폼·리퍼러 받아 기존 `parseInstallReferrer`·`classifyInstallSource` 로 분류 후 1행 저장. 항상 204. 같은 키 두 번째부터 무시. IP 기준 메모리 남용 제한(기존 `auth-failure-store` 방식), IP·User-Agent 저장 안 함 |
| `POST /api/telemetry/install-referral/link` | 로그인 세션(쿠키) | `{install_key}` → 그 행이 비어 있으면 `user_id`·`linked_at` 채움. 항상 204 |
- `/api/telemetry/` 는 이미 회원 쓰기 관문 제외 경로(`isNonMemberMutationPath`) — 관문 표 수정 없음. 단 **약관 동의 전 사용자의 연결을 허용하는 것**이라 Owner 결정 필요(§5).

### 2-3. 앱(웹 코드) — 앱 다시 낼 필요 없음
| 파일 | 바꿀 것 |
|---|---|
| 새 `lib/ads-measurement/install-referral.client.ts` | ① 네이티브 앱이면 첫 화면이 그려진 뒤 한가할 때(idle, 최대 10초 지연) 1회: 키 만들기(기기 저장소 `dibay_install_key`) → `installReferrer()` → 보냄 → 성공하면 `dibay_install_referral_sent=1`. 일시 실패는 다음 실행 때 다시(기존 `shouldReportInstallReferrer` 기준). ② 로그인 사용자가 생기면 사용자당 기기 1회 `link` 보냄(`dibay_install_referral_linked:<userId>`) |
| `components/app/AppBootProvider.tsx` | 기존 `installAdSignupEvent()` 옆에 `installInstallReferral()` 1줄 |
| `lib/perf/request-budget.ts` · `docs/request-budget-ssot.md` | 두 경로 예산 추가 |
| `lib/ads-measurement/signup-ad-event.client.ts` | **안 바꿈** — 기존 `user_install_sources`(아침 분석이 씀)는 그대로 둔다 |

## 3. 보는 법 (아침 분석에 추가할 조회)
채널별: 첫 실행 수(`install_referrals`) → 로그인 연결 수(`user_id` 있음) → 약관 동의(`profiles.onboarding_status`) → 가입 완료(전화 인증). 날짜는 `install_begin_at`(없으면 `first_open_at`) PHT.

## 4. 영향·깨질 수 있는 것
| 영향 | 판단 |
|---|---|
| 앱 시작 속도 | 첫 화면 뒤 한가할 때 1회만, 결과를 기다리지 않음. 시작 경로(`DibayApplication`·`MainActivity`)·통화·푸시 코드 안 건드림 |
| 운영 Supabase 요청 | 설치 1회당 쓰기 1 + 로그인 1회당 쓰기 1. 하루 새 설치 수십 건 수준 → 무시할 크기 |
| 기존 출처 기록·아침 분석 | 그대로 |
| 배포 전 설치자 | 앱을 열면 한 번 보냄 → `install_begin_at` 으로 실제 설치 날짜 구분(Play 리퍼러는 설치 후 90일까지 읽힘) |
| 앱 지우고 다시 설치 | 새 키 = 새 설치로 셈 (Google 도 재설치를 따로 셈) |
| iOS | 리퍼러 없음 → `ios_unknown` 으로 설치 수만 셈 |
| 웹(브라우저) | 보내지 않음 |

## 5. Owner 결정 필요
1. **로그인 직후(약관 동의 전) 연결 허용** — 허용해야 「약관에서 멈춘 사람이 어느 광고에서 왔는지」를 앎. 저장 값은 광고 캠페인 이름·클릭 ID 유무뿐(개인 식별 정보 아님). 권장: 허용.
2. **개인정보 처리방침·Play 데이터 보안** — 「광고 효과 측정을 위해 설치 경로(광고 캠페인 이름)를 앱 첫 실행 때 저장」 한 줄 추가(지난 설계 11-30 §82 에서 남긴 항목과 합침). 문안 Owner 확인.
3. 연결 안 된 행 보관 기간 — 권장 90일.

## 6. 검증 계획
- 시험: 분류·저장(처음 값 유지)·연결(빈 행만)·남용 제한·클라이언트 1회 전송/일시 실패 재시도/로그인 연결 1회 — 실패 재현 포함.
- typecheck·eslint·관련 vitest·`verify:routes`·요청 예산 검사.
- DB: 승인 뒤 적용 → 표·RLS·정책 없음 확인(읽기 전용 조회).
- 실기: Android 1대(Xiaomi)에서 앱 데이터 지우지 않고 앱 열기 1회 → 표에 행 1개(키·source) 생김 확인 → 로그인 상태라 연결 확인. 실행 횟수 상한 안(1~2회).
- 운영: 배포 3일 뒤 채널별 단계표를 아침 분석에 처음 올림.

## 7. 순서
① 이 설계 승인 → ② 구현·PR(자동 병합 안 함) + DB 마이그레이션 파일 → ③ DB 적용 승인·적용 → ④ 「병합」 → ⑤ 운영 확인·실기.

# 「가입 완료」 신호를 광고 3사(Meta·TikTok·Google)로 보내기 — 설계 (2026-11-29 11:0x PHT)

상태: **설계만. 구현·빌드·출시 안 함. Owner 승인 전.**
지시: Owner 2026-11-29 「설계 시작」 (효율 계획 `docs/marketing/ads-efficiency-plan-2026-11-29.md` §2-3).
배포 구분: **네이티브 + 웹** — 새 Android·iOS 빌드와 스토어 출시가 필요함. 웹만으로는 안 됨(아래 §1-4).

## 1. 왜·근거 (직접 확인)
| # | 사실 | 근거 |
|---|---|---|
| 1 | 광고 3사 부품은 **설치·실행만 자동 기록**. 가입 같은 앱 안 이벤트는 넣지 않았다 | `docs/audit/meta-android-sdk-design-2026-11-27.md` §2 「가입 같은 앱 안 이벤트는 이번에 넣지 않는다」 · `docs/audit/ads-sdk-google-tiktok-design-2026-11-27.md` §4 「웹 코드 변경 없음」 |
| 2 | 설치 ≠ 가입: 11-29 10:3x Meta 설치 2 · 운영 DB 새 가입 0. 11-27 6명·11-28 5명 | Meta API · 운영 DB 읽기 전용 조회 |
| 3 | 저장소에 가입 광고 이벤트 코드 없음 | `CompleteRegistration`·`sign_up` 검색 결과 관리자 화면 문구뿐 |
| 4 | 웹은 광고 부품을 직접 부를 수 없다. 앱 안 웹 → 네이티브는 Capacitor 플러그인으로만 (예: `DibayAppLanguagePlugin` · `MainActivity.registerPlugin` · iOS `DibayRootBridgeViewController` 등록) | 코드 |
| 5 | 가입 완료 = 약관 동의 + 전화 인증 + 대표 주소. 클라이언트는 `registration-pending-state` 가 서버 판정(`/api/me/signup-status` 의 `registration`)을 들고 있고, 「완료」로 바뀌면 구독자에게 알린다 | `lib/auth/dibay-registration-steps.ts` · `lib/auth/registration-pending-state.client.ts` · 같은 방식의 루트 설치 `registration-complete-token-refresh.client.ts` |

목표: 광고가 「깔기만 하는 사람」이 아니라 **「가입까지 하는 사람」**을 찾도록 한다. 신호가 쌓이면 3사 모두 광고 목표를 「가입」으로 바꿀 수 있다.

## 2. 결정 (담당자)
| 항목 | 결정 | 이유 |
|---|---|---|
| 보내는 곳 | **앱 안 부품(SDK)에서** 보낸다. 서버→광고사 API(Meta 전환 API 등)는 쓰지 않는다 | SDK 는 그 기기·설치와 바로 묶여 광고 성과로 잡힌다. 서버 API 는 기기 광고 ID 를 따로 모아야 해서 개인정보·구현 범위가 커진다 |
| 언제 | 서버 판정이 「**완료**」로 알려진 첫 순간 1회 (가입 판정 값이 바뀔 때마다 확인) | 가입 정의 하나(`nextRegistrationStep`)만 쓴다. 「직전 단계 기억」에 기대면 동의만 남았던 회원·앱 재시작 때 놓친다(토큰 갱신 재감사3 #2 와 같은 이유) → 대신 7일·기기 기록으로 1회를 지킨다 |
| 누구를 | 계정 생성 후 **7일 안**에 완료한 회원만 (`session.user.created_at`, 추가 조회 없음) | 11-24 가입 관문 변경으로 예전 회원 66명이 단계를 채우는 중 → 이들을 「광고로 온 새 가입」으로 세면 광고 학습이 틀어진다 |
| 중복 막기 | 기기 저장소에 `ad_signup_sent:<userId>` 기록, 있으면 안 보냄 | DB 변경 없음. 한 사람이 두 기기에서 완료하는 경우만 2회 가능 — 광고사는 기기 단위로 집계하므로 영향 작음 |
| 이벤트 이름 | Meta `fb_mobile_complete_registration` · Firebase `sign_up` · TikTok `Registration` (각 사 표준 이벤트). 매개변수 = 가입 방법(google·kakao·apple·email)만 | 표준 이름이어야 광고 목표로 고를 수 있다. 정확한 SDK 함수명은 구현 때 각 SDK 소스로 확인 |
| 보내지 않는 것 | 이름·전화·이메일·주소·사용자 ID | 개인정보 최소 |
| 웹 브라우저(앱 밖) | 아무것도 안 함 | 광고는 앱 설치 광고뿐 |

## 3. 바꾸는 것
| # | 파일 | 변경 |
|---|---|---|
| W1 | `lib/ads-measurement/signup-ad-event.client.ts` (새 — `lib/ads` 는 앱 안 피드 광고 도메인이라 분리) | `installAdSignupEvent()` — `subscribeRegistrationPending` 구독, `peekRegistrationPendingKnowledge()==="complete"` + 계정 7일 안 + 기록 없음 → 플러그인 `DibayAdEvents.signupComplete({method})` 1회, 성공하면 기록. 플러그인이 없으면(구 앱·브라우저) 조용히 끝 |
| W2 | `components/app/AppBootProvider.tsx` | `installAdSignupEvent()` 1줄 (토큰 갱신 설치 옆) |
| A1 | `android/.../DibayAdEventsPlugin.java` (새) | `@CapacitorPlugin(name="DibayAdEvents")` `signupComplete` → Meta `AppEventsLogger` · Firebase `FirebaseAnalytics.logEvent` · TikTok `TikTokBusinessSdk` 표준 이벤트. 각 부품이 초기화 안 됐으면 그 부품만 건너뜀(앱 안 멈춤) |
| A2 | `MainActivity.java` | `registerPlugin(DibayAdEventsPlugin.class)` 1줄 |
| I1 | `ios/App/App/DibayAdEventsPlugin.swift` (새) + `DibayRootBridgeViewController` 등록 | 같은 동작 (Meta `AppEvents` · Firebase `Analytics` · `TikTokBusiness`) |
| T | 테스트 | 「7일 안·처음·완료」만 보냄 / 예전 회원·두 번째·미완료·플러그인 없음은 안 보냄 (실패 재현 시험) |
| V | 빌드 번호 | Android 90 · iOS 69 — 설치·배포용 빌드를 만들 때 1회 (`npm run native:prepare`) |

광고 부품 버전·초기화 코드는 **그대로**. 통화·알림·`firebase-messaging` 파일 **변경 없음**.

## 4. 영향과 처리
| 영향 | 처리 |
|---|---|
| 구 앱(Android 89·iOS 68 이하) | 플러그인이 없어 신호 안 감(앱은 정상, 웹이 플러그인 유무를 먼저 확인해 부르지도 않음). 새 버전으로 업데이트한 사람부터 집계 |
| 출시 직후 | 출시 전 7일 안에 가입을 마친 회원이 업데이트 후 처음 열 때 1회 갈 수 있음 — 실제 최근 가입이라 광고 학습에 해롭지 않음 |
| 운영 Supabase 호출 | 증가 0 (이미 받는 가입 판정·세션만 사용) |
| 앱 시작·속도 | 가입 완료 순간 1회 호출뿐 — 시작 경로 영향 없음 |
| 개인정보처리방침 | 지금 문구 = 「설치·실행」만 → **「가입 완료 사실」 추가** 공지형 개정 1회 (ko·en, 문안은 구현 PR 때 Owner 확인 후 게시) |
| Play 데이터 보안 · App Store 개인정보 | 「앱 활동(가입)」 항목 추가 신고 (Owner) |
| 가입 관문·토큰 갱신 | 읽기만 함, 동작 변경 없음 |
| 통화 | 무관 (통화 규정 적용 대상 파일 없음) |

## 5. 확인 (출시 전)
1. 로컬: `typecheck:build`·관련 vitest·eslint, Android·iOS 디버그 빌드.
2. 시험폰(새 계정 1개로 가입 끝까지): Meta 이벤트 관리자 「테스트 이벤트」 · Firebase DebugView · TikTok 이벤트 관리자 「테스트 이벤트」에 가입 1건 도착. 같은 계정 재실행·재로그인 때 **다시 안 옴**. 예전 회원 계정은 안 옴.
3. 앱 실행 횟수 상한 10회 안에서. 새 계정은 시험 뒤 정리(운영 데이터 — 삭제는 Owner 확인).

## 6. 출시 뒤 (각각 Owner 승인)
1. 신호가 하루 단위로 들어오는지 3사 화면에서 확인.
2. 광고 목표를 「설치」→「가입」으로 바꾸는 안을 채널별로 보고 (Meta 앱 이벤트 최적화 · Google 앱 캠페인 「앱 내 액션」 · TikTok 최적화 이벤트 Registration). 바꾸는 시점은 신호 수가 쌓인 뒤 — 각 사 최소 기준은 그때 공식 문서로 확인.
3. 효과 판단은 운영 DB 새 가입 대비 가입당 비용.

## 7. 롤백
- 웹 W1·W2 되돌리기(웹 배포) → 플러그인이 있어도 호출 안 함. 네이티브는 다음 빌드에서 정리.
- 광고사 쪽: 각 이벤트 관리자에서 이벤트 끄기.

## 8. Owner 결정 필요
1. 이 설계 승인 (네이티브 변경 · Android·iOS 새 버전 출시 포함).
2. 「계정 생성 7일 안」 기준 그대로 둘지.
3. 개인정보처리방침 개정 게시(구현 PR 때 문안 확인).

## 부록 A — 개인정보처리방침 개정 문안 (게시 전 Owner 확인 · 공지형)
현재 게시본 `2026-11-27-ads-sdk`(ko·en) 에서 아래 3곳만 바꾼다.

**한국어**
- 수집 항목: 「앱 설치·실행 사실, 기기 정보, 기기 광고 식별자(광고 ID)가 … 설치 성과 측정에 사용됩니다」 → 「앱 설치·실행 사실, **회원 가입 완료 사실(가입 방법)**, 기기 정보, 기기 광고 식별자(광고 ID)가 Meta·Google·TikTok으로 전송되며, DIBAY 광고의 설치·**가입** 성과 측정에 사용됩니다. 이름·전화번호·이메일·주소는 보내지 않습니다.」
- 외부 서비스 3줄: 「앱 설치·실행 이벤트」 → 「앱 설치·실행·**가입 완료** 이벤트」
- 광고 및 프로모션: 「설치 성과를 측정하기 위해」 → 「설치·**가입** 성과를 측정하기 위해」

**English**
- "App install and launch events, device information …" → "App install and launch events, **sign-up completion (sign-up method)**, device information and the device advertising ID are sent to Meta, Google and TikTok to measure installs **and sign-ups** from DIBAY ads. Your name, phone number, email and address are not sent."
- Service lines: "app install and launch events" → "app install, launch **and sign-up** events"
- Ads section: "to measure installs from DIBAY ads" → "to measure installs **and sign-ups** from DIBAY ads"

## 구현 기록
- 11-29 브랜치 `feat/ads-signup-event`(작업 트리 `samarket-wt-ads-signup`, origin/main b3991487d 기준).
- SDK 함수는 실제 부품 파일로 확인: Android TikTok 1.7.1 AAR `TikTokBusinessSdk.trackTTEvent(EventName.REGISTRATION)`·`isInitialized()` · Meta 19.0.1 `AppEventsConstants.EVENT_NAME_COMPLETED_REGISTRATION = "fb_mobile_complete_registration"`·`EVENT_PARAM_REGISTRATION_METHOD` · iOS TikTok `TTEventNameRegistration = @"Registration"`·`trackTTEvent:`·`isInitialized` · Meta Swift `.completedRegistration`·`.registrationMethod` · Firebase `AnalyticsEventSignUp`·`AnalyticsParameterMethod`.

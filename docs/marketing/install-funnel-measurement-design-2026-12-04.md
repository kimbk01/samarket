# 설치 1건 단위 「첫 화면 → 로그인」 측정 — 설계 (2026-12-04 PHT)

Owner 지시: 「광고 분석으로 넘어가자」 → 분석 보고(Meta 설치자 73% 가 로그인 안 함) → 「측정 설계 진행」.
근거: 운영 DB 읽기 전용(12-04 03시) · 코드 origin/main 1fb32fe27.

## 1. 증거 (지금 아는 것)

| # | 사실 | 근거 |
|---|---|---|
| E1 | 12-02 11:12~12-04 03:00 Meta 설치(첫 실행) 37 → 로그인 10(27%) → 새 계정 8 → 가입 완료 7 | `install_referrals` + `auth.users` + `profiles.phone_verified` |
| E2 | 로그인한 사람은 첫 실행 뒤 중앙값 0.05~1.3분 안에 로그인. 안 한 사람은 며칠 지나도 안 함 | `install_referrals.first_open_at`·`linked_at` |
| E3 | 같은 기간 Android 로그인 실패·취소는 **모든 출처 합쳐 7건**(취소 5·실패 2) | `auth_login_failures` |
| E4 | 새 설치의 첫 화면은 로그인이 아니라 **홈(비회원 둘러보기)** — 로그인은 회원 기능을 누를 때만 뜬다 | `docs/audit/guest-browse-home-first-design-2026-12-01.md` §1·§5, `lib/auth/require-auth-action.ts:226-233` |
| E5 | 설치 키(`ik_…`)는 첫 실행 때 기기에 저장되고 로그인 전에도 서버에 보낼 수 있다 | `lib/ads-measurement/install-referral.client.ts:46-51·71-101` |

→ 로그인 안 한 27명 중 로그인을 **시도하다 실패한** 사람은 최대 7명. 나머지 20명 이상은 로그인을 시도하지 않았다. 그런데 이들이 ① 바로 나갔는지 ② 둘러보다 나갔는지 ③ 로그인 창을 보고도 안 눌렀는지는 **기록이 없어 모른다**(설치 키와 화면 행동이 이어져 있지 않음).

## 2. 측정할 단계 (설치 1건마다 각 단계 「처음 시각」 1번만)

| 단계 | 언제 기록 | 답하는 질문 |
|---|---|---|
| S0 첫 실행 | (이미 있음) `first_open_at` | — |
| S1 둘러봄 | 첫 화면에서 **다른 화면으로 처음 이동**(주소 바뀜) | 바로 나갔나, 둘러봤나 |
| S2 로그인 창 봄 | 로그인 화면이 **처음 보였을 때** + 왜 떴는지(회원 기능 종류 · 홈 「로그인」 버튼 · 화면 안 비회원 안내 · 서버 이동) | 회원 기능까지 갔나, 무엇 때문에 |
| S3 로그인 누름 | 구글·카카오·Apple·아이디 버튼을 **처음 눌렀을 때** + 방법 | 창을 보고 눌렀나 |
| S4 로그인 실패·취소 | 처음 실패·취소 + 결과(실패/취소) | 눌렀는데 막혔나 |
| S5 로그인 성공 | (이미 있음) `linked_at` | — |
| S6 가입 완료 | (이미 있음) `profiles.phone_verified` 로 계산 | — |
| S7 다시 옴 | 첫 실행 날(PHT)이 **아닌 날 처음 앱을 열었을 때** | 하루 뒤 돌아오나 |

분석 결과 예: 「Meta 설치 100 → 둘러봄 70 → 로그인 창 25(채팅 12·글쓰기 8·홈 버튼 5) → 누름 15 → 성공 12 · 취소 3 / 다음 날 다시 옴 20」.

## 3. 구현안

### M1 DB (운영 적용 = Owner 승인)
`public.install_referrals` 에 열만 추가(새 표 없음, 행은 설치당 1개 그대로):
- `first_nav_at timestamptz`
- `login_prompt_at timestamptz`, `login_prompt_reason text`(허용 값 목록 check, 40자 이하)
- `login_start_at timestamptz`, `login_start_method text`(google·kakao·apple·password)
- `login_fail_at timestamptz`, `login_fail_result text`(fail·cancel)
- `return_open_at timestamptz`
- 개인정보: 새로 저장하는 것은 시각과 정해진 이름표뿐(IP·기기 정보·화면 주소 원문 저장 안 함). 보관은 기존 규칙 그대로(연결 안 된 행 90일).

### M2 서버 (새 경로 1개)
- `POST /api/telemetry/install-referral/step` 본문 `{ install_key, step, detail? }` — 로그인 불필요(기존 `/api/telemetry/` 처럼 회원 게이트 밖).
- `update install_referrals set <열>=now()[, <이름표>] where install_key=$1 and <열> is null` — **비어 있을 때 한 번만** 채움. 없는 설치 키·허용 밖 값은 무시하고 항상 204(기존 원격 측정과 같은 방식).
- 설치당 최대 5번(S1·S2·S3·S4·S7) 쓰기, 각 단계 평생 1번 → 운영 Supabase 요청 증가는 하루 새 설치 수 × 최대 5건(지금 하루 30~40 설치 → **하루 200건 이하**). 요청 예산 문서에 이 값을 적는다.

### M3 앱 화면 쪽 (웹 코드만 · 네이티브 무변경)
- 보내는 함수 1개 `reportInstallStepOnce(step, detail)` — `install-referral.client.ts` 옆. 조건: 앱(광고 측정 부품 있음) + 첫 실행 기록을 이미 보냄(`SENT_STORAGE`) + 기기에 그 단계 표시가 없음 → `sendBeacon`/`fetch keepalive` 1번, 성공하면 기기에 표시. 어떤 실패도 화면을 막지 않는다.
- 연결 지점(각 1줄):
  - S1: 루트의 주소 변화 감지 — 첫 주소와 다른 주소가 처음 나오면.
  - S2: 로그인 창을 여는 곳 1곳(`openLoginRequiredSheet` — 이유 = 회원 기능 종류 `actionType`) · 로그인 전체 화면(`LoginPageClient`, 이유 `login_page`) · 내정보 비회원 로그인 칸(`AuthLoginPanel`, 이유 `mypage_guest`)이 처음 보일 때.
  - S3: OAuth 시작(`useOAuthLogin.startOAuthProvider` — 로그인 창·로그인 화면 공용)·아이디 로그인 제출(`usePasswordLogin.submit` — 공용).
  - S1 은 화면을 한 번 누른 뒤의 주소 변화만 센다(앱이 스스로 주소를 바꾸는 경우 제외).
  - S4: `reportAuthLoginFailure`(기존 실패 기록) 안에서 같이.
  - S7: 앱 시작 때(`installInstallReferral` 실행 중) 첫 실행 날과 오늘(PHT)이 다르면.
- 브라우저·구 앱(부품 없음)은 아무것도 안 함. 로그인 뒤에는 S1·S2 를 보내지 않음(비회원 단계만).

### 바꾸지 않는 것
로그인·가입 동작, 첫 화면, 광고 설정, 네이티브 앱, 통화·메신저·푸시 경로.

## 4. 검증
- V1 시험: 단계별 1번만 보냄(두 번째 호출 무시) · 브라우저/구 앱은 안 보냄 · 첫 실행 기록 전에는 안 보냄 · 서버는 비어 있을 때만 채움·없는 키 무시 · 허용 밖 이름표 거절.
- V2 운영 DB 적용 뒤 열 확인(읽기).
- V3 운영 반영 뒤 Xiaomi 1회(앱 지우고 재설치 = 실행 1회 · 다른 세션이 안 쓸 때): 첫 실행 → 마켓 글 열기 → 채팅 누름(로그인 창) → 구글 누름 → 취소 → 다음 날 다시 열기 대신 날짜 조건은 시험으로만. 그 기기 행의 열이 순서대로 채워지는지 운영 DB 로 확인. 실행 횟수·예상 요청 보고.
- V4 3일 뒤(12-08 경) 출처별 단계 표를 `ads-daily-report.md` 에 처음 기록.

## 5. 단계·롤백
- M1(DB, Owner 승인 후 적용) → M2·M3(PR 1개, 검증·독립 재감사 뒤 자동 병합). PR 은 DB 적용 확인 뒤에만 병합(열이 없으면 서버 갱신이 실패하지만 204 로 조용히 무시 — 그래도 순서 지킴).
- 롤백: 보내는 함수를 빈 함수로(1줄). 열은 남아도 무해.
- 배포 구분: 웹 + DB. 앱 재빌드 없음.

## 6. 측정 시작 전 한계
- 이 측정은 **반영 뒤 새로 설치한 사람**부터 쌓인다. 지금까지 설치자(E1)는 소급 안 됨.
- 첫 실행 기록은 첫 화면 뒤 한가할 때(최대 10초) 보낸다 — 그 전에 앱을 닫은 사람은 S0 자체가 없다(지금도 같음).

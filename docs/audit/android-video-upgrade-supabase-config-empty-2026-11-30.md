# Android 출시 빌드 — 음성→영상 전환용 Supabase 설정 빈 값 (2026-11-30)

- 작성: 2026-11-30 19:40 PHT · 대상 코드 기준 `origin/main` 5a5428650
- 성격: **보고·계획만** (구현·병합·빌드 없음). AGENTS.md 「통화 변경 규정」 2·3번 — 증거·영향 분석을 먼저 적고 Owner 승인 뒤에만 바꾼다.
- 키 값 자체는 이 문서에 적지 않는다 (공개용 anon key 라도 채팅·커밋 금지 지시).

---

## 1. 판정 먼저

| 항목 | 판정 | 증거 |
|---|---|---|
| 출시 빌드 95 에 두 값이 비어 있음 | **FAIL (설정 결함)** | 빌드 Mac `samarket-build-main`(HEAD 260554ef6, versionCode 95)의 `android/app/build/generated/res/resValues/release/values/gradleResValues.xml` 7·9행 — `dibay_supabase_anon_key`·`dibay_supabase_url` 둘 다 빈 문자열 (파일 시각 11-30 19:20 PHT) |
| 빌드 86~94 도 비어 있음 | **NOT_PROVEN** (각 산출물은 안 봄) | 빌드 Mac·작업 폴더 `android/local.properties` 둘 다 두 키가 없음(키 이름만 확인, 값 안 읽음). 환경변수로 넣는 빌드 절차도 없음 → 같은 상태였을 가능성이 높지만 빌드별 산출물은 확인 안 함 |
| 빈 값 때문에 지금 고객 통화가 실패함 | **아니다 — 영향 0** | 아래 2·3절: 이 값을 읽는 코드가 앱 어디에서도 호출되지 않고, 음성→영상 전환 기능 자체가 웹·Android·iOS 모두 꺼져 있다 |
| 운영에서 음성→영상 전환이 실제로 일어난 적 | **0건** | 아래 4절 운영 DB 조회 |

한 줄 요약: **설정은 비어 있는 게 맞다(결함). 그러나 그 설정을 쓰는 기능이 꺼져 있고 연결도 안 돼 있어서, 지금 비어 있든 채워져 있든 고객이 겪는 동작은 똑같다.**

---

## 2. 이 값을 쓰는 코드 — 실제로 불리는가

### 2-1. 값을 읽는 곳 (1곳)
- `android/app/src/main/java/com/dibay/app/nativevoice/NativeVoiceCallUpgradeRealtimeClient.java:62-63` `buildWebSocketUrl()` — 두 값 중 하나라도 비면 `IllegalStateException("supabase_config_missing")` 을 던진다.
- 이 클래스를 쓰는 곳은 `NativeVoiceCallUpgradeBroadcast.java` 의 `publishUpgradeRequestAsync` / `publishUpgradeResponseAsync` / `subscribeAsync` 3개뿐.

### 2-2. 그 3개 함수를 부르는 곳 — **없음**
- `git grep` (origin/main, `android/`·`ios/` 전체): `NativeVoiceCallUpgradeBroadcast` 를 부르는 곳은 **단위 시험 파일 1개**(`src/test/.../NativeVoiceCallUpgradeBroadcastTest.java`)뿐. 앱 실행 코드에서는 0곳.
- 파일 주석도 스스로 「**Dead code until V4 Runtime wiring**」 이라고 적어 둠 (`NativeVoiceCallUpgradeBroadcast.java` 클래스 주석). 서버 영상 전환 요청 `NativeVoiceCallApi.upgradeToVideoAsync`·토큰 요청 `fetchRealtimeCredentialsAsync` 도 「dead code until … wiring」 주석이고 호출처 없음.
- 기록: 2026-07-10 `6b655a5c8`(기능 추가) 이후 연결 작업(V4)은 들어온 적 없음. 이후 변경은 10-12·10-13 비공개 채널 옵션 수정뿐.

### 2-3. Android 통화 화면의 영상 버튼 — **숨김**
- `NativeVoiceCallActivity.java` `bindActions()` (origin/main 736행 부근): 「WP-3 NEW-27: voice→video upgrade is unwired (dead control). Hidden until WP-10 authority.」 → 영상 버튼을 `View.GONE`. 2026-10-02 `2f0026aab` 부터.
- 즉 사용자가 Android 음성 통화 중 영상 전환을 **누를 수 있는 버튼이 없다.**

### 2-4. 만약 불렸다면 어떻게 실패하나 (참고 — 현재는 도달 불가)
- 요청 보내기: 별도 스레드에서 `connect()` → 즉시 `supabase_config_missing` 예외 → logcat `[DIBAY_NATIVE_VOICE] upgrade_rt_publish_failed … err=IllegalStateException` → 콜백 `ok=false`. 통화 자체(Agora 음성)는 건드리지 않음.
- 받기 구독: 같은 예외 → `upgrade_rt_subscribe_failed` → `listener.onError`. 상대의 전환 요청을 못 받음.
- 서버 기록·DB 기록 없음(이 로그는 logcat 에만 남고 서버로 올라가지 않음 — `NativeVoiceCallLog.java` 는 `android.util.Log` 만 씀).

---

## 3. 웹·iOS 의 같은 기능 대조

| 경로 | 설정 방식 | 현재 상태 |
|---|---|---|
| 웹(WebView 포함) `lib/community-messenger/call-video-upgrade-broadcast.ts` | 웹 공용 Supabase 클라이언트(`getSupabaseClient`) — 값은 Vercel 환경변수 `NEXT_PUBLIC_*` 로 웹 번들에 들어감. 네이티브 설정 불필요 | **꺼짐.** `lib/community-messenger/call-phase0-basics.ts` `CM_CALL_PHASE0_BASICS_ONLY = true` (2026-06-23 `fcc4f8220` 부터) → `isCmCallVideoUpgradeEnabled()` = false → 구독·요청 모두 첫 줄에서 반환 (`CommunityMessengerCallClient.tsx` 3831·3856행 부근) |
| iOS 네이티브 | 같은 기능의 네이티브 코드 **없음** (`ios/` 에 Supabase 설정·Realtime 코드 0건). iOS 의 음성→영상 전환은 만든다면 웹 경로를 씀 | 웹 경로가 꺼져 있으므로 iOS 도 꺼짐 |
| Android 네이티브 | `build.gradle` resValue ← env 또는 `android/local.properties` | 버튼 숨김 + 호출처 없음 + 값 빈 값 |

→ 세 경로 모두 음성→영상 전환이 꺼져 있다. Android 만 빈 값을 채워도 기능은 켜지지 않는다.

---

## 4. 운영 DB 증거 (읽기 전용, 2026-11-30 19:3x PHT)

먼저 `information_schema.columns` 로 `community_messenger_call_*`·`user_devices` 컬럼 확인 후 조회. 모두 `begin read only … rollback`.

| 조회 | 결과 |
|---|---|
| `community_messenger_call_events.event_type` 에 upgrade·video 포함 | **0건** |
| `community_messenger_call_signals.signal_type` 에 upgrade 포함 | **0건** |
| 세션 `call_kind` ≠ 같은 세션 통화 기록(`call_logs`) `call_kind` (전환되면 세션만 video 로 바뀌고 기록은 시작 때 종류 그대로 — `service.ts` `upgradeCommunityMessengerCallSessionToVideo` 는 세션만 update) | **0건** (기록이 붙은 세션 7,031 / 전체 7,375) |
| 전체 세션 종류 (04-04 ~ 11-30) | voice 4,112 · video 3,263 |

해석: 운영 시작 이래 음성으로 시작해 영상으로 바뀐 1:1 통화 흔적이 없다. 단, 통화 기록이 없는 세션 344건은 이 비교로 볼 수 없다(그 344건은 확인 못 함).

참고 — 최근 30일 활성 Android 설치 버전(`user_devices.app_version`, 행 수): 1.2.8 (89) 30 · 1.2.7 (80) 9 · 1.2.7 (54) 2 · 그 외 39·81·85·86·88·94·95 각 1. **모든 설치 버전이 같은 빈 값 상태로 보이며(86 미만은 NOT_PROVEN), 모두 영상 버튼 숨김·호출처 없음 코드다.**

---

## 5. 값을 넣는 방법 비교

| 방법 | 내용 | 장단점 |
|---|---|---|
| A. 빌드 Mac `android/local.properties` 에 두 키 추가 | 카카오·구글·페이스북·틱톡 키가 이미 같은 파일로 들어감 — 같은 방식 | 저장소 변경 없음(파일은 gitignore). 빌드 Mac 1곳만 고치면 됨. 대신 빌드 Mac 을 새로 만들면 다시 넣어야 함 |
| B. 빌드할 때 환경변수 | 현재 네이티브 빌드에 env 주입 절차가 없음(CI 는 네이티브 빌드 안 함) | 절차·스크립트 추가가 필요 — 더 큼 |

같은 키를 쓰는 다른 설정과 맞추면 A 가 맞다.

---

## 6. 권고 — 지금은 넣지 않고, 영상 전환 기능을 켜는 작업에 묶는다

이유:
1. **지금 넣어도 바뀌는 동작이 없다.** 값을 읽는 코드가 호출되지 않고 버튼도 숨겨져 있다(2절). 넣은 뒤 확인할 수 있는 것은 「APK 안에 값이 들어갔다」 뿐이고, 실기기에서 확인할 통화 동작이 없다 → 통화 변경 규정 5번(실기기 PASS)을 만족시킬 방법이 없다.
2. **영상 전환을 켜려면 값 말고도 바꿀 게 많다.** 웹 Phase 0 플래그, Android 버튼 되살리기·`NativeVoiceCallRuntime` 연결(V4), 받는 쪽 화면, iOS(웹 경로) — 이건 통화 기능 추가이며 별도 설계·승인 대상(규정 3·4번). 그 작업 계획에 「빌드 Mac local.properties 에 두 키 추가」를 1개 항목으로 넣는 게 순서상 맞다.
3. 빌드 로그의 경고 1줄 외에는 손해가 없다.

이 권고와 Owner 지시가 다르면(예: 「경고 없애게 지금 넣어라」) 아래 7절 절차로 한다.

---

## 7. (승인 시) 지금 넣는 경우의 절차·영향

### 바꾸는 것
- 빌드 Mac `/Users/bkkim/projects/samarket-build-main/android/local.properties` 에 `NEXT_PUBLIC_SUPABASE_URL`·`NEXT_PUBLIC_SUPABASE_ANON_KEY` 2줄 추가 (값은 웹 운영 환경변수와 같은 운영 프로젝트 값). 저장소·코드 변경 없음.
- 작업 폴더(`samarket`) `local.properties` 는 실기 시험용 APK 를 여기서 만들 때만 같이 넣는다.

### 바뀌는 동작
- 다음 출시 빌드부터 APK 리소스에 두 값이 들어감. gradle 경고 사라짐.
- 앱 실행 동작 변화: **없음** (호출처 0곳). 통화 시작·세션 생성·VoIP/FCM 발송·수신 화면·취소/거절/종료/부재중·상태 폴링·통화 기록 경로는 이 값을 읽지 않는다 (`git grep dibay_supabase` = build.gradle 와 RealtimeClient 2줄뿐).

### 설치된 구 바이너리 호환
- 값은 APK 안 리소스라 설치된 39~95 는 그대로 빈 값. 서버·웹 변경이 없으므로 구/신 바이너리 사이 호환 문제 없음.

### 회귀 위험
- 런타임: 없음(도달 코드 없음).
- 보안: anon key 는 이미 웹 번들에 공개된 값이라 APK 에 들어가도 새 노출은 아님. 서비스 롤 키를 잘못 넣는 실수만 막으면 됨 → 넣을 때 키 이름·값 출처(웹 `NEXT_PUBLIC_SUPABASE_ANON_KEY`)를 대조.
- 빌드: 값 앞뒤 공백은 gradle 이 `trim()` 함. 값에 따옴표·특수문자가 들어가면 resValue XML 이 깨질 수 있음 → 빌드 후 `gradleResValues.xml` 에 값이 있는지 확인.

### 롤백
- `local.properties` 에서 두 줄 삭제 후 다시 빌드. 이미 배포된 바이너리는 기능 영향이 없으므로 회수 불필요.

### 확인 항목
- 코드: 빌드 후 `gradleResValues.xml` 두 항목이 비어 있지 않은지(값은 화면에 찍지 않음), gradle 경고 없음.
- 실기기 (값만 넣는 단계): 기존 통화 행렬이 그대로인지만 본다 — Android↔iPhone 음성·영상 발신·수신, 거절, 벨 중 취소, 정상 종료 후 재발신. (값을 읽는 코드가 없으므로 영향이 없어야 정상.)
- 음성 통화 중 영상 전환 요청·수락·거절: **이 단계에서는 시험할 수 없다**(버튼 숨김·웹 플래그 꺼짐). 영상 전환 기능을 켜는 작업에서 아래를 행렬에 넣는다:
  - Android 발신 음성 → Android 가 영상 전환 요청 → iPhone 수락 / 거절
  - iPhone 발신 음성 → iPhone 이 요청 → Android 수락 / 거절
  - 요청 중 상대 종료, 요청 중 내가 취소, 무응답
  - 각 시험마다 Production SHA·설치 버전(`user_devices.app_version`)·요청/응답 시각·세션 `call_kind` 변경 시각(운영 DB) 기록

---

## 8. 남은 것 / 확인 못 한 것
- 빌드 86~94 산출물의 실제 값: NOT_PROVEN (local.properties·절차로 보아 빈 값일 가능성 높음).
- 통화 기록이 없는 세션 344건의 전환 여부: 확인 못 함.
- 영상 전환 기능을 켤지, 언제 켤지: Owner 결정 사항 (이 문서 범위 밖).

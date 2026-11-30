# iOS 네이티브 인트로가 한 번도 나오지 않는 결함 — 원인 확정·수정 설계안 (2026-11-30 · 보고만, 미구현)

> Owner 지시 원문(2026-11-30): 「대충 땜방으로 하지 말고, 이전에도 인트로 결함을 확인 하라 했잖아 추측아나 땜빵으로 하지말고 정확히 설계안을 만들라거」
>
> 관련: 계획안 `docs/audit/dipick-intro-defects-apply-plan-2026-11-30.md` · 11-26 진입 구조 감사 `docs/audit/app-entry-structure-total-audit-2026-11-26.md`(D-4·D-7) · 11-17 감사 `docs/audit/intro-popup-entry-reaudit-2026-11-17.md`(R-4 「iOS 실기기 없음」·NOT_PROVEN)
>
> **이 수정은 통화 수신(CallKit·VoIP) 실행 경로의 보호 조건을 바꾼다 → AGENTS.md 「통화 변경 규정」을 따른다**: 이 문서 = 수정 전 증거·영향 분석·계획. Owner 승인 전 구현하지 않는다. 승인 뒤 통화 관련 커밋은 단독 커밋·단독 main 반영, 실기기 통화 행렬 PASS 전에는 완료로 보고하지 않는다.

## 1. 결함 (FAIL 먼저)

| 항목 | 판정 | 증거 |
|---|---|---|
| iPhone 13 mini · iOS 1.2.9 (70) · 운영 0d95835 · 한국어 · 아이콘 실행 | **FAIL — 인트로 안 나옴** | Owner 눈 확인(14:56 PHT) · 운영 `user_devices` 14:56:35 `ios 1.2.9 (70)` · `launch_intro_events` 기록 0건 |
| 운영 전체 기간 iOS 인트로 표시 | **0건** (Android 만 2건, 11-30 14:49) | 운영 `launch_intro_events` 플랫폼별 집계 |
| 같은 iPhone 의 인트로 저장 | 정상 | 앱 저장 파일 `Library/Application Support/native-intro/manifest.json` 14:51:02 · `revision 834a5b6bd91a3255:ko` · 그림 sha256 일치 |

→ 저장은 되는데 **「이번 실행에 보여 줄 소재 고르기」에서 빠진다.** 11-17 도입 이후 iOS 인트로는 한 번도 실기 확인된 적이 없다(11-17 재감사 R-4).

## 2. 원인 — 확정 (실측)

### 2-1. 코드

`ios/App/App/Plugins/DibayNativeIntroPlugin.swift:130` (`selectForLaunch`)

```swift
// 재감사: 통화(CallKit·VoIP)로 백그라운드에서 켜진 실행에는 붙이지 않는다
if specialLaunch || UIApplication.shared.applicationState == .background {
  selected = nil
  return
}
```

호출 시점: `DibayRootBridgeViewController.capacitorDidLoad()`(:148) — 창 장면(scene)이 연결되는 중, 화면이 보이기 전.

이력: 앱은 **11-05** `5568ded35`(iOS 27 SDK UIScene 생명주기 채택 · SceneDelegate)부터 장면 기반이다. 위 검사는 그 뒤 **11-17** `0e3cd901d` 에 들어갔다.

### 2-2. 실측 (2026-11-30 15:07 PHT · 시뮬레이터 iPhone 17 Pro Max · 같은 코드 main 96197c0 = 1.2.9 (71) · 아이콘 실행과 같은 `simctl launch` · 디버거 중단점, 코드 변경 없음)

| 시점 | `UIApplication.applicationState` | 장면 |
|---|---|---|
| `SceneDelegate.scene(_:willConnectTo:)` | **2 = background** | — |
| `DibayNativeIntro.selectForLaunch` | **2 = background** | 연결 장면 1개 · `activationState` **-1 = unattached** |
| `sceneWillEnterForeground` | 2 | — |
| `sceneDidBecomeActive` | 1(inactive → 직후 active) | — |

- 같은 실행: 저장 목록 있음(첫 실행 15:07:11 `synced entries=1`) · `[DibayNativeIntro] selected` 로그 없음 · 화면 = 인트로 없이 홈(캡처).
- 결론: 장면 기반 앱은 **사용자가 아이콘으로 켜도** 소재를 고르는 순간 앱 상태가 background 다. 그래서 검사가 **모든 실행**에서 인트로를 건너뛴다.
- Apple 개발자 포럼 보고와 같다(장면 기반 앱은 background 상태로 시작 · 백그라운드 실행과 사용자 실행을 이 값으로 구분할 수 없음 · 백그라운드 실행도 장면이 먼저 연결될 수 있음). 출처는 §8.

### 2-3. 왜 단순 삭제가 답이 아닌가

이 검사의 목적은 **통화 수신(VoIP 푸시)으로 앱이 백그라운드에서 켜질 때 광고가 붙지 않게** 하는 것이다(11-17 재감사 「CallKit 백그라운드·알림·링크 실행 제외(iOS)」). 장면 기반 앱에서는 백그라운드 실행도 장면이 먼저 연결될 수 있고, 그때 값도 위 표와 같다. 따라서:

- 지우기만 하면 → VoIP 로 백그라운드에서 켜진 실행에도 인트로가 골라져 붙는다(통화 수락 뒤 앱을 열면 통화 화면 위·아래에 광고).
- 그대로 두면 → iOS 인트로는 영원히 안 나온다.

→ 「앱 상태값」 대신 **실제로 화면이 앞에 나오는가**와 **통화가 있는가**를 직접 보는 신호가 필요하다.

## 3. 수정 설계 — 「고르기」와 「보이기」를 나눈다

### 3-1. 바꾸는 것

| 파일·함수 | 지금 | 바꾼 뒤 |
|---|---|---|
| `DibayNativeIntroPlugin.swift` `selectForLaunch` (:130) | `specialLaunch ∨ applicationState == .background` 면 안 고름 | `specialLaunch` 만 본다(앱 상태값 검사 삭제). 고르기는 지금처럼 장면 연결 중 1번 — 웹 시작 스크립트 `__DIBAY_NATIVE_INTRO__` 값이 첫 문서보다 먼저 필요하기 때문 |
| 같은 파일 `attach(to:)` (:173~260) | 붙이자마자 보임 · 상한 타이머·첫 그림 표시 시작 | 인트로 화면을 **숨긴 채(isHidden)** 붙인다. 상한 타이머·표시 시간은 아직 시작하지 않는다 |
| 같은 파일 새 함수 `revealOnFirstForeground()` | 없음 | 장면이 처음 앞으로 나올 때 1번 부른다. 아래 조건을 **모두** 만족하면 보이고 상한 10초·표시 시간을 그때부터 시작, 아니면 기록 없이 닫는다(`finish(reason: "recreate")` → 웹에 `done` → 팝업 보류 해제) |
| `SceneDelegate.swift` `sceneWillEnterForeground` (:66) | `AppDelegate.handleWillEnterForeground()` 만 | 그 앞에 `DibayNativeIntro.shared.revealOnFirstForeground()` 1줄 |
| `SceneDelegate.swift` `willConnectTo` (:12) | 알림·링크·유저 액티비티면 `cancelForSpecialLaunch` | 홈 화면 바로가기(`connectionOptions.shortcutItem`)도 같은 취급 추가 |

`revealOnFirstForeground` 조건:

1. 이번 프로세스에서 처음 앞으로 나옴(이후 호출은 무시)
2. `specialLaunch` 아님(알림·링크·액티비티·바로가기)
3. **CallKit 통화가 없었음** — 인트로를 고른 때부터 처음 앞으로 나올 때까지 통화를 지켜본다(`CXCallObserver` 대리자, 읽기만). 지금 통화가 있거나(울리는 중·연결·보류) **그 사이 한 번이라도 통화가 있었으면**(이미 끝났어도) 보이지 않는다. VoIP 푸시는 받는 즉시 `reportNewIncomingCall` 하므로 VoIP 로 켜진 실행은 앞으로 나오기 전에 CallKit 통화가 생긴다 — `Push/VoIPPushRegistry.swift:558-584`. (구현 중 재감사 반영: 백그라운드에서는 웹 홈 준비 신호가 두 번의 화면 그리기 뒤에 와서 오지 않으므로, 「통화 끝난 뒤 열기」를 홈 준비로는 막을 수 없다)
4. **홈이 아직 준비되지 않음**(`homeReady == false`) — 인트로는 「로딩 시간을 채우는」 것(Owner 11-17)이다. 백그라운드에서 켜져 웹이 이미 준비된 뒤 나중에 앞으로 나오면 로딩이 없으므로 인트로도 없다. 시간 기준 숫자를 새로 정하지 않는다

### 3-2. 실행 경로별 결과

| 실행 | 고르기 | 첫 앞으로 나옴 | 결과 |
|---|---|---|---|
| 아이콘 실행(앱 꺼져 있음) | 고름 | 조건 모두 만족 | **인트로 보임** (OS 시작 화면 이어 보이기 → 인트로 → 홈) |
| 알림 탭·링크·유저 액티비티·바로가기 | 안 고름(`specialLaunch`) | — | 인트로 없음(지금과 같음) |
| VoIP 수신으로 백그라운드 실행 → 잠금 화면에서 받기/거절, 앱 안 엶 | 고를 수 있음(장면이 연결되면) | 안 나옴 | 숨김 그대로 · 화면 영향 없음. 웹 팝업 보류는 웹 상한(15초)에 풀림 |
| VoIP 수신 → 통화 중에 앱을 앞으로 | 고를 수 있음 | CallKit 통화 있음 | **기록 없이 닫음** — 통화 화면 위에 광고 없음 |
| VoIP 수신 → 통화 끝난 뒤 앱을 앞으로 | 고를 수 있음 | 고른 뒤 통화가 있었음 | 닫음 |
| VoIP 수신으로 켜졌지만 장면이 연결 안 됨 → 통화 끝난 뒤 앱 열기 | 이때 고름(장면 연결) | 통화 없음 · 웹 새로 로딩 | 인트로 보임 — 실제 로딩이 있으므로 설계 취지(로딩 시간 채우기)와 같다 |
| 인트로가 보이는 중 통화 수신 | — | — | 지금과 같음: 네이티브 통화 화면은 모달로 인트로 위(11-17 감사 B2 `NativeVoiceCallUiHost.swift:153`). 이번 변경 없음 |
| Android 전 경로 | 무변경 | — | — |

### 3-3. 함께 처리하는 것(같은 단계에서 깨지지 않게)

- 보인 시간 세기(PR #725): `markDrawn` 은 「보인 뒤 첫 그림」에서 시작하도록 `revealOnFirstForeground` 뒤로 옮긴다. 비활성·활성 알림 처리는 그대로.
- 웹 쪽 기준 빌드(`lib/launch-intro/pool.ts` `LAUNCH_INTRO_NATIVE_FIXED_BUILD.ios`): 고친 iOS 빌드 번호로 올린다(70·71 은 어차피 안 보이지만, 받은 그림을 쓸데없이 저장하지 않게). 웹·네이티브 변경이 한 PR 이면 같은 PR, 통화 단독 커밋 규정 때문에 PR 을 나누면 네이티브 병합 뒤 웹 PR.
- 시험: 단위 시험으로 `revealOnFirstForeground` 조건 표(3-1)를 그대로 검사할 수 있게 판단부를 순수 함수로 뺀다(Swift 단위 시험 대상이 없으면 웹 계약 시험에 같은 표를 두고, 네이티브는 실측으로 확인).

## 4. 영향·위험·호환

| 항목 | 내용 |
|---|---|
| 바뀌는 파일 | `ios/App/App/Plugins/DibayNativeIntroPlugin.swift` · `ios/App/App/SceneDelegate.swift` (+ 웹 기준 빌드 1줄) |
| 바뀌지 않는 것 | VoIP 수신 처리·CallKit 보고·통화 화면·통화 기록·Android 전부·서버 |
| 통화 영향 | 통화 코드는 안 바꾼다. 통화 중에는 인트로를 **보이지 않게** 하는 조건이 더 엄격해진다(지금: 앱 상태값 → 바뀐 뒤: CallKit 실제 통화). `CXCallObserver` 는 읽기만 한다 |
| 회귀 위험 | ① 아이콘 실행에서 `sceneWillEnterForeground` 가 안 오면 인트로 안 나옴(지금과 같은 결과 — 악화 없음) ② 숨긴 인트로가 화면을 막으면 안 됨 → 숨김 상태는 터치를 받지 않게(`isUserInteractionEnabled = false`) ③ 보이기 전 홈 준비·고장 신호가 오면 기존처럼 `finish` |
| 구 바이너리 | 웹이 고친 빌드 미만에 빈 목록을 보낸다 → 구 앱 무변화 |
| 롤백 | 즉시: 어드민에서 인트로 끄기(운영 소재 「끄기」) 또는 웹 기준 빌드를 올려 빈 목록 · 코드: 커밋 되돌림 + 새 빌드 |
| 빌드 번호 | 통화 세션이 iOS 71(#726) 을 썼다 → 이 수정은 그다음 번호. 착수 때 main 에서 다시 확인 |

## 5. 검증 (코드 PASS + 실기 PASS 둘 다 · 운영 SHA 매번 기록)

코드: 빌드 · 단위/계약 시험 · 시뮬레이터 디버거로 3-1 조건 값 기록.

실기(iPhone 13 mini · iPhonebk · Android 1대 · 통화 규정 최소 행렬 포함):

| # | 시나리오 | 기대 |
|---|---|---|
| 1 | 아이콘 실행(한국어) | 인트로 약 2초 → 홈 · 운영 `launch_intro_events` impression·complete |
| 2 | 인트로 누름 | `/delivery` 매장 모집 화면 |
| 3 | 건너뛰기 | 홈 준비 뒤 바로 홈 |
| 4 | 영어 화면 | 인트로 없음 |
| 5 | 알림 탭으로 실행 | 인트로 없음 · 목적지로 |
| 6 | 앱 꺼짐 상태 VoIP 음성·영상 수신 → 잠금 화면 받기 → 통화 중 앱 열기 | 인트로 없음 · 통화 정상 |
| 7 | 앱 꺼짐 상태 수신 → 거절 / 벨 중 취소 / 무응답 | 인트로 없음 · 재울림 없음 |
| 8 | 통화 끝난 뒤 앱 열기(같은 프로세스) | 인트로 없음(로딩 없음) |
| 9 | 인트로 보이는 중 수신 | 통화 화면이 위 · 통화 정상 |
| 10 | Android↔iPhone 음성·영상 발신·수신·거절·벨 중 취소·통화 중·무응답·종료 후 재발신 | 통화 규정 5번 행렬 전부 PASS |

실행 횟수: 위 행렬은 앱 처음 실행 10회를 넘는다 → 착수 전 횟수(약 20회 · 운영 Supabase 약 3,900건) Owner 승인.

## 6. 이번 작업에서 남은 다른 인트로 결함 (함께 보고)

| # | 판정 | 내용 | 처리 제안 |
|---|---|---|---|
| A | NOT_PROVEN | Android 91 인트로 누름(`/delivery`)·건너뛰기·영어 화면·세로 화면 | 위 실기 행렬 1~4 에 포함 |
| B | FAIL(화면) | Xiaomi 가로 화면에서 그림 윗부분 밝은 초록이 옅은 사각형 테두리로 보인다(실기 캡처 `docs/audit/dipick-intro-jjajang-2026-11-30/device-xiaomi-91-intro.png`) | 그림 바탕을 가운데 밝기 없이 `#0B421A` 한 색으로 다시 그려 어떤 방향·기기에서도 경계가 없게(그림만 교체 · 코드 무변경 · 시안 변경이라 Owner 확인 후) |
| C | 확인 | 10초 상한 흰 화면은 Android 만(iOS 는 시작 화면 이어 보이기가 항상 아래에 깔림) — PR #725 에서 Android 수정 · 실기 미측정 | 행렬에 「웹 지연 + 상한」 1건 추가 |

## 7. 이번 조사 실행 기록

- 앱 처음 실행: 오늘 상한 10회 + Owner 추가 승인 3회 중 2회 사용(시뮬레이터 15:06·15:07 PHT) · 1회 남음. 예상 운영 Supabase 2 × 195 ≈ 390건.

## 8. 출처

- 운영 DB·기기 기록·시뮬레이터 디버거 출력: 위 표(2026-11-30 PHT)
- Apple Developer Forums — [How to determine if a cold start is a background launch when using SceneDelegate](https://developer.apple.com/forums/thread/790322) · [How to distinguish a foreground cold launch from a background task cold launch?](https://developer.apple.com/forums/thread/851121)
- Apple 문서 — [UIApplication.applicationState](https://developer.apple.com/documentation/uikit/uiapplication/applicationstate) · [scene(_:willConnectTo:options:)](https://developer.apple.com/documentation/uikit/uiscenedelegate/scene(_:willconnectto:options:))

# 설계·수정 — 통화 중 상대 앱이 죽으면 Android 쪽 통화가 끝나지 않음 · 2026-11-30

Owner 지시(2026-11-30): 「제발 대충 하지 말고 끝까지 원인을 확인하고, 수정하라고, 땜빵으로 하지 말고」.
통화 변경 규정: 이 PR 은 **자동 병합 등록 안 함** — Owner 병합 승인 뒤 반영, Android 새 빌드 필요.

## 0. 내 잘못 먼저

이 결함은 11-30 14:57 PHT 작업자가 Owner 「김봉기」 iPhone(iPhonebk)에 확인 없이 개발용 앱을 덮어 설치해 진행 중이던 실제 통화(김선희2 ↔ 김봉기, 세션 bd8b07e9)를 끊으면서 드러났다. 김선희2 Android 폰은 그 뒤 약 14분(15:11, 김선희2 가 직접 끊을 때까지) 통화 중으로 남았다. 같은 위험은 11-19 고스트 통화 설계서 §142 에 「연결된 뒤 상대 앱이 죽는 경우 같은 고스트가 날 수 있다 — 따로 보고」로 적혀 있었으나 처리되지 않았다.

## 1. 원인 (코드·운영 기록으로 확인)

| 층 | 현재 동작 | 근거 |
|---|---|---|
| Android (음성·영상) | 상대가 Agora 에서 **끊기(QUIT)** 로 나갈 때만 통화 종료. 상대 앱이 죽거나 망이 끊겨 Agora 가 재연결을 기다린 뒤 내리는 **DROPPED** 는 기록만 하고 무시 | `NativeVideoCallAgoraEngine.java` onUserOffline(:990-1006), `NativeVoiceCallAgoraEngine.java`(:473-489) — 08-11 `515575c2d`(음성)·09-23 `0c864e68f`(영상) 처음부터 무시. 이유 기록 없음 |
| iOS (음성·영상) | 상대 이탈이면 이유와 관계없이 통화 종료 → 서버에 `end` | `NativeVideoCallAgoraEngine.swift` didOfflineOfUid(:840-862), `NativeVoiceIncomingCallCoordinator.swift:389-414` |
| 서버 | 한쪽 생존 신호만 살아 있으면 끝내지 않음(양쪽 다 90초 끊겨야 정리) | `lib/call/call-active-presence.ts:129` — 09-01 `bf75dc73e` 결정 |

→ 상대(iPhone) 앱이 죽으면: Android 는 DROPPED 를 무시해 통화 유지 + 10초마다 생존 신호 → 서버는 「한쪽 살아 있음」이라 끝내지 않음 → **아무도 끝내지 않는다.** 10-22 재감사(`messenger-2026-10-22-reaudit-plan.md:91` N-3·N-5 「DROPPED 를 iOS·Android 가 다르게 처리」)에서 iOS 는 고쳤고(A5), Android 는 같은 규칙을 받지 못했다.

같은 경로의 두 번째 결함 (코드 확인): Android 에서 **받은 쪽**이 수락 뒤 기기 쪽 실패로 끝날 때 `fail()` 이 서버에 `reject` 를 보낸다(`NativeVideoCallRuntime.fail`·`NativeVoiceCallRuntime.fail`: `initiator ? "end" : "reject"`). 서버는 벨 중(ringing)일 때만 reject 를 받는다(`service.ts` reject: `status !== "ringing"` → 거부) → 통화가 active 로 남는다. 위 수정을 받은 쪽에 적용하려면 이것도 함께 고쳐야 한다. iOS 는 수락 뒤 실패를 `end` 로 보낸다(`NativeVoiceIncomingCallCoordinator.swift:414`).

### 서버를 고치지 않는 이유 (증거)

09-01 이전처럼 「한쪽 신호 90초 끊김 → 서버 종료」를 되살리면 살아 있는 통화를 잘못 끊는다. 운영 10-01 이후 한쪽 신호만 1분 넘게 끊긴 연결 통화 17건 중 **끊긴 쪽이 직접 종료 버튼을 누른 통화**가 있다(예: 10-13 8bbb2147·10-15 60795423·10-16 64314762 — 신호가 끊긴 받는 쪽이 `ended_by_callee`). 신호가 끊겨도 앱·통화는 살아 있는 경우가 있으므로 서버 신호만으로 「죽음」을 판정할 수 없다. 상대의 실제 이탈은 미디어(Agora DROPPED)가 판정하는 것이 맞다 — iOS 가 이미 그렇게 한다.

## 2. 수정 (Android 4파일, 서버·iOS·웹 무변경)

1. `CallTerminationPolicy.isAgoraRemoteDroppedTerminal(reason)` — DROPPED(1) 이면 true. QUIT(0)는 기존 경로, BECOME_AUDIENCE(2)는 무시 유지.
2. 음성·영상 Agora 엔진 `onUserOffline`: DROPPED 이면 `onError("agora_remote_user_dropped …")` → 기존 `fail()` → `CallTerminationPolicy` MEDIA_FATAL → 연결 중이면 TERMINATE → 서버 `end` + 통화 화면 닫기·정리. **Agora 연결 실패(state 5) 때 이미 쓰는 같은 경로**.
3. `CallTerminationPolicy.failPropagationAction(initiator, calleeBeforeServerAccept)` — 건 쪽 `end`, 받는 쪽은 벨·수락 요청 중(RINGING·ACCEPTING)만 `reject`, 그 뒤(CONNECTING·CONNECTED)는 `end`. 음성·영상 `fail()` 이 이 함수를 쓴다.
4. Android versionCode 91 → 92.

바뀌는 동작: Android 에서 연결 중 상대 앱이 죽거나 망이 끊겨 Agora 가 DROPPED 를 보내면(Agora 기본 약 20초 무패킷) 통화가 끝나고 서버도 `ended`. 상대가 재연결해 Agora 가 DROPPED 를 내지 않는 짧은 끊김은 기존대로 유지(SDK 재연결). iOS 와 같은 규칙.

## 3. 영향 (통화 변경 규정 §3)

| 경로 | 영향 |
|---|---|
| 발신·세션 생성·VoIP/FCM 발송·수신 화면·수락 | 없음 |
| 거절·벨 중 취소·무응답·busy | 없음 (QUIT·벨 단계 reject 유지) |
| 정상 종료(상대가 끊기) | 없음 (QUIT 경로 그대로) |
| 연결 중 상대 앱 죽음·망 장기 단절 | **바뀜** — Android 가 통화 종료·서버 end |
| 받는 쪽 수락 뒤 기기 실패(Agora 연결 실패 등) | **바뀜** — reject(서버 거부) → end(정상 종료) |
| 통화 기록 | 끝나는 시각이 「상대가 끊을 때까지」 → 「DROPPED 시각」으로 정상화 |
| 통화 화면 밖 표면(PiP·알림·Dock) | 기존 종료 경로와 같이 정리 |

설치된 구 바이너리: Android 1.2.8 (89) 등 기존 설치본은 결함 유지 — 새 APK(92) 설치 필요. 서버 변경이 없어 구 바이너리 동작은 그대로(회귀 없음).
회귀 위험: 상대가 약 20초 넘게 망이 끊긴 뒤 돌아오는 경우 통화가 끝난다(iOS 는 이미 그렇다). 롤백: 이 커밋 되돌림 + 이전 APK.

## 4. 검증

코드: `CallTerminationPolicyTest` — DROPPED 판정(Agora SDK 상수 값 대조), MEDIA_FATAL·CONNECTED=TERMINATE, 받는 쪽 수락 뒤 `end`. 수정 전 코드에는 두 함수가 없어 시험이 컴파일되지 않음(실패 재현).

실기(Owner 지시 뒤, **기기·계정·진행 중 통화를 운영 DB 로 먼저 확인해 Owner 에게 보여 준 뒤**): Samsung 92 ↔ iPhone
1. Samsung 발신·연결 → iPhone 앱 강제 종료 → Samsung 통화가 약 20~30초 안에 끝나고 서버 `ended`.
2. iPhone 발신·연결 → Samsung 받음 → iPhone 앱 강제 종료 → Samsung(받는 쪽) 통화 종료·서버 `ended`(reject 거부 없음).
3. 통화 규정 최소 행렬(음성·영상 발신·수신, 거절, 벨 중 취소, 지연 푸시, busy, 무응답, 즉시 재발신).
앱 실행 예상 약 8회(상한 10) · 운영 Supabase 약 1,560건.

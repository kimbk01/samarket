# 설계·수정 — 상대가 나가서 끝난 통화, 남은 쪽이 서버 종료를 확인 (W2·W3) · 2026-11-30

Owner 지시: 「진행」(W2·W3, 2026-11-30). 근거: `docs/audit/call-one-side-end-matrix-2026-11-30.md` 실기 I2·I4.
통화 변경 규정: 통화만 단독 PR, **자동 병합 등록 안 함**, Owner 승인 뒤 병합, Android·iOS 새 빌드 필요.

## 1. 결함 (실기 증거)

- **I4 (W2)** 11-30 15:55 PHT: 통화 중 iPhone 앱을 위로 밀어 닫음 → iPhone 은 Agora 「정상 퇴장(QUIT)」만 보내고 서버 종료는 못 함 → Android 는 QUIT 를 「상대가 서버에 알렸다」로 보고 서버에 아무것도 안 보냄(`onRemotePeerLeft → onRemoteTerminal`, CONVERGE) → 서버 「통화 중」 유지(W1 수정 뒤에도 정리까지 약 2분).
- **I2 (W3)** 11-30 15:49 PHT: Android 앱 강제 종료 → iPhone 영상 받은 쪽은 약 20초 뒤 통화를 끝냈지만 서버 종료를 안 보냄(`NativeVideoIncomingCallCoordinator.onDisconnected` → `handleRemoteTerminal`, serverAction nil) → 서버 약 2분 23초 「통화 중」.
- iOS 음성 건 쪽·받는 쪽, 영상 건 쪽도 QUIT 분기에서 서버 종료를 안 보냄(코드, `NativeVoice*CallCoordinator.onDisconnected` `remote_offline=0`, `NativeVideoOutgoingCallCoordinator` D-4).

## 2. 수정 — 한 규칙: 「상대 퇴장으로 끝나면 8초 뒤 서버에 end 한 번」

| 위치 | 바뀜 |
|---|---|
| Android `NativeVideoCallRuntime`·`NativeVoiceCallRuntime` `onRemotePeerLeft`(건 쪽·받는 쪽 4곳) | `onRemoteTerminal` 뒤 `confirmServerEndAfterPeerLeft` — 8초 뒤 `endAsync` |
| Android `CallTerminationPolicy` | `PEER_LEFT_SERVER_END_CONFIRM_DELAY_MS = 8_000L` |
| iOS `NativeVoiceCallApi.swift` | `NativeCallPeerLeftServerEndConfirm.schedule` (8초 뒤 음성/영상 `endAsync`) |
| iOS 음성 건 쪽·받는 쪽, 영상 건 쪽 QUIT 분기 · 영상 받는 쪽 상대 이탈(모든 사유) 분기 | 위 예약 호출 |

- **이미 끝난 통화면 서버는 아무것도 바꾸지 않는다**: 라우트가 `isIdempotentCallSessionPatch("ended","end") === true` 로 `{ idempotent: true }` 만 답하고 갱신·푸시·기록 없음(`app/api/community-messenger/calls/sessions/[sessionId]/route.ts:180-188`). → 상대가 정상 종료한 평소 통화는 결과 동일.
- **8초 기다리는 이유**: 끝내는 쪽은 Agora 를 먼저 떠나고(`terminalPatch` 「Release Agora at terminal intent」) 서버 요청을 이어서 보낸다. 남은 쪽이 바로 보내면 서버에 먼저 닿아 `ended_by_*`(누가 끊었는지)가 바뀔 수 있다. 실기에서 끝내는 쪽 요청은 1초 안에 닿았다(I3: iPhone 종료 → 서버 0.13초).
- Android DROPPED(상대 앱 죽음·망 끊김)는 PR #727 에서 이미 즉시 `end` — 바뀌지 않음.

## 3. 영향 (통화 변경 규정 §3)

| 경로 | 영향 |
|---|---|
| 발신·수신·VoIP/FCM·수락·거절·취소·부재중·busy | 없음 (연결 중 상대 퇴장 분기만) |
| 상대가 종료 버튼으로 끊음(평소) | 결과 같음 — 8초 뒤 확인 요청은 idempotent |
| 상대 앱이 닫히며 서버 종료 못 함 | **바뀜** — 약 8초 뒤 서버 종료 (지금: 최대 약 2분 정리, W1 이전: 무기한) |
| iPhone 영상 받은 쪽, 상대 사라짐 | **바뀜** — 약 8초 뒤 서버 종료 (지금 약 2분 반) |
| 통화 기록 | 상대 앱이 죽은 통화의 종료 주체가 남은 쪽으로 기록됨(지금은 `heartbeat_timeout`) · 통화 시간이 실제와 가까워짐 |
| 서버 종료 시 상대 기기로 가는 끊기 신호·푸시 | 이미 끝난(죽은) 상대 기기로 1회 — 그 기기는 정리 상태라 무시 |
| 통화 화면 밖 표면 | 없음 |

구 바이너리: 기존 설치본은 그대로(웹 W1 로 약 2분 정리). 새 빌드(Android 93 · iOS 73) 설치본부터 적용. 서버·웹 무변경.
회귀 위험: 끝내는 쪽 서버 요청이 8초 넘게 늦으면 종료 주체 기록이 남은 쪽으로 바뀜(결과·시간은 같음).
롤백: 이 커밋 되돌림 + 이전 빌드.

## 4. 검증

코드: `lib/call/__tests__/call-peer-left-server-end-confirm-contract.test.ts` 3건(구조 확인 — 수정 전 2건 실패 재현) · Android 단위 시험 전체 237/237 · iOS 시뮬레이터 빌드 PASS · vitest lib/call·lib/community-messenger 4885/4885 · typecheck:test · eslint · verify:call-authority-contract·call-surface-cta-ssot·call-v4-structure-lock·call-messenger-restore-hard-lock·native-video-runtime-contract PASS.
실기(병합·빌드 뒤, 기기·계정·진행 중 통화 먼저 확인): I4(iPhone 앱 닫기) → 서버 약 8초 안 종료 · I2(Android 앱 강제 종료, iPhone 영상 받은 쪽) → 서버 약 30초 안 종료 · I1·I3(종료 버튼) → 종료 주체 기록이 끊은 쪽 그대로.

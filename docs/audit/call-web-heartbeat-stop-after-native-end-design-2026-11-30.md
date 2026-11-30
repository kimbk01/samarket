# 설계·수정 — 통화가 끝난 뒤에도 웹 화면이 서버에 생존 신호를 보내 「통화 중」이 남음 (W1) · 2026-11-30

Owner 지시: 「W1부터 수정」(2026-11-30). 근거: `docs/audit/call-one-side-end-matrix-2026-11-30.md` 실기 I4.
통화 변경 규정: 웹 통화 코드 변경 — 단독 PR, **자동 병합 등록 안 함**, Owner 승인 뒤 병합. 네이티브·서버 무변경.

## 1. 결함 (실기 증거)

11-30 15:55 PHT Xiaomi(zxzx11, 1.2.8 (92)) → iPhone 13 mini(BK, 1.2.9 (72)) 영상, 통화 중 iPhone 앱을 위로 밀어 닫음:
- Xiaomi 기기 쪽 통화 15:55:34 종료, 기기 생존 신호 `active_heartbeat_stop reason=ending`.
- 그런데 앱 웹 화면 감시가 계속: logcat `NativeCallService … methodName: heartbeat` 15:55:39·49·…·16:56:39 (10초 간격), 운영 DB `caller_last_heartbeat_at` 15:56:39 까지 갱신.
- 서버는 한쪽 신호라도 살아 있으면 끝내지 않음(`call-active-presence.ts:129`) → 「통화 중」 유지. 15:57:09 Xiaomi 앱을 꺼야 멈춤 → 16:00:28 정리. 앱을 안 끄면 무기한 → 두 사람 모두 새 통화가 「통화 중」으로 막힘.

원인 코드: `lib/call/native/call-heartbeat-watchdog.ts` `startCallHeartbeatWatchdog` 의 10초 ping 이 기기 쪽 통화가 아직 있는지 확인하지 않고 `patchCallSessionHeartbeat`(서버) 를 보낸다. 웹 통화 상태가 기기 종료를 전달받지 못하면(상대 정상 퇴장 등) 멈출 계기가 없다. 35초 시간 초과 분기에는 기기 확인이 있으나 ping 이 계속되면 시간 초과가 오지 않는다.

## 2. 수정 (웹 1파일)

- 앱(네이티브 통화 판단 함수가 있는 설치본)에서는 10초마다 `probeNativeActiveCallId()`(이미 있는 3상태 조회)로 기기가 이 통화를 갖고 있는지 확인.
- 「없음」 또는 「다른 통화」가 **연속 2번**(약 20초)이면 감시를 멈추고 서버 신호를 보내지 않는다. 1번은 시작·전환 순간 엇갈림일 수 있어 세기만 하고 보낸다. 다시 「있음」이면 세기 초기화.
- 조회 실패(`unknown`)·웹(브라우저)·판단 함수 없는 구 바이너리 → 확인하지 않음(기존 동작 그대로).

통화가 살아 있는 동안의 서버 생존 신호는 기기 쪽 `NativeActiveCallHeartbeatOwner`(Android·iOS, 10초, 09-21 `b5fa7c7dc` 이후 모든 설치본)가 계속 보낸다 — 웹 감시가 멈춰도 살아 있는 통화가 서버에서 끊기지 않는다.

## 3. 영향 (통화 변경 규정 §3)

| 경로 | 영향 |
|---|---|
| 발신·세션 생성·VoIP/FCM·수신 화면·수락·거절·취소·부재중 | 없음 |
| 연결 중 살아 있는 통화 | 없음 — 기기가 「있음」 응답, 기기 생존 신호 유지 |
| 기기 쪽 통화가 끝났는데 웹이 모르는 경우 | **바뀜** — 약 20초 뒤 웹 서버 신호 중단 → 서버가 양쪽 신호 끊김 정리(90초+2분 주기)로 종료 |
| 웹 브라우저 통화(데스크톱) | 없음 |
| 구 바이너리(판단 함수 없음, Android 24 미만·iOS 20 미만) | 없음 |
| 통화 화면 밖 표면·통화 기록 | 없음 |

구 바이너리 호환: 웹 배포 즉시 현재 설치본(Android 89·92, iOS 68~72 등) 모두 적용. 네이티브 빌드 불필요.
회귀 위험: 기기 조회가 살아 있는 통화를 「없음」으로 2번 잘못 답하면 웹 신호만 멈춤 — 기기 생존 신호가 있어 서버 종료는 없음. 남는 한계: 이 수정은 서버를 「즉시」 끝내지 않는다(정리까지 약 2~3분). 즉시 종료는 W2(남은 쪽이 서버에 end)에서.
롤백: 이 커밋 되돌림(웹 배포 1회).

## 4. 검증

코드: `lib/call/native/__tests__/call-heartbeat-watchdog-native-owner.test.ts` 6건 — 수정 전 코드에서 핵심 2건 실패(「없음」 2번 뒤에도 계속 보냄·다른 통화) 확인, 수정 후 6/6. `vitest lib/call lib/community-messenger` 4882/4882 · `typecheck:build`·`typecheck:test` · eslint · verify:call-authority-contract·call-surface-cta-ssot·call-v4-structure-lock·call-messenger-restore-hard-lock PASS.
실기(병합·운영 반영 뒤, 기기·계정·진행 중 통화 먼저 확인): I4 재현 — 통화 중 iPhone 앱 닫기 → Android logcat 에 웹 `heartbeat` 가 약 20초 안에 멈추고 서버가 3분 안에 `heartbeat_timeout` 정리. 살아 있는 통화 2분 유지 시 끊기지 않음.

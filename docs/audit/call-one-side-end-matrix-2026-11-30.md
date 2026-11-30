# 「한쪽이 끊으면 다른 쪽도 끊긴다」 조합별 확인 · 2026-11-30

Owner: 「어떤 통화가 되든 한쪽에서 끊으면 끊기는 게 기본 … 아이폰의 결함도 안 보고, 추측으로 하지 말라」.
판정 등급: **코드** = 코드로 확인(실기 아님) · **운영** = 운영 DB 기록 · **실기** = 기기로 직접 확인. 실기 0건 — 전부 확인 못 함 상태.

## 연결된 뒤 (음성·영상 공통, 다른 칸만 표시)

| 상대가 | 남은 쪽 Android (운영 1.2.8 (89)) | 남은 쪽 Android (PR #727, 92) | 남은 쪽 iPhone (1.2.9) |
|---|---|---|---|
| 종료 버튼 | 끝남 — Agora 정상 퇴장 + 종료 푸시 + 10초 생존 확인 (코드) | 같음 | 끝남 — Agora 정상 퇴장 + 10초 생존 확인, CallKit 닫힘 (코드) |
| 앱이 죽음(강제 종료·설치·메모리) | **끝나지 않음** (코드 + 운영 11-30 bd8b07e9 약 14분) | 끝남 — Agora 끊김 판정 시 종료·서버 end (코드) | 끝남 (코드). **영상 받은 쪽은 서버에 종료를 안 보냄** → 서버는 양쪽 신호 끊김 정리(약 90초+2분)까지 「통화 중」 |
| 인터넷 30초 넘게 끊김 | **끝나지 않음** (코드) | 끝남 (코드) | 위와 같음 |
| 시스템 화면·알림·PiP 종료 | 버튼과 같음 (코드) | 같음 | 버튼과 같음 (코드, 상대 iPhone CallKit 종료 쪽 동작은 확인 못 함) |

Android 받은 쪽 수락 뒤 기기 실패: 운영 89 는 서버에 「거절」을 보내 서버가 거부 → 「통화 중」으로 남음 (코드: `service.ts` reject 는 ringing 만). PR #727 에서 「종료」로 고침.

## 연결 전

| 상황 | Android | iPhone |
|---|---|---|
| 벨 중 상대 취소 | 종료 푸시, 못 받으면 30초 부재중 타이머 (코드) | 취소 VoIP 로 즉시 (코드) |
| 상대 거절(이쪽이 건 쪽) | 종료 푸시·웹 조회·웹 죽으면 기기 조회 (코드) | 거절 VoIP + 1초 조회 (코드) |
| 무응답(이쪽이 건 쪽) | 상대 30초 부재중·서버 정리 (코드) | 영상 45초 기기 타이머 (코드) · **음성은 기기 상한 없음, 35초 뒤 조회 멈춤 → 상대가 부재중을 못 보내면 iPhone 화면이 안 끝날 수 있음** (코드. 운영: iPhone 음성 무응답 31건 서버 종료 최대 32초 — 화면 종료는 기록 없음, 확인 못 함) |

## 남은 결함 (수정 전)

1. Android: 상대 앱 죽음·인터넷 끊김 → 안 끝남 — PR #727 (병합 대기, 실기 전)
2. Android: 받은 쪽 수락 뒤 실패 → 서버에 남음 — PR #727
3. iPhone 영상 받은 쪽: 상대가 사라져 끝날 때 서버 종료 안 보냄 (`Video/NativeVideoIncomingCallCoordinator.swift:360` → `:315` serverAction nil)
4. iPhone 음성 건 쪽 무응답: 기기 상한 없음 (`NativeVoiceCallApi.swift:524-528`) — 실기로 확인 필요
5. iPhone 앱 자체가 통화 중 죽을 때: 앱 처리 없음(`AppDelegate.swift:107`), 상대 쪽은 1번 수정으로 끝남 — 실기 확인 필요

이전 iPhone 결함(같은 날 감사): 「다시 시도」 화면(PR #726 반영, 스토어 출시 전) · 영상 받기 「연결 중」 글자 숨김 · 음성 연결 순간 글자 튐 · 건 쪽 연결 순간 소리 경로 초기화 — 수정 안 됨.

## 실기 결과 1 — Android↔Android (Owner 「진행」 2026-11-30 · 15:35~15:44 PHT)

조건: Xiaomi 24076RP19G = zxzx11, 1.2.8 (92) 디버그(main `1cd02bd`, PR #727 포함 — 설치본 dex 에서 `agora_remote_user_offline_dropped` 확인) · Samsung SM-M156S = q테스트1, 1.2.8 (89) 스토어판(수정 전, 서명이 달라 92 설치 불가) · 시작 전 두 계정 진행 중 통화 0 확인 · 판정 = 화면(`mCurrentFocus`) + logcat + 운영 DB.

| # | 종류 | 건 쪽 → 받는 쪽 | 끊는 방법 | 남은 쪽 결과 | 운영 DB |
|---|---|---|---|---|---|
| T1 | 영상 | Xiaomi → Samsung | Samsung 앱 강제 종료 15:36:09 | Xiaomi 23초 뒤 DROPPED → `action=end` → 화면 닫힘 15:36:33 | 0fee5afa ended_by_caller 15:36:32 |
| T2 | 영상 | Samsung → Xiaomi | Samsung 강제 종료 15:37:27 | Xiaomi(받은 쪽) 23초 뒤 `action=end` (예전 reject 아님) | 1d09888a ended_by_callee 15:37:49 |
| T3 | 영상 | Xiaomi → Samsung | Samsung 종료 버튼 15:39:18 | Xiaomi 1초 안 QUIT → 닫힘 | 950ca1f6 ended 15:39:18 |
| T4 | 영상 | Samsung → Xiaomi | Xiaomi 종료 버튼 15:40:26 | Samsung(89) 1초 안 QUIT → 닫힘 | d507bfc0 ended 15:40:26 |
| V1 | 음성 | Xiaomi → Samsung | Samsung 강제 종료 15:41:11 | Xiaomi 23초 뒤 DROPPED → `action=end` → 닫힘 | e5cc9156 ended_by_caller 15:41:33 |
| V2 | 음성 | Samsung → Xiaomi | Samsung 강제 종료 15:42:25 | Xiaomi(받은 쪽) 23초 뒤 `action=end` → 닫힘 | 036cfc08 ended_by_callee 15:42:48 |
| V3 | 음성 | Xiaomi → Samsung | Samsung 종료 버튼 15:43:51 | Xiaomi 1초 안 QUIT → 닫힘 | 3eef6a26 ended |
| V4 | 음성 | Samsung → Xiaomi | Xiaomi 종료 버튼 15:44:33 | Samsung(89) 1초 안 QUIT → 닫힘 | 8f921122 ended |

8건 모두 남은 쪽 통화가 끝나고 서버도 종료(15:44 이후 열린 통화 0). 앱 강제 종료 뒤 종료까지 약 23초 = Agora 끊김 판정 시간(실측).
참고(이번 범위 아님): T3·T4 에서 영상 통화 버튼은 5초 뒤 숨겨져 첫 탭은 버튼 표시만 함(설계 동작). V3 에서 Xiaomi 발신 누름~세션 생성 약 23초 차이, Samsung 재실행 직후 「DIBAY 연결이 잠시 원활하지 않아요」 안내 — 원인 확인 못 함.
앱 실행: Samsung 5 · Xiaomi 1 · iPhone 1(14:57) = 7.

## 실기 결과 2 — Android(Xiaomi 92) ↔ iPhone 13 mini(BK, 1.2.9 (72) = main 081cf41) · Owner 손 조작

| # | 종류 | 건 쪽 → 받는 쪽 | 끊는 방법 | 남은 쪽 결과 | 운영 DB |
|---|---|---|---|---|---|
| I1 | 영상 | Xiaomi → iPhone | Xiaomi 종료 버튼 15:48:34 | iPhone 통화 화면 바로 닫힘 (Owner 눈 확인) | d4a4a5d0 ended_by_caller 15:48:35 |
| I2 | 영상 | Xiaomi → iPhone | Xiaomi 앱 강제 종료 15:49:43 | iPhone 약 20초 뒤 닫힘 (Owner 눈 확인), iPhone 신호 15:50:05 에 멈춤 | 41ff2cc1 **15:50:27 에도 active** — iPhone 영상 받은 쪽이 서버 종료를 안 보냄(결함 3 실기 확인). 서버 정리 15:52:28 `heartbeat_timeout` (ended_at 15:50:05) — iPhone 종료 뒤 약 2분 23초 동안 「통화 중」 |
| I4 | 영상 | Xiaomi → iPhone | iPhone 앱 위로 밀어 닫기 (~15:55:34) | Xiaomi 즉시 닫힘 — iPhone 이 Agora **정상 퇴장(QUIT)** 을 보냄 → Xiaomi 는 「상대가 서버에 알렸다」고 보고 서버에 안 보냄 | ec58bfb0 **active 유지**. 게다가 Xiaomi 웹 화면 감시(`lib/call/native/call-heartbeat-watchdog.ts` ping)가 통화가 끝난 뒤에도 10초마다 서버 생존 신호(15:55:39~15:56:39 logcat `NativeCallService heartbeat`, DB caller_last_heartbeat 15:56:39) → 서버는 끝내지 않음. 15:57:09 Xiaomi 앱 종료로 신호 중단 → 서버 정리 16:00:28 `heartbeat_timeout`(ended_at 15:56:59). 앱을 안 껐으면 계속 「통화 중」 |
| I3 | 영상 | Xiaomi → iPhone | iPhone 종료 버튼 (서버 15:54:38.138) | Xiaomi 0.13초 뒤 종료 푸시(FCM call_ended)로 닫힘 15:54:38.267 | 1724a872 ended_by_callee |

### 실기로 드러난 결함 (16:00 기준) — 수정 설계 (Owner 승인 전 구현하지 않음)

| # | 결함 | 증거 | 수정 | 층·반영 |
|---|---|---|---|---|
| W1 | 통화가 끝난 뒤에도 앱 웹 화면이 10초마다 서버에 생존 신호 → 서버가 「통화 중」을 무기한 유지(상대·나 둘 다 다른 통화가 막힘) | I4 logcat·DB, 15:55:34~15:57:09 | 웹 감시(`call-heartbeat-watchdog.ts`)는 앱에서 네이티브가 이 통화를 더 이상 갖고 있지 않으면(`nativeCallService.getActiveCallId() !== callId`) 서버 신호를 보내지 않고 멈춘다 | 웹 — 배포 즉시 모든 설치본 적용 |
| W2 | 상대가 「정상 퇴장(QUIT)」으로 나가면 남은 쪽은 서버에 아무것도 안 보냄 — 상대 앱이 닫히며 QUIT 만 보내고 서버 종료를 못 한 경우 서버에 남음 | I4 (iPhone 앱 닫기 = QUIT, 서버 종료 없음) | 남은 쪽도 QUIT 받으면 서버에 `end` 를 보낸다(이미 끝났으면 서버가 같은 결과로 응답 — `isIdempotentCallSessionPatch`) | Android·iOS 네이티브 — 새 빌드 |
| W3 | iPhone 영상 받은 쪽은 상대가 사라져 끝날 때 서버에 종료를 안 보냄 → 약 2분 반 「통화 중」 | I2 | 연결 중 상대 이탈이면 서버 `end` (음성 받은 쪽과 같은 규칙) | iOS — 새 빌드 |

**W1 반영·실기 (PR #730 · 병합 16:21:03 · 운영 web-version 67d0251 16:23:05 확인)**
- 16:24 1차 시도 무효: Xiaomi 웹 화면이 배포 전에 열려 이전 배포 파일(`435f0bde…js`, 운영 404)로 동작 → 웹 신호 계속(수정 전과 같음). 앱 재시작(16:26) 뒤 수정 파일(`ff34b5f3…js`, `native_not_owner` 포함) 로드 확인.
- 16:29:58 Xiaomi(92 release, zxzx11) → iPhone 13 mini(BK, 72) 영상, 통화 중 iPhone 앱 위로 밀어 닫기 → Xiaomi 16:30:36 기기 쪽 종료(QUIT) → 웹 신호 16:30:44 1회 더 → **16:30:54 `call_heartbeat_watchdog_stop`**, 이후 신호 없음 → 서버 **16:32:28 `heartbeat_timeout`** 정리(ended_at 16:30:44). 수정 전: 앱을 끌 때까지 무기한.
- 남은 한계: 서버 종료까지 약 2분(정리 주기). 즉시 종료는 W2.
- 앱 실행 누계: Samsung 5 · Xiaomi 3 · iPhone 1(명령) = 9.

순서(통화 규정 §4 한 번에 한 원인): W1(웹, 단독 PR) → 실기 → W2·W3(네이티브) 설계 상세·실기. 남은 실기(음성·iPhone 발신)는 수정 뒤 같은 행렬로 다시 한다.

## 실기 행렬 (Owner 승인 필요 — 앱 실행 상한 10 초과)

시험 전 매번: 기기·계정·진행 중 통화를 운영 DB 로 확인해 Owner 에게 보임. 시험폰만 사용(Samsung q테스트1 · Xiaomi zxzx11 · iPhone 은 Owner 지정 기기).
음성·영상 각각: ① 건 쪽 종료 버튼 ② 받은 쪽 종료 버튼 ③ 건 쪽 앱 강제 종료 ④ 받은 쪽 앱 강제 종료 — Android↔Android, Android↔iPhone 두 짝 = 16회 + iPhone 음성 무응답 1회. 앱 실행 약 20회(예상 운영 Supabase 약 3,900건).

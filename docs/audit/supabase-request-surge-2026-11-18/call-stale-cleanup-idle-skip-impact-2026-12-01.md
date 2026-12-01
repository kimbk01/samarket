# 통화 정리 예약 작업 — 진행 통화가 없으면 1번만 확인 · 통화 영향 분석 (2026-12-01 PHT)

- 지시: Owner 「진행」(2026-12-01 08:0x) — `scaling-audit-2026-12-01.md` 남은 항목 「통화 정리 예약 작업」.
- **분석만 했다.** 코드·운영 DB 변경 없음. 통화 변경 규정 3번: 이 문서 → Owner 승인 → 통화만 단독 PR.
- 코드 기준 `origin/main` (12-01 08:0x).

## 1. 실측 (11-30 하루 PHT · Vercel 외부 호출)

`/api/community-messenger/calls/sessions/stale-cleanup` — `vercel.json` 2분마다(하루 720번) · Supabase **2,375건**

| 호출 | 하루 | 1번 실행당 |
|---|---:|---:|
| `community_messenger_call_sessions` 읽기 (진행 `active` 1번 + 울림 `ringing` 1번) | 1,448 | 2.0 |
| `admin_messenger_call_sound_settings` 읽기 (울림 제한 시간 정책 — 인스턴스 캐시가 거의 안 맞음) | 710 | 1.0 |
| 실제 정리(통화 끝내기·상대 알림·방 갱신 등) | 약 150 | 실제 정리할 통화가 있을 때만 |
| 계수기 저장 | 33 | — |

- 실제로 끝낼 통화가 있었던 실행은 하루 몇 번뿐. 나머지 700번 넘게는 「없음」을 확인하려고 3번씩 부른다.

## 2. 바꾸는 것

| 항목 | 내용 |
|---|---|
| 파일·함수 | `app/api/community-messenger/calls/sessions/stale-cleanup/route.ts` (`runStaleCleanup`) 만. 새 작은 함수 1개(같은 파일 또는 `lib/community-messenger/call-stale-cleanup-precheck.ts`) |
| 동작 | 먼저 `call_sessions` 에서 `status in ('active','ringing')` 를 **1행만** 읽는다. 0행이면 두 정리(CUT1 진행·CUT2 울림)를 **건너뛴다** — 정책 읽기도 안 함. 1행 이상이거나 **읽기 오류면 지금과 똑같이** 두 정리를 실행한다 |
| 바뀌지 않는 것 | 정리 판정(`canEndActiveCallForPresenceStale`·`isStaleRingingRow`)·끝내는 방법(`updateCommunityMessengerCallSession`)·상대 알림·부재중 처리·예약 주기(2분) 전부 그대로 |
| 응답 | 건너뛴 실행은 `{ ok, ended: 0, missed: 0, ringTimeoutSeconds: null, skipped: "no_live_sessions" }` — 응답을 읽는 곳 없음(코드 검색: 시험만 경로 존재 확인) |

## 3. 통화 영향 (규정 3번 항목)

| 항목 | 내용 |
|---|---|
| 영향받는 경로 | 울림 제한 시간 지난 통화 → 부재중(CUT2) · 양쪽 생존 신호 끊긴 진행 통화 → 종료(CUT1). **둘 다 「정리할 행이 있을 때」만 일이 있다** — 0행이면 지금도 아무것도 안 한다. 발신 시작·세션 생성·VoIP/FCM 발송·CallKit/Android 수신 화면·취소/거절/종료·상태 폴링·통화 기록·팝업은 이 작업을 거치지 않는다 |
| 같은 확인 시점 | 미리 읽기와 본 정리 사이(수십 ms)에 새 통화가 생기면 그 통화는 이번 실행에서 정리 대상이 아니다(울림 제한 시간이 안 지남) → 다음 2분 실행이 본다. 지금도 같다 |
| 설치된 구 바이너리 | 서버만 바뀜 — 앱 버전 무관(12-01 조회: Android 1.2.7~1.2.9, iOS 1.2~1.3.0 모두 같은 서버 응답) |
| 회귀 위험 | ① 미리 읽기 조건이 정리 조건보다 좁으면 정리할 통화를 건너뜀 → **정리 두 함수의 조회 조건(`status = active`, `status = ringing`)과 같은 두 값만** 본다 · 오류면 건너뛰지 않음 ② 응답 모양이 바뀌어 감시가 깨짐 → 응답을 읽는 곳 없음(위) |
| 롤백 | Vercel Instant Rollback(재빌드 없음) · DB 변경 없음 |
| 효과(추정) | 하루 약 2,375 → 약 900 (**약 −1,450**). 앞 보고의 「−1,650」은 실제 정리 호출을 빼지 않은 계산이라 고친다 |

## 4. 검증 (구현 뒤)

- 시험: 0행 → 두 정리 안 부름 · 1행(active 또는 ringing) → 둘 다 부름 · 미리 읽기 오류 → 둘 다 부름 · 응답 모양.
- 실기기(통화 규정 5번 중 이 작업에 닿는 2가지): ① Android → iPhone 음성 발신 후 **받지 않고 둠** → 울림 제한 시간 뒤 부재중으로 끝남(서버 `ended_reason`·시각 대조) ② 연결된 통화에서 한쪽 앱을 강제 종료 → 생존 신호 끊김 뒤 서버가 종료(`heartbeat_timeout` 등). 나머지 행렬(발신·수신·거절·취소·busy·재발신)은 이 작업을 거치지 않으므로 1회 확인만.
- 운영: 반영 다음 날 이 경로 Supabase 호출 수(Vercel) · 부재중·자동 종료 건수가 전날과 같은 비율인지.

## 5. 확인 못 한 것

- 울림 정책 캐시가 인스턴스마다 거의 안 맞는 이유(정책 읽기 710건) — 이번에는 0행일 때 읽지 않는 것으로 피한다. 캐시 자체는 범위 밖.

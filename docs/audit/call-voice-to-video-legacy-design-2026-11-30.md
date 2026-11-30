# 음성 통화 중 영상 전환 — 레거시 앱 방식 설계 (2026-11-30)

- 지시: Owner 2026-11-30 「기존의 레거시 어플의 형태로 해줘야 하는 부분이다」 → 「설계 시작」
- 성격: **설계만.** 구현·DB 적용·빌드·병합 없음. 통화 변경 규정 3번 — 이 문서를 Owner 가 승인한 뒤에만 구현한다.
- 기준 코드: `origin/main` 5a5428650 (2026-11-30 19:14 PHT)
- 레거시 원본: Telegram 공개 소스 — Android `DrKLO/Telegram` 5fc363df (2026-11-29), iOS `TelegramMessenger/Telegram-iOS` 24638bc6 (2026-11-02). 19:38 PHT 에 받음. **소스만 읽었고 Telegram 실기 측정은 안 함.**
- 앞 조사: `docs/audit/android-video-upgrade-supabase-config-empty-2026-11-30.md` (빈 설정값). 이 설계에서는 그 설정값이 **필요 없다** (§4-3).

---

## 1. 지금 상태 (한 줄씩)

| 항목 | 지금 | 근거 |
|---|---|---|
| Android 음성 통화 화면 영상 버튼 | 숨김 | `NativeVoiceCallActivity.java` `bindActions()` 「WP-3 NEW-27 … Hidden until WP-10」 (10-02~) |
| iPhone 음성 통화 화면 영상 버튼 | 있지만 회색·눌리지 않음 | `ios/App/App/Call/NativeVoiceCallViewController.swift:110-113`, `:257-262` 에 연결 없음 |
| 웹(브라우저) 전환 | 꺼짐 | `lib/community-messenger/call-phase0-basics.ts` `CM_CALL_PHASE0_BASICS_ONLY = true` |
| 서버 전환 API | **있음** | `PATCH /api/community-messenger/calls/sessions/{id}` `upgrade_to_video` → `service.ts` `upgradeCommunityMessengerCallSessionToVideo` (1:1·당사자·벨/연결 중·방 정책 `video_call` 확인 후 `call_kind='video'`, 이미 영상이면 그대로 성공) |
| 통화 연결 토큰 | 영상도 보낼 수 있음 | `lib/community-messenger/call-provider/server.ts` `RtcRole.PUBLISHER`, 채널 = 세션 id, 음성·영상 구분 없음 → **토큰 재발급 불필요** |
| 운영 전환 기록 | 0건 | 앞 조사 §4 |
| 기존 기록 | SIDE-02 「음성→영상 전환 버튼 없음 — 의도적 미배선, Owner WP-10/E 승인 전 구현 금지, DEFERRED」 | `docs/audit/messenger-side-defect-ledger-2026-10-23.md:31-45` |

앱의 통화는 Android·iPhone 모두 **앱 안 통화 화면(네이티브)** 이 맡는다 (`lib/community-messenger/call-session-navigation-seed.ts` `android_native_v4`·`ios_native_v4`·`ios_native_v4_video`). 웹 쪽 전환 코드는 브라우저용이라 앱과 무관하다.

---

## 2. 레거시 앱(Telegram)은 어떻게 하나 — 원본 확인 결과

| 장면 | Telegram Android | Telegram iPhone |
|---|---|---|
| 버튼 | 음성 통화 하단 줄 두 번째 「영상 시작」 | 하단 줄 「영상」 |
| 누르면 | 카메라 권한 → **내 카메라 미리보기**(앞/뒤 고르기) → 「영상 공유」 눌러야 보냄 | 카메라 권한 확인 → **미리보기** → 「계속」 눌러야 보냄 |
| 상대에게 묻는가 | **안 묻는다.** 상대 화면에 바로 내 영상이 뜸 | **안 묻는다.** 바로 뜸 |
| 상대 화면 | 내 영상 전체 화면 + (음성으로 시작한 통화면) 처음 1회 「여기를 눌러 카메라 켜기」 말풍선 | 같은 안내 + 알림음 1회(폰 스피커·수화기일 때) |
| 카메라 켜고 끄기 | 양쪽이 **각자 따로** | 각자 따로 |
| 둘 다 끄면 | 음성 통화 화면으로 돌아감 | 음성 화면으로 돌아감 |
| 소리 출력 | 켠 쪽은 스피커로(이어폰·블루투스면 그대로). **받은 쪽은 안 바꿈** | 켠 쪽·받은 쪽 **둘 다** 스피커로(이어폰·블루투스 제외) |
| 근접 센서 | 영상이 켜져 있으면 무시(화면 안 꺼짐) | 확인 못 함 |
| 언제 가능 | 받는 쪽은 연결 뒤. 거는 쪽은 연결 전에도 코드상 가능(실기 확인 못 함) | **연결 뒤에만** |
| 상대가 구버전 | 버튼 **비활성**(숨기지 않음) | 확인 못 함 |
| 서버 알림·푸시 | **없음** — 통화 엔진 안 미디어 상태로만 전달 | 없음 |
| 시스템 통화 화면 | 변경 없음 | CallKit 영상 표시 **통화 중 갱신 안 함** |
| 통화 기록 | 끊을 때 영상 값 항상 거짓(서버 최종 판정은 확인 못 함) | 내가 카메라를 켰으면 영상으로 보냄(서버 최종 판정은 확인 못 함) |

출처 줄 번호: 레거시 조사 원문 — Android `ui/VoIPFragment.java` 2714-2746·2838-2926·625-632·1236-1246, `messenger/voip/VoIPService.java` 1289·1401·3640-3648·3910-3923·5106-5125, `PrivateVideoPreviewDialogNew.java`; iOS `CallControllerNodeV2.swift` 359-433·558-575·625-655, `PrivateCallScreen.swift` 829-905, `PresentationCall.swift` 1581·1622·1887-1892, `CallKitIntegration.swift` 256-328.

**핵심: 「요청 → 상대 수락」 방식이 아니다. 내가 카메라를 켜면 바로 상대에게 보이고, 상대는 원하면 자기 카메라를 켠다.**

지금 저장소에 남아 있는 웹·Android 전환 코드(요청 보내기 → 수락/거절)는 이 방식과 **다르다** → 쓰지 않는다 (§4-3).

---

## 3. DIBAY 에서의 동작 (이 설계로 만들 것)

두 플랫폼이 다른 곳은 **각 플랫폼의 Telegram 동작을 그대로** 따른다 (Owner 에게 묻지 않고 레거시 기준으로 정함).

| 장면 | DIBAY Android | DIBAY iPhone |
|---|---|---|
| 버튼 | 음성 통화 하단 「스피커 · 영상 · 마이크 · 종료」 의 영상 버튼 다시 보이기 (CTA SSOT 음성 S1 순서 그대로) | 지금 회색인 영상 버튼 켜기 |
| 언제 누를 수 있나 | **연결된 뒤에만** (두 플랫폼 공통으로 맞춤 — iOS 레거시 기준. Android 레거시의 「거는 쪽 연결 전」은 실기 근거 없음이라 넣지 않음) | 연결된 뒤에만 |
| 누르면 | ① 카메라 권한(없으면 요청, 거부면 설정 안내·**통화는 음성 그대로**) ② 내 카메라 미리보기(앞/뒤) ③ 「영상 공유」 → 서버 `upgrade_to_video` → 내 영상 송출 | 같음 |
| 서버가 거절(매장 주문·거래 채팅에서 영상 통화 금지 방) | 안내 문구 1줄, 음성 유지 | 같음 |
| 상대 화면 | 묻지 않고 상대 영상이 큰 화면으로. 「눌러서 카메라 켜기」 안내 1회 | 같음 + 알림음 1회는 **넣지 않음**(Owner 결정 필요 §8) |
| 카메라 | 각자 켜고 끄기, 앞/뒤 전환 | 같음 |
| 둘 다 끄면 | 음성 화면 모양으로 돌아감. 서버 통화 종류는 영상 그대로 둠(되돌리기 요청 안 함) | 같음 |
| 소리 | 켠 쪽만 스피커로(이어폰·블루투스면 그대로). 받은 쪽은 그대로 | 켠 쪽·받은 쪽 모두 스피커로(이어폰·블루투스 제외) |
| 근접 센서 | 영상이 하나라도 켜져 있으면 끔, 둘 다 꺼지면 다시 켬 | 해당 없음(지금도 iOS 근접 처리 없음) |
| 상대 앱이 구버전 | 영상 버튼 **비활성**(회색) | 같음 |
| 시스템 통화 표시 | 변경 없음 | CallKit 영상 표시 **바꾸지 않음**(레거시 동일 · `hasVideoBySessionId` 분기 깨짐 위험도 피함) |

---

## 4. 만드는 방법

### 4-1. 같은 통화를 끊지 않고 그 위에서 영상만 켠다
- 음성 화면을 영상 화면으로 **갈아타지 않는다.** 갈아타면 통화 연결을 끊고 다시 붙어야 해서 소리가 끊기고(수백 ms~수 초), 같은 통화 id 라 영상 쪽 연결이 기존 안전장치(Android `NativeCallEngineOwnership.java:59-68` 같은 통화 건너뛰기, iOS `NativeCallAgoraLaneGuard.swift:33-36`)에 막힌다. 음성 정리 함수는 통화 종료용이다(Android `NativeVoiceCallRuntime.cleanup`, iOS 음성 `leave` → 통화 끊김 처리).
- 대신 **지금 음성 통화 엔진에 영상만 더 켠다.** 순서는 이미 검증된 영상 엔진 순서를 그대로 쓴다: 영상 모듈 켜기 → 내 카메라 켜기·미리보기 → 송출 옵션만 바꾸기(다시 접속 없음) → 상대 영상 받기 켜기 → 화면에 붙이기. (Android 영상 엔진 `NativeVideoCallAgoraEngine.java:166, 502-514, 867-898` / iOS 영상 엔진 `Video/NativeVideoCallAgoraEngine.swift:498-541`)
- 웹(브라우저) 구현도 같은 방식이다(같은 연결에 영상 트랙만 추가 — `CommunityMessengerCallClient.tsx` `applyActiveVideoUpgrade`).
- 화면도 Telegram 처럼 **한 화면**: 음성 통화 화면 안에 상대 영상(큰 화면)·내 영상(작은 화면) 자리를 넣는다.

### 4-2. 상대에게 알리는 방법 — 통화 엔진 안 신호
- Telegram 처럼 서버 메시지·푸시를 쓰지 않는다. **상대 영상이 들어오기 시작했다는 통화 엔진 신호**(원격 영상 상태 변경)로 받은 쪽 화면을 바꾼다.
- 단, 지금 음성 엔진은 영상 모듈이 꺼진 채(`disableVideo`·영상 받기 꺼짐) 접속한다. 이 상태에서도 「상대 영상 시작」 신호가 오는지는 **확인 못 함**.
  - **구현 첫 단계에서 실기로 먼저 확인**한다(시제품, 운영 배포 없음).
  - 신호가 오면: 음성 접속 설정은 **그대로** 두고, 신호를 받은 순간에만 영상 받기를 켠다. → 일반 음성 통화 동작 변화 0.
  - 신호가 안 오면: 받은 쪽은 10초마다 보내는 연결 유지 신호(heartbeat)의 응답에서 서버 통화 종류(`video`)를 읽어 영상 받기를 켠다 → **최대 약 10초 늦게** 보임. 음성 접속 설정을 바꿔 즉시 받게 하는 방법은 모든 음성 통화의 소리 출력(스피커/수화기)을 바꿀 위험이 있어 쓰지 않는다.
- 어느 경우든 **서버 통화 종류도 영상으로 기록**한다(켠 쪽이 `upgrade_to_video` 호출). 앱이 다시 열리거나 화면을 다시 그릴 때 기준이 된다.

### 4-3. 쓰지 않는 것
- 남아 있는 「요청 보내기 → 수락/거절」 코드(Android `NativeVoiceCallUpgradeBroadcast`·`NativeVoiceCallUpgradeRealtimeClient`, 웹 수락/거절 버튼)는 Telegram 방식과 달라 **쓰지 않는다.**
- 그래서 Android 빌드의 빈 Supabase 설정값(`dibay_supabase_url`·`dibay_supabase_anon_key`)은 **이 기능에 필요 없다.** 빌드 Mac `local.properties` 는 손대지 않는다.
- 이 남은 코드 정리(삭제)는 이번 설계 범위 밖 — 보고만(§9).

### 4-4. 상대 앱이 구버전일 때 막기
- 지금 설치된 앱(Android 39~95, iOS 21~75)은 영상 받기가 꺼진 음성 엔진이라 **상대가 카메라를 켜도 볼 수 없다.** 그대로 두면 「켰는데 상대는 안 보임」이 된다.
- 그래서 새 앱은 연결 유지 신호(heartbeat)에 「영상 전환 가능」 표시를 실어 보낸다. 같은 방식의 선례가 있다(`nativePresenceCapable`).
- 서버는 이 표시를 세션에 저장하고, heartbeat 응답에 「상대 전환 가능 여부」를 돌려준다. **양쪽 모두 가능할 때만** 영상 버튼이 켜진다(아니면 회색 — Telegram Android 동일).
- 저장할 곳: `community_messenger_call_sessions` 에 칸 2개(건 사람·받은 사람 「영상 전환 가능」) 추가 → **운영 DB 변경, Owner 승인 필요.**
- 운영 긴급 끄기: 서버 설정 하나로 「상대 전환 가능」을 항상 거짓으로 돌려주게 해 둔다 → 웹 배포만으로 모든 앱의 영상 버튼이 회색이 됨(앱 재설치 없이 끄기).

### 4-5. Android 만의 추가 처리
- **포그라운드 서비스 종류**: 음성 통화 서비스는 지금 「전화·마이크」만 선언(`AndroidManifest.xml:197-200`)이고 종류를 적지 않고 시작한다(`NativeVoiceCallService.java:161`). Android 14 이상에서 통화 중 카메라를 쓰려면 「카메라」 종류가 필요하다.
  - 매니페스트에 카메라를 넣고, **시작 호출을 「전화·마이크」로 명시**하도록 바꾼다(그냥 넣으면 모든 음성 통화가 카메라 권한을 요구해 권한 없는 사용자에서 꺼질 수 있음).
  - 영상을 켤 때만 「전화·마이크·카메라」로 다시 시작 호출. 화면이 보일 때만 허용. 실패 대비는 영상 서비스의 기존 방어(`NativeVideoCallService.java:273-290`)와 같게.
- **근접 센서**: 영상이 하나라도 켜지면 멈추고, 둘 다 꺼지면 다시 켠다(`NativeCallProximityOwner` — 지금 음성 전용).
- **엔진 재사용 누수 방지**: 엔진을 다음 통화에 다시 쓰므로, 통화가 끝날 때 영상·카메라를 반드시 끈다(다음 음성 접속의 `disableVideo` 로도 막히지만 종료 시점에 한 번 더).

### 4-6. iPhone 만의 추가 처리
- **오디오**: 통화 오디오 모드는 바꾸지 않고(음성 모드 유지), 스피커로만 돌린다(이어폰·블루투스 제외). 영상이 있는 동안 1초마다 출력을 다시 확인하는 Telegram 동작은 **넣지 않는다**(Owner 결정 필요 §8 — 넣으면 사용자가 수화기로 바꿔도 다시 스피커가 됨).
- **CallKit**: 건드리지 않는다(§3).
- **카메라 권한**: 영상 통화 수락 때의 「거부하면 통화 종료」 처리(`DibayVoiceMicrophonePermission.swift:301-310`)를 쓰지 않고, 전환 전용으로 「거부하면 음성 유지」.
- **통화 상태 관리자**: 인터럽션(전화 옴 등) 뒤 복구 때 기준이 되는 통화 종류(`DibayActiveCallSessionManager`)를 전환 시 갱신.

---

## 5. 단계 (각 단계 끝에 화면이 깨진 상태로 남지 않게)

| 단계 | 내용 | 반영 종류 |
|---|---|---|
| 0. 실기 시제품 | §4-2 「영상 꺼진 음성 엔진에서 상대 영상 시작 신호가 오는가」 Android·iPhone 각각 확인. 작업 브랜치 빌드로만, 운영 반영 없음 | 없음 |
| 1. 서버·DB | 세션 칸 2개 추가(승인 후 운영 적용) · heartbeat 가 「전환 가능」 저장, 응답에 「상대 전환 가능」·통화 종류 · 긴급 끄기 설정 | DB + 웹. **구버전 앱은 응답을 읽지 않으므로 영향 없음** |
| 2. Android 앱 | §3·§4-1·4-2·4-5 + 영상 버튼 다시 보이기 | 네이티브 (새 빌드) |
| 3. iPhone 앱 | §3·§4-1·4-2·4-6 + 영상 버튼 켜기 | 네이티브 (새 빌드) |
| 4. 화면 밖 표면 | 전환된 통화의 PiP(작은 창) 버튼 「마이크·카메라·종료」, Android 진행 중 알림 「영상 통화 중」, iPhone PiP | 네이티브 — CTA SSOT 개정 필요(§7) |

- 1단계는 단독 PR·단독 병합. 2·3단계는 통화만 묶은 PR(다른 기능 섞지 않음).
- 2·3단계 앱은 **두 플랫폼 새 빌드가 모두 깔린 사이에서만** 버튼이 켜진다(§4-4). 한쪽만 먼저 출시돼도 구버전 상대에게는 회색 버튼이라 깨지지 않는다.
- 4단계 전까지: 전환된 통화에서 홈·뒤로 가면 지금 음성 통화와 같은 PiP·알림(마이크·종료)이 나오고 **카메라는 자동으로 멈춘다**(Telegram Android: 화면 밖이면 내 영상 일시정지 — `VoIPFragment.java` 3012-3027). 화면으로 돌아오면 다시 켠다.

---

## 6. 영향받는 경로와 회귀 위험

| 경로 | 바뀌는가 | 위험·대응 |
|---|---|---|
| 발신 시작·세션 생성·VoIP/FCM 발송·수신 화면 | 안 바뀜 | — |
| 음성 통화 접속(엔진 설정) | 0단계 결과가 「신호 옴」이면 안 바뀜 | 「신호 안 옴」이어도 접속 설정은 안 바꾸고 heartbeat 경로 사용 |
| 음성 통화 포그라운드 서비스(Android) | **바뀜**(종류 명시) | 모든 음성 통화에 닿음 → Android 14+ · 카메라 권한 없는 기기에서 음성 발신·수신 필수 확인 |
| heartbeat(10초) | 보내는 값 1개 추가, 응답 읽기 추가 | 요청 수 변화 없음(Supabase 요청 예산 영향 없음). 응답 읽기 실패는 무시하고 통화 유지 |
| 취소·거절·종료·부재중·통화 중 | 안 바뀜 | 전환된 통화의 종료가 정상 종료되는지 행렬에 포함 |
| 통화 기록·채팅 통화 말풍선 | 지금은 **시작 종류 그대로(음성)** | Owner 결정 필요 §8 |
| PiP·진행 중 알림 | 4단계 전까지 음성 그대로 + 카메라 자동 정지 | 화면 밖에서 카메라가 켜진 채 남지 않는지 확인 |
| 구버전 앱 | 영향 없음 | 버튼 회색 처리로 「켰는데 안 보임」 차단 |
| 웹(브라우저) 통화 | 안 바뀜(꺼진 채) | 브라우저 상대는 「전환 가능」을 안 보내므로 버튼 회색 |

### 롤백
- 즉시: 서버 긴급 끄기 설정 → 모든 앱 영상 버튼 회색(웹 배포 1회, 앱 재설치 불필요).
- 서버 코드: 1단계 PR 되돌리기. DB 칸 2개는 남겨도 무해(읽는 곳만 없어짐).
- 앱: 다음 빌드에서 버튼 다시 숨김. 이미 깔린 앱은 긴급 끄기로 막음.

---

## 7. 기존 설계·규정과 부딪히는 곳 (임의로 고르지 않고 보고)

1. **SIDE-02 「Owner WP-10/E 승인 전 구현 금지」** — 이번 Owner 지시로 다시 연다. 이 설계 승인 = SIDE-02 보류 해제로 본다.
2. **CTA SSOT** (`docs/dibay-call-minimized-surface-cta-ssot.md`, HARD LOCK)
   - :43 카메라 끄기/켜기 동작이 「`NativeVideoCallAgoraEngine.setCameraEnabled` 하나」로 고정 → 음성 엔진에서도 같은 함수 규칙을 쓰도록 **SSOT 개정 필요**(4단계).
   - :51 음성 S1 순서 「스피커 · 영상 · 마이크 · 종료」 는 이미 영상 자리를 포함 → 충돌 없음.
   - :51 S2(PiP) 「마이크 · 카메라(영상만) · 종료」, :143 단위 시험 「음성 PiP = 마이크·종료 2개」 → 전환된 통화는 「영상」 으로 보고 3개로 → **SSOT·검사 개정 필요**(4단계).
3. **웹 「음성 1:1만」 설정** — 웹은 이번 범위 밖으로 둔다(앱만). 브라우저 사용자는 전환 불가 그대로.

---

## 8. Owner 결정 필요 (레거시 원본으로 정할 수 없는 것)

| # | 질문 | 레거시 근거 | 결정 전 기본 |
|---|---|---|---|
| 1 | 음성으로 시작해 영상으로 바꾼 통화를 통화 기록·채팅 말풍선에 「음성」 으로 남길지 「영상」 으로 남길지 | Telegram 은 서버가 정하는데 소스로 확인 불가. Android 는 항상 음성 값, iOS 는 카메라 켰으면 영상 값을 보냄 | 지금 그대로 「음성」 |
| 2 | iPhone 받은 쪽 알림음 1회 | Telegram iOS 에 있음(파일 `voip_group_recording_started.mp3` — 같은 소리 파일 없음, 새 소리 필요) | 넣지 않음 |
| 3 | iPhone 영상 중 1초마다 스피커로 되돌리기 | Telegram iOS 에 있음 | 넣지 않음(사용자 선택 존중) |

---

## 9. 실기기 확인 항목 (통화 변경 규정 5번 + 이번 기능)

매 시험: Production SHA, 설치 버전(`user_devices.app_version`), 누른 시각·영상 보인 시각·종료 시각(PHT), 운영 DB 세션 `call_kind`·heartbeat 시각 대조. 앱 처음 실행 횟수는 상한 10회 안에서 세어 보고.

**기본 행렬(회귀)** — Android↔iPhone 음성·영상 발신·수신, 거절, 벨 중 취소, 취소 후 늦은 푸시(다시 안 울림), 통화 중(busy), 무응답, 정상 종료 후 즉시 재발신. 특히 **Android 14 이상 · 카메라 권한 없는 기기에서 음성 통화** 발신·수신.

**전환 행렬**
| # | 상황 | 확인 |
|---|---|---|
| T1 | Android 발신 음성 연결 → Android 가 영상 켬 | 미리보기 → 공유 → iPhone 에 묻지 않고 영상 표시까지 시간, 소리 끊김 없음, Android 스피커로 |
| T2 | iPhone 발신 음성 연결 → iPhone 이 영상 켬 | 같음 + Android 받은 쪽 소리 출력 그대로 |
| T3 | T1 뒤 iPhone 도 카메라 켬 | 양쪽 영상, iPhone 스피커 |
| T4 | 양쪽 카메라 끔 | 양쪽 음성 화면 모양으로 복귀, 통화 유지 |
| T5 | 미리보기에서 취소 | 음성 유지, 서버 `call_kind` 그대로 음성 |
| T6 | 카메라 권한 거부 | 음성 유지, 설정 안내 |
| T7 | 영상 통화 금지 방(매장 주문 채팅 등)에서 켬 | 안내 문구, 음성 유지 |
| T8 | 상대가 구버전 앱 | 영상 버튼 회색 |
| T9 | 전환 뒤 각 쪽에서 종료 | 양쪽 정상 종료, 다시 울림 없음, 화면·알림·카메라 잔류 0 |
| T10 | 전환 뒤 홈·뒤로(4단계 전) | 카메라 자동 정지, 돌아오면 재개, 통화 유지 |
| T11 | 블루투스·유선 이어폰 연결 중 전환 | 출력 그대로 |
| T12 | Android 근접 센서 | 영상 중 귀에 대도 화면 안 꺼짐, 둘 다 끄면 다시 동작 |
| T13 | 서버 긴급 끄기 켬 | 진행 중이 아닌 새 통화에서 버튼 회색 |
| T14 | 벨 울리는 중 | 영상 버튼 누를 수 없음 |

---

## 11. 0단계 실기 시제품 결과 (Owner 「설계대로 진행」 2026-11-30)

- 시제품: 브랜치 `probe/voice-video-signal` a5c181a95 (로컬만, 푸시·병합 안 함). 음성 엔진에 원격 영상 신호 기록만 추가 + 시험용 스위치(`adb shell setprop debug.dibay.vv_probe send`)로 연결 5초 뒤 내 카메라 송출. 기준 main 5a5428650. release 서명, 버전 이름 `1.2.9-probe`(번호 95 그대로).
- 기기: Xiaomi 24076RP19G(Android 16) = zxzx11 **보낸 쪽·발신**, Samsung SM-M156S(Android 16) = q테스트1 **받은 쪽·수신**. 시작 전 운영 DB 로 계정·진행 중 통화 0건 확인.
- 통화: 세션 `227add37-8e3f-4648-a696-ef49201f32f0` 음성, 생성 19:58:40·수락 19:58:49·종료 19:59:26 PHT(`ended_by_caller`, 정상 종료, 남은 통화 0건).

| 시각 (PHT) | 기기 | 기록 |
|---|---|---|
| 19:58:55.127 | Xiaomi(보냄) | 영상 모듈·카메라·송출 켬 — 모두 성공(반환 0) |
| 19:58:55.687 | Samsung(받음, **음성 설정 그대로 — 영상 꺼짐·영상 받기 꺼짐**) | 「상대 영상 켜짐」(`onUserEnableVideo true`·`onUserEnableLocalVideo true`·`onUserMuteVideo false`) |

판정:
- **Android 받은 쪽 신호 도착: 확인됨** — 음성 설정을 바꾸지 않은 엔진에서 상대가 카메라를 켠 지 **0.56초** 뒤 신호가 옴. → §4-2 「신호 오면」 경로 채택: **일반 음성 통화 접속 설정은 그대로**, 신호를 받은 순간에만 영상 받기를 켠다. heartbeat 10초 경로는 보조(앱 복귀·재연결 때 맞추기)로만.
- 단, 오는 신호는 `onRemoteVideoStateChanged` 가 **아니라** `onUserEnableVideo`/`onUserEnableLocalVideo`/`onUserMuteVideo` 다(영상 모듈이 꺼져 있으면 영상 상태 콜백은 안 옴). 구현은 이 콜백으로 받는다.
- 보낸 쪽 영상 모듈을 켜도 소리 출력 변경 기록(`audio_route_changed`)이 없었다 → 영상 모듈만으로 스피커로 바뀌지 않음(스피커 전환은 §3 대로 따로 한다).
- 신호를 받은 뒤 실제 영상 화면이 나오는지(영상 받기 켠 뒤 화면 그리기): **이번에 확인 못 함** — 시험 스위치가 영상 상태 콜백에 걸려 있어 동작하지 않았다. 2단계 실기 T1 에서 확인.
- **iPhone: 확인 못 함 · 시험 중 작업자가 수신을 깨뜨림(중단)**
  - 20:12 PHT iPhone 13 mini(BK @hoon88, 1.3.0 (75) 개발용, 같은 날 17:15 까지 수신 정상)에 시제품 개발용 빌드(a5c181a95)를 덮어 설치하고 `devicectl … --console --terminate-existing` 로 실행.
  - Xiaomi 에서 건 통화 2건(`363e8408` 20:14·`18f3ef06` 20:17) — 서버 VoIP 발송 200(sandbox, 같은 토큰 97c1df43)인데 iPhone 앱에 푸시 도착 기록 없음 → 둘 다 부재중. **첫 실패 뒤 재시도한 것도 작업자 잘못.** 원인 미확정(바뀐 것 = 시제품 빌드 + 실행 방법).
  - 20:18 깨끗한 260554e 75 개발용 빌드로 되돌림(원래 설치 파일은 Mac 에 없어 같은 코드로 새로 빌드). Owner 승인 받아 확인 통화 1회 `0ab90b42` 20:19:48 → 20:19:56 수락·20:20:17 정상 종료 = **수신 복구 확인**.
- **iPhone 받은 쪽 신호 도착: 확인됨** (Owner 「실험폰으로 해도 되는 부분」 → iPhonebk 14 Pro Max·iOS 26.7.3·김봉기 09003red, 시험폰 사용 Owner 승인)
  - 시제품 개발용 빌드 설치 20:28:49, Owner 가 아이콘으로 앱 열기 20:29:45, 로그는 케이블(idevicesyslog)로만 받음 — 특수 실행 없음.
  - Samsung(q테스트1, 시제품·보냄) → iPhonebk(받음, **음성 설정 그대로**) 음성 통화 `bdbd4740-4b60-4d86-a34b-81c835d303b3`: 생성 20:32:36·수락 20:32:46·종료 20:33:14 PHT(`ended_by_caller`, 정상).
  - Samsung 카메라 송출 20:32:52.683 → iPhone `didVideoEnabled true`·`didVideoMuted false` 20:32:52.709 (기기 시계 차이 포함, 사실상 즉시). Android 와 같게 `remoteVideoStateChanged` 는 안 옴 → iOS 구현도 이 두 신호로 받는다.
  - 이 통화는 iPhone 수신(VoIP 푸시 → CallKit) 정상 — 13 mini 때 실패는 시제품 코드가 아니라 실행 방법(devicectl --console) 쪽으로 좁혀짐(원인 확정은 아님).
- 정리 20:33:46: Xiaomi·Samsung 공식 1.2.9 (95) 재설치·시험 스위치 끔·Samsung 마이크·카메라 권한 원래대로 끔. iPhonebk 는 원래 1.2.9 (74) 였으나 **빌드 보호 장치가 옛 74 빌드를 막아 1.3.0 (75) 개발용(260554e)으로 되돌림**(Owner 승인). iPhonebk 되돌린 뒤 수신 확인 통화는 안 함 — NOT_PROVEN(같은 빌드로 13 mini 수신은 20:19 확인).
- 작업자 잘못 추가: Xiaomi(zxzx11)에 김봉기 대화방이 없는 것을 확인하지 않고 Xiaomi 앱을 실행해 승인 실행 1회를 낭비.
- 앱 처음 실행 합계 **12회**(Android 10·iPhone 2, 상한 10 → Owner 가 2회 추가 승인 후 1회 더 승인) → 예상 운영 Supabase 요청 약 12 × 195 = 2,340건.

**0단계 결론**: Android·iPhone 모두, 음성 통화 설정을 바꾸지 않은 받는 쪽에 상대 카메라 켜짐 신호가 즉시 온다. → 설계 §4-2 「신호 오면」 경로 확정: 일반 음성 통화 접속 설정 변경 없음, 신호(`onUserEnableVideo`/`didVideoEnabled`·`onUserMuteVideo`/`didVideoMuted`)를 받은 순간에만 영상 받기를 켠다. 신호 뒤 실제 영상 화면 표시는 2·3단계 실기에서 확인.

작업자 잘못(먼저 적음):
- 첫 시제품 빌드에 푸시 설정 파일(`google-services.json`, 저장소 밖 파일)을 넣지 않아 **두 기기에서 앱이 실행 직후 꺼짐**(19:56:31·19:56:33 PHT). 파일을 넣어 다시 빌드·설치(19:57:50) 후 정상.

정리:
- 20:00 PHT 두 기기 모두 공식 1.2.9 (95) APK(`samarket-builds/old-outputs-2026-11-30/DIBAY-1.2.9-95.apk`, Xiaomi 에 18:49 깔렸던 것과 같은 파일)로 되돌림, 시험 스위치 끔. 운영 `user_devices` 20:00:08 두 계정 `1.2.9 (95)` 확인.
- **Samsung 은 원래 1.2.8 (94) 였는데 95 로 올라감**(94 APK 없음, 내리려면 삭제·재로그인 필요라 안 함).
- Samsung 마이크 권한: 시험 위해 켰다가 원래대로 끔(시험 전 꺼져 있었음).
- 앱 처음 실행 6회(19:56·19:57·20:00 각 2회, 상한 10) → 예상 운영 Supabase 요청 약 6 × 195 = 1,170건.

---

## 12. 1단계 반영 결과 (2026-11-30)

- 운영 DB 적용 20:47 PHT (Owner 「DB 적용 승인」): 칸 2개 boolean·not null·기본 false, 7,381행 모두 false, 적용 전 진행 중 통화 0건.
- PR kimbk01/samarket#741 병합 20:55:40 PHT (Owner 「병합」) → 운영 `/api/app/web-version` = **5c6f8f9** 확인 21:00:52 PHT.
- 실기(구버전 앱, 웹만 바뀐 상태 회귀 확인) — Samsung q테스트1 1.2.9 (95) → iPhonebk 김봉기 1.3.0 (75):
  - `7697e60a` 21:02:48 부재중 — 푸시 발송 200(sandbox), Owner 「울렸는데 못 받음」 → 수신 정상, 응답 못 함.
  - `8faaf4bc` 21:04:29 발신 → 21:04:34 수락 → **2분 9초 유지** → 21:06:43 정상 종료(`ended_by_caller`). 통화 중 양쪽 heartbeat 계속 기록(21:06:21·21:06:25 — 조회 시각 21:06:28 기준 3~7초 전), 90초 넘어 끊김 없음. 전환 칸 양쪽 false 그대로(구버전 앱은 값을 안 보냄 — 설계대로).
  - 같은 시각 다른 통화 `9fcfa983`(BK ↔ 김양수, 영상, 20:57 수락, 작업자 시험 아님)도 21:06:50 까지 heartbeat 정상.
  - Samsung 마이크 권한 시험 뒤 원래대로 끔. 앱 실행 1회(Owner 허용 파일 2회 중).
- 판정: 서버 반영 후 구버전 앱 음성 통화 Android→iPhone 수신·유지·종료 **PASS**(위 1건). 영상 통화·iPhone→Android 방향·거절·취소 등 나머지 행렬은 이번에 안 함 — NOT_PROVEN(이번 변경은 연결 뒤 heartbeat 만 바꿈).

## 13. 2단계(Android) 실기 결과 (2026-11-30 21:37~21:46 PHT)

- 빌드: 브랜치 `feat/call-video-upgrade-android`(main 5c6f8f9 기준) release 서명 **1.2.9 (96)**. 독립 재감사 2회 반영 뒤 + 실기 결함 1건 수정 뒤 빌드.
- 기기: Xiaomi 24076RP19G(Android 16) zxzx11 · Samsung SM-M156S(Android 16) q테스트1, 둘 다 96. 운영 서버 5c6f8f9(1단계 반영).
- 통화 `a2ea055e` 21:38:06 Xiaomi→Samsung 음성 · `4487d239` 21:44:46 재시험.

| # | 항목 | 결과 | 근거(시각 PHT·로그·화면) |
|---|---|---|---|
| 전환 가능 | 양쪽 96 → 영상 버튼 켜짐 | PASS | heartbeat `available=true` Xiaomi 21:38:18 · Samsung 21:38:29, 화면 캡처 |
| 일반 음성 회귀 | 연결 때 잘못된 「상대 영상 켜짐」 신호 없음 | PASS | 연결 직후 `remote_camera enabled=false` 만, `remote_mute muted=false` 없음 |
| T5 | 미리보기 열기 → 상대는 음성 화면 그대로 → 취소 | PASS | Samsung 캡처 음성 모양, 취소 뒤 활성 카메라 0, 서버 `call_kind` voice |
| T1 | Xiaomi 영상 공유 → Samsung 묻지 않고 영상 표시 | PASS | 송출 21:39:19.755 → Samsung 첫 화면 21:39:20.983(약 1.2초), 「눌러서 카메라 켜기」 표시, Xiaomi 스피커 켜짐 |
| T3 | Samsung 도 카메라(권한 창 → 이번만 허용) → 양쪽 영상 | PASS(수정 후) | 송출 21:40:00.888 → Xiaomi 첫 화면 21:40:00.820(기기 시계 차) / 재시험 21:45:37 → 0.6초 |
| 결함 | 카메라 권한 창이 뜨면 통화 화면이 작은 띠(Dock)로 줄어듦 | FAIL → 수정 → PASS | 21:39:39 `dock_shown source=user_leave` → 4ace2f692 → 재시험 21:45:12 `user_leave_skipped`, 줄어듦 0건 |
| T10 | 홈 → 작은 창 → 카메라 멈춤, 돌아오면 재개 | PASS | `paused_background reason=pip` 21:40:19 → Samsung `remote_state 0/5` 21:40:20 · 복귀 21:41:52 `resumed_foreground` → Samsung 영상 재개 21:41:53 |
| T4 | 양쪽 끔 → 음성 화면 모양 복귀 | PASS | 21:42:07·09 `local_stopped`, Samsung 캡처 아바타 화면, 양쪽 활성 카메라 0 |
| T9 | 영상 중 종료 → 카메라 정리 | PASS | 양쪽 `video_upgrade_released reason=leave`, 활성 카메라 0, 남은 통화 0 |
| 소리 | 켠 쪽만 스피커, 받은 쪽 그대로 | PASS | Xiaomi·Samsung 각자 켤 때 `speaker_toggle enabled=true headset=false`, 받은 쪽 변화 없음 |

- **설계서 정정(작업자 잘못)**: §3·§6·§8 에 「전환한 통화도 통화 기록은 시작 종류(음성)」라고 적었으나, 운영 DB 통화 기록 `a2ea055e` 은 **video(250초)**, 홈 최근 통화도 「영상 통화」로 표시. 통화 종료 때 세션 종류가 기록에 반영되는 것으로 보임(코드 확인 전). → Owner 결정 §8-1 은 「지금 동작 = 영상으로 남음」 기준으로 다시 묻는다.
- 확인 못 함(NOT_PROVEN): iPhone 상대(3단계 전 — 상대가 iPhone 이면 버튼 회색이어야 함, 미측정) · 이어폰·블루투스(T11) · 근접 센서(T12) · 영상 통화 금지 방(T7) · 서버 긴급 끄기(T13) · Android 14 미만 기기.
- 기기 상태: 두 폰 **1.2.9 (96) 그대로**(95 로 내리기는 Android 가 막음 — 삭제·재로그인 필요). Samsung 카메라·마이크 권한은 원래대로 끔.
- 앱 처음 실행: 이 실기 4회(Owner 허용 파일 7) → 예상 운영 Supabase 약 780건.

## 14. 3단계(iPhone) 실기 결과 (2026-11-30 22:10~22:14 PHT)

- 빌드: 브랜치 `feat/call-video-upgrade-ios` iOS 1.3.0 (76) 개발용(`DibayGitSha` 2b3708eb7), 독립 재감사 1회 반영 뒤. 운영 서버 5c6f8f9.
- 기기: iPhonebk 14 Pro Max(iOS 26.7.3, 김봉기 — Owner 실험폰 승인, iPhone 조작은 Owner) ↔ Samsung SM-M156S(q테스트1, Android 1.2.9 (96)). 로그는 케이블(idevicesyslog)·adb logcat.
- 통화 `d2208646` Samsung→iPhonebk 음성, 수락 22:11:25 · 종료 22:14:10(`ended_by_caller`), 양쪽 전환 가능 칸 true.

| # | 항목 | 결과 | 근거 |
|---|---|---|---|
| 전환 가능 | iPhone·Android 둘 다 버튼 켜짐 | PASS | iPhone `ios_video_upgrade_availability available=true` 22:11:26, Samsung 22:11:37 |
| 일반 음성 회귀 | 연결 때 잘못된 영상 신호 없음 | PASS | iPhone 연결 직후 `remote_camera enabled=false` 만 |
| iPhone → Android | iPhone 미리보기 → 공유 → Samsung 묻지 않고 표시 | PASS | iPhone 송출 22:12:05.016 → Samsung 첫 화면 22:12:05.321(약 0.3초), Samsung 캡처(상대 영상 + 「눌러서 카메라 켜기」) |
| Android → iPhone | Samsung 공유 → iPhone 묻지 않고 받기 | PASS | Samsung 공유 22:12:32 → iPhone `remote_subscribed` 22:12:33.28 · 화면 상태 2(표시) 22:12:33.675. iPhone 화면 모양은 Owner 눈으로 확인(캡처 없음) |
| 권한 창 | Samsung 카메라 권한 창에서 통화 화면 안 줄어듦(2단계 수정) | PASS | 22:12:21 `user_leave_skipped`, `dock_shown` 0건 |
| 홈→복귀 | iPhone 앱 밖 → 카메라 멈춤, active 복귀 → 재개 | PASS | 22:13:19 `paused_background` → Samsung `remote_state 0/5` 22:13:19 · 22:13:27 `resumed_foreground reason=app_active` → Samsung 재개 22:13:28 (이후 2회 더 같은 결과) |
| 양쪽 끔 | 둘 다 끄면 음성 화면 | PASS(로그) | Samsung 22:13:38·iPhone 22:13:49 `local_stopped reason=button`, Samsung 활성 카메라 0 |
| 종료 정리 | 영상 쓴 통화 종료 → 카메라 정리 | PASS | iPhone `ios_video_upgrade_released reason=remote_terminal` 22:14:09, Samsung `video_upgrade_released` |
| 오디오 모드 | 전환 때 오디오 모드 그대로 | PASS(전환 직전 값) | `mode=VoiceChat category=PlayAndRecord outputs=Receiver` — 전환 뒤 모드 값은 미기록(NOT_PROVEN) |
| iPhone 스피커 | 켠 쪽 스피커 전환 | NOT_PROVEN | `speaker_toggle enabled=true result=0` 이지만 `confirmed=false`(직후 조회값) — 실제로 스피커로 들렸는지는 Owner 귀 확인 필요 |

- 설계 충돌(보고): §4-6 「오디오 모드 유지」와 「통화 상태 관리자 통화 종류 갱신」이 부딪힘(재감사) — 갱신하면 인터럽션 뒤 videoChat·스피커 기본으로 바뀌고 웹이 통화 종료로 볼 위험. **구현은 갱신하지 않음(오디오 모드 유지 쪽).** Owner 결정 필요.
- 확인 못 함(NOT_PROVEN): 통화 화면 줄이기(작은 창) 뒤 재개 · 이어폰·블루투스 · 영상 통화 금지 방 · 긴급 끄기 · iPhone↔iPhone · iPhone 잠금 화면에서 받은 통화.
- 기기 상태: iPhonebk 1.3.0 (76) 그대로(빌드 보호 장치가 76 미만 빌드를 막음). Samsung 마이크·카메라 권한 원래대로 끔, 96 그대로.
- 앱 처음 실행: Samsung 1회(허용 범위) + iPhone 1회(Owner 아이콘).

## 15. 4단계(화면 밖 표면 — 작은 창) 구현 (Owner 「4단계 시작」 2026-11-30)

레거시 원본(Telegram)을 다시 확인해 정한 것 — Owner 「정하는 부분은 권장 부분으로」:

| 항목 | Telegram | DIBAY 4단계 |
|---|---|---|
| Android PiP 영상 | 시스템 PiP 에 영상 표시, 화면이 켜져 있는 동안 내 카메라 계속 송출 | 같음. PiP 에서 영상 계속·카메라 유지. 화면 꺼짐·PiP 닫기(onStop)만 잠시 멈춤, PiP 중 화면이 다시 켜지면(onStart) 재개 |
| Android PiP 모양 | 상대 영상 + 내 작은 화면 | **영상 1개(상대, 없으면 나)** — 앱의 영상 통화 PiP(내 화면 숨김)와 같은 모양으로 맞춤. 비율 9:16. 영상이 없으면 지금 음성 PiP(3:4·이름·시간) |
| Android PiP 버튼 | 마이크·카메라·종료. 카메라는 PiP 들어갈 때 카메라를 쓰던 통화만, 미리보기 없이 바로 켜고 끔 (`CallPipActions`) | 같음. `CallPipActionPlan.plan(카메라 쓰던 통화, 카메라 켜짐)` — 버튼 수가 모자라면 기존 우선순위 |
| Android 진행 중 알림 | 전환 뒤에도 그대로 | **그대로(바꾸지 않음)** — §5 표의 「알림 『영상 통화 중』」은 Telegram 원본과 달라 넣지 않음 |
| iPhone PiP | `AVPictureInPictureVideoCallViewController` + 프레임 공급, 영상이 있을 때만, 버튼 없음 | 같음. **상대 영상이 켜져 있을 때만** 준비(앱을 나가면 자동으로 뜸), 상대 영상이 꺼지거나 통화 화면을 줄이면 닫음. 앱으로 돌아오면 PiP 닫고 통화 화면 |
| iPhone 내 카메라 | 앱 뒤에서는 iOS 가 막음 | 지금처럼 앱 뒤에서는 잠시 멈춤(PiP 중에도), 돌아오면 재개 |

바뀐 파일:
- Android `NativeVoiceCallPipPresenter`(영상 비율·카메라 버튼) · `NativeVoiceCallActionReceiver`(`ACTION_PIP_CAMERA`) · `NativeVoiceCallActivity`(PiP 중 카메라 유지·영상 표시·PiP 카메라 버튼·PiP 파라미터 갱신 키에 영상 상태) · 시험 `NativeVoiceCallPipPresenterTest`.
- iPhone `NativeVoiceCallViewController.swift`(새 `NativeVoiceCallVideoPip` — 영상 통화의 `NativeVideoCallPipFrameBridge` 재사용) · `NativeVoiceCallAgoraEngine.swift`(PiP 프레임 공급 걸기/풀기, 통화 끝날 때 해제). 새 파일 없음.
- CTA SSOT `docs/dibay-call-minimized-surface-cta-ssot.md` §3(카메라 줄·S2 규칙)·§9(시험) · 검사 `scripts/verify-call-surface-cta-ssot.cjs`(음성 PiP 카메라 버튼).

영향·회귀 위험:
- 영상을 켜지 않은 일반 음성 통화: Android PiP 는 `plan(false,false)` 그대로(마이크·종료·3:4), iPhone 은 PiP 를 만들지 않음 → 지금과 같음(시험 `plainVoiceCallKeepsMicAndEndAt3x4`).
- 공유 엔진: iPhone 프레임 공급은 PiP 가 떠 있는 동안만 걸고, 통화가 끝나면(영상을 쓴 통화) 엔진 정리에서 해제 → 다음 영상 통화의 PiP 공급과 겹치지 않음.
- 구 바이너리: 웹·서버 변경 없음. 이 단계는 새 빌드(Android 97·iOS 77)를 깐 기기에서만 동작.
- 롤백: 이 PR 되돌림 + 앞 빌드 재설치(서버 영향 없음).

실기 확인 항목(전부 NOT_PROVEN — 실기 전):
| # | 항목 |
|---|---|
| P1 | Android 전환 통화에서 홈 → PiP 에 상대 영상(9:16), 상대에게 내 카메라 계속 보임 |
| P2 | Android PiP 버튼: 카메라 쓰던 통화 = 마이크·카메라·종료, 상대만 영상 = 마이크·종료 |
| P3 | Android PiP 카메라 끄기 → 상대 화면에서 내 영상 사라짐 → 다시 켜기 → 돌아옴(미리보기 없음) |
| P4 | Android PiP 중 화면 끔 → 카메라 멈춤 → 화면 켬 → 재개 |
| P5 | Android PiP X → 통화 유지·카메라 멈춤 → 앱 통화로 돌아가면 재개 |
| P6 | iPhone 전환 통화(상대 영상 켜짐)에서 홈 → PiP 에 상대 영상 |
| P7 | iPhone PiP 탭(앱으로) → 통화 화면·영상 그대로, 내 카메라 재개 |
| P8 | 영상 꺼진 일반 음성 통화 회귀: Android PiP 마이크·종료, iPhone PiP 안 뜸 |
| P9 | 종료 → PiP·알림·카메라 2초 안 정리 |

## 16. 4단계 iPhone 실기 실패와 Telegram 원본 대조 (2026-11-30 23:19~23:40 PHT · 수정 없음)

실기(통화 916b5ec9, iPhonebk 77 ↔ Samsung 97, Owner 직접 조작):
- **실패**: iPhone 작은 창에서 돌아오니 내 작은 화면이 없어짐.
  - 기록: 23:19:44~54 작은 화면 약 20회 탭 = 카메라 전환 20회(Samsung 쪽 영상 멈춤 23:19:45)
  - 23:19:55 영상 버튼으로 내 카메라 꺼짐 → 23:19:57 다시 눌러 미리보기만 열림
  - 23:19:59 홈 → 작은 창 진입, 미리보기 닫힘 → 23:20:01 복귀 → 내 카메라 꺼진 채
- 작은 창에 상대 영상이 실제로 보였는지: 확인 못 함(Owner 눈 확인 필요).

Telegram 원본(iOS `Telegram-iOS` 24638bc6 · tgcalls c1de0882 / Android `DrKLO/Telegram` 5fc363df):

| # | 동작 | Telegram iOS | Telegram Android | DIBAY 지금(77·97) | 판정 |
|---|---|---|---|---|---|
| 1 | 작은 화면(내 영상) 탭 | 큰·작은 자리 바꾸기 (`PrivateCallScreen.swift:1108-1114`) | 둘 다 영상일 때 자리 바꾸기 (`VoIPFragment.java:863-874`) | **카메라 앞뒤 전환** | 다름 (2·3단계 제 구현) |
| 2 | 큰 화면 탭 | 버튼 숨김/보임, 5초 뒤 자동 숨김 (`PrivateCallScreen.swift:473-509`) | 영상 있을 때 화면 요소 숨김/보임 (`VoIPFragment.java:780-796`) | 반응 없음 | 다름 |
| 3 | 카메라 전환 | 별도 버튼 | 별도 버튼 | 미리보기 안에만 버튼, 통화 중은 작은 화면 탭 | 다름 |
| 4 | 미리보기 중 앱 밖으로 | 미리보기 닫음, 공유 안 함 (`VoiceChatCameraPreviewController.swift:351-360`) | 미리보기 그대로 둠 (`VoIPFragment.java:2994-3033` 에 처리 없음) | iPhone·Android 모두 닫음 | iPhone 같음 · Android 다름 |
| 5 | 공유 중 앱 밖으로 | 카메라 안 멈춤 — iOS 16+ 지원 기기는 다른 앱 위 카메라 사용 켬 (`VideoCameraCapturer.mm:845-850`), 내 작은 화면 유지 | 다른 앱 위 권한·PiP 가 없거나 화면 꺼짐일 때만 멈춤, 돌아오면 자동 재개 (`VoIPFragment.java:3012-3031`) | iPhone: 앱 밖이면 멈춤 / Android: 화면 꺼짐·PiP 닫기만 멈춤, 복귀 재개 | iPhone 다름 · Android 같음 |
| 6 | iPhone 음성 전용 통화 PiP | 없음 — 영상이 없으면 PiP 안 만듦 (`PrivateCallScreen.swift:753-773`) | (해당 없음) | 없음 | 같음 |
| 7 | iPhone PiP 안 영상 | 상대 영상, 없으면 **내 영상** (`PrivateCallScreen.swift:776`) | (해당 없음) | 상대 영상이 있을 때만 PiP | 다름 |
| 8 | iPhone 앱 복귀 | PiP 닫기, 작은 화면 원래 자리 (`CallControllerNodeV2.swift:264-291`) | — | PiP 닫기, 카메라는 멈췄다 재개 | 대체로 같음(5번 차이 때문에 재개 과정 있음) |

작업자 잘못(먼저 보고):
- §15 「iPhone 내 카메라는 앱 뒤에서 iOS 가 막는다」는 **틀림**. Telegram 은 iOS 16+ 지원 기기에서 계속 송출한다. DIBAY 앱에서 같은 설정이 되는지(기기·권한 조건)는 확인 못 함.
- 1·2·3번(작은 화면 탭 = 카메라 전환)은 2·3단계에서 Telegram 을 확인하지 않고 정했다.
- 7번(iPhone PiP 는 상대 영상만)은 §15 에서 Telegram 과 다르게 정했다.
- 4번 Android(미리보기 닫기)는 Telegram 과 다르다.

코드로 확인 못 함: iOS 미리보기 취소 뒤 실제 카메라 장치가 꺼지는지 · iOS 앱 밖 카메라 멈춤이 상대에게 어떻게 보이는지 · Android 미리보기 중 앱 밖 실제 카메라 상태.

## 17. 수정 설계 — §16 차이를 Telegram 과 같게 (Owner 「수정 설계 작성」 2026-11-30 · 구현 전 승인 필요)

근거는 전부 Telegram 원본 코드(§16 의 버전). 코드로 확인 못 한 부분은 「확인 못 함」으로 두고 구현하지 않는다.

### 17-1. 고칠 항목

| # | 바꿀 동작 | Telegram 근거 | DIBAY 바꿀 곳 |
|---|---|---|---|
| F1 | **작은 화면 탭 = 큰·작은 자리 바꾸기.** 양쪽 영상이 다 있을 때만. 다시 누르면 원래대로. 한쪽 영상이 꺼지면 원래 배치로 | iOS `PrivateCallScreen.swift:1108-1114`·`VideoContainerView.swift:417-430` / Android `VoIPFragment.java:863-874`·`891-901` | Android `NativeVoiceCallActivity` 873줄(지금 카메라 전환) → 자리 바꾸기, `applyVideoUi` 에 바뀐 배치 / iPhone `NativeVoiceCallViewController` 321-322줄(지금 카메라 전환) → 자리 바꾸기, `applyVideoUi` |
| F2 | **큰 화면 탭 = 버튼 숨김/보임.** 연결됨 + 어느 쪽이든 영상이 있을 때만 | Android `VoIPFragment.java:780-796`·`2043` — 보이면 3초 뒤 자동 숨김(`2048-2050`) / iOS `PrivateCallScreen.swift:473-509` — 탭으로 보이면 5초 뒤 자동 숨김 | 두 화면에 큰 화면 탭 처리 추가(이름·시간·버튼 줄 숨김). 숨김 시간은 플랫폼별 원본 값(Android 3초·iPhone 5초) |
| F3 | **영상이 켜지면 버튼을 DIBAY 영상 통화 모양으로.** 음성 = 화면 아래 버튼 줄(스피커·영상·마이크·종료, 글자 있음) 그대로 / 영상이 하나라도 켜지면 = 영상 통화와 같은 **오른쪽 아래 세로 버튼**(카메라 전환·카메라·마이크·통화 종료, 아이콘만). 둘 다 꺼지면 다시 아래 버튼 줄 | DIBAY CTA SSOT §3 영상 S1 순서(51줄)·아이콘만(53줄, Owner 2026-11-14 「안드로이드 우측 하단 fab」) — 앱의 기존 영상 통화 화면과 같게. Telegram 도 영상이면 카메라 전환이 별도 버튼(`PrivateCallScreen.swift:865-880`·`VoIPFragment.java:2650-2660`) | 두 화면: 영상 모양일 때 아래 버튼 줄을 숨기고 오른쪽 아래 세로 버튼을 보임(`NativeVideoCall*` 화면의 버튼 배치·아이콘 재사용). 작은 화면 탭은 F1(자리 바꾸기)로 바뀌므로 카메라 전환은 이 버튼으로만. CTA SSOT 는 개정 불필요(기존 영상 S1 규칙을 따름) |
| F4 | **Android 미리보기 중 앱 밖으로 가도 미리보기 유지.** 돌아오면 미리보기 그대로(공유는 「영상 공유」를 눌러야만) | `VoIPFragment.java:2994-3033` 에 미리보기 처리 없음, `1988-1990` 미리보기 중 화면 갱신 안 함 | `pauseVideoForBackground`(1017-1018)·PiP 진입(499)에서 미리보기 닫기 제거. 화면이 안 보이는 동안 미리보기 카메라만 멈추고 돌아오면 다시 켬 ← **Telegram 실제 카메라 상태는 코드로 확인 못 함**, 그래서 카메라는 보수적으로 멈춤(작업자 결정, 승인 필요) |
| F7 | **Android 작은 창 모양.** 큰 칸 = 상대 영상(없으면 상대 사진·이름), 내 카메라가 켜져 있으면 오른쪽 위 작은 내 화면(창 넓이의 약 10%), 왼쪽 위 마이크 상태, 재연결 중 안내 | `CallSystemPipView.java` 머리말·`update()`(Telegram master `5fc363df`), `CallPipSelfView.java`(AREA_FRACTION 0.1) | 4단계의 「영상 1개(상대, 없으면 나)」 → 위 모양. `NativeVoiceCallActivity.applyVideoUi` PiP 분기·레이아웃 |

### 17-2. 이번에 고치지 않는 것 (근거 부족 또는 잠금 충돌 — 보고만)

| # | 내용 | 이유 |
|---|---|---|
| F5 | iPhone 공유 중 앱 밖에서 카메라 계속 보내기 | Telegram 은 iOS 16+ 「다른 앱 위 카메라」를 켠다(`VideoCameraCapturer.mm:845-850`). DIBAY 는 ① 그 권한(entitlement) 없음(`App.entitlements` 확인) ② 우리 Agora SDK 공개 함수에 그 설정 없음(헤더 검색). 되는지 **확인 못 함** → 실기 시제품으로 먼저 확인해야 함. 그 전까지 지금처럼 앱 밖이면 멈춤 |
| F6 | iPhone 작은 창에 「상대 영상 없으면 내 영상」 | 내 카메라가 앱 밖에서 멈추는 한(F5) 내 영상 작은 창은 멈춘 화면이 된다. F5 확인 뒤 함께 |
| — | Android 뒤로 키로 자리 바꾸기 되돌리기(`VoIPFragment.java:455-461`) | DIBAY 뒤로 = 작은 창(CTA SSOT §4 HARD LOCK). 잠금과 충돌 — Owner 결정 전 바꾸지 않음 |
| — | 작은 창 비율을 영상 크기에 맞춤(`SystemHost.java:197-212`) | 지금 9:16/3:4 유지. 차이 작음, 별도 결정 |
| — | 영상 모양일 때 스피커 버튼 | DIBAY 영상 통화 S1 에는 스피커 버튼이 없다(SSOT §3 51줄). F3 은 그 모양을 그대로 따른다 — 영상으로 바뀐 뒤 스피커 전환은 지금 영상 통화와 같다 |

### 17-3. 영향받는 경로·회귀 위험

- **영상 안 켠 음성 통화**: F1·F2·F3 는 영상이 있을 때만 동작 → 버튼 줄·탭 동작 지금과 같음. F7 은 영상이 없으면 지금 음성 작은 창(이름·시간·마이크·종료)과 같은 내용. 회귀 시험 필수.
- **Agora**: F1 은 이미 있는 로컬·상대 화면 붙이기 함수를 칸만 바꿔 부름(엔진 상태·송출 변화 없음). F4 는 미리보기 카메라 멈춤/재개(이미 있는 `pauseLocalCamera`·`resumeLocalCamera` 계열 재사용 가능 여부 구현 때 확인).
- **영상 통화(처음부터 영상)**: 별도 화면(`NativeVideoCall*`) — 이번 범위 밖, 손대지 않음.
- **서버·DB·웹**: 변경 없음. 구 바이너리 영향 없음(새 빌드에서만).
- **CTA SSOT**: 버튼은 기존 영상 S1 규칙을 따르므로 §3 S1 개정 없음. §3 S2(작은 창 내용, F7) 개정 + `verify:call-surface-cta-ssot` 갱신.
- 롤백: 이 커밋들 되돌림 + 앞 빌드 재설치.

### 17-4. 반영 방식

- 아직 병합 안 된 4단계 PR #747 에 이어서 커밋(통화만, 다른 기능 없음). 항목마다 커밋을 나눔.
- 실기 설치용 빌드: Android 98 · iOS 78(마지막에 1회).
- 독립 감사 1회 → 실기 → 보고 → Owner 「병합」 뒤에만 병합.

### 17-5. 실기 확인 항목

| # | 항목 | 기기 |
|---|---|---|
| R1 | 양쪽 영상에서 작은 화면 탭 → 자리 바뀜, 다시 탭 → 원래대로, 카메라 전환 안 일어남 | Android·iPhone |
| R2 | 큰 화면 탭 → 버튼 숨김/보임, 자동 숨김(Android 3초·iPhone 5초) | Android·iPhone |
| R3 | 음성일 때 아래 버튼 줄 → 영상이 켜지면 오른쪽 아래 세로 버튼(카메라 전환·카메라·마이크·종료, 아이콘만, 영상 통화 화면과 같음) → 둘 다 끄면 아래 버튼 줄로 | Android·iPhone |
| R4 | Android 미리보기 중 홈 → 돌아오면 미리보기 그대로, 상대에게 영상 안 나감 | Android |
| R5 | Android 작은 창: 상대 영상 + 오른쪽 위 내 화면 + 마이크 상태 / 상대 영상 없으면 상대 이름 | Android |
| R6 | 영상 안 켠 음성 통화 회귀: 버튼 줄·탭·작은 창 지금과 같음 | Android·iPhone |
| R7 | 종료 정리 2초 안 0 | Android·iPhone |
| — | 통화 변경 규정 5번 기본 행렬(발신·수신·거절·벨 중 취소·busy·무응답·재발신) | Android↔iPhone |

## 18. §17 실기 결과 (2026-12-01 00:07~00:19 PHT)

- 빌드: Android 1.2.9 (98) · iOS 1.3.0 (78) — 커밋 2810bd953. 운영 서버는 그대로(웹 변경 없음).
- 통화 2f1aab22 Xiaomi(zxzx11) ↔ Samsung(q테스트1) 00:07:37~00:13:01 · 통화 1fd67928 Samsung ↔ iPhonebk(김봉기, Owner 조작) 00:14:32~00:18:51. 둘 다 운영 DB `ended`.

| # | 항목 | Android | iPhone | 근거 |
|---|---|---|---|---|
| R6 | 영상 안 켠 음성 화면 그대로 | 통과 | 통과(기록) | Android 캡처, iPhone 영상 켜기 전 layout 기록 없음 |
| R3 | 영상 켜면 오른쪽 아래 세로 버튼 → 둘 다 끄면 아래 줄 | 통과 | 통과 | Android 00:08:18 캡처·00:12:51 양쪽 아래 줄 캡처 / iPhone `layout video=true` 00:14:54 → `video=false` 00:17:38 |
| R3 | 카메라 전환 버튼 | 통과 | 통과 | Android `camera_flip result=0` / iPhone 00:17:32 `camera_flip result=0` |
| R1 | 작은 화면 탭 = 자리 바꾸기 | 통과 | 통과 | Android 00:11:26·00:11:37 캡처 / iPhone 00:15:40~00:16:05 swap 5회, 작은 화면 탭으로 카메라 전환 0회 |
| R2 | 5초 자동 숨김 | 통과 | 통과 | Android 00:08:19→00:08:24 / iPhone 00:15:53→00:15:58 |
| R2 | 탭으로 다시 보이기 | **실패 → 수정(99)** | 통과 | Android: 버튼만 나오고 이름·시간 안 나옴(캡처) → `applyVideoChromeVisibility` 에 이름 칸 포함 |
| R4 | 미리보기 중 홈 → 복귀 (Android) | **실패 → 수정(99)** | — | 작은 창 중 미리보기 내려 둠·송출 없음은 정상, 통화 알림으로 돌아올 때 new intent 가 미리보기를 닫음(00:10:38 `reason=new_intent`) → 같은 통화면 유지 |
| R5 | 작은 창 모양 (Android) | 통과 | — | 상대 영상 + 오른쪽 위 내 화면 + 왼쪽 위 마이크(캡처 00:11:47), 작은 창 중 내 카메라 계속 |
| R7 | 종료 정리 | 통과 | 통과 | 두 통화 모두 종료 뒤 작은 창·통화 알림·카메라 0, iPhone `cleanup_done` 00:18:54 |
| — | iPhone 영상 버튼 마이크 아이콘 | — | Owner 눈 확인(이상 없음 보고) | 아이콘 변화는 기록 없음 |
| — | 자리 바꿀 때 깜빡임 | 확인 못 함 | 확인 못 함 | 캡처로 판단 불가 |

- 작업자 실수: Samsung 작은 창을 펼치려다 탭이 늦어 홈 화면의 다른 앱(신협 온뱅크)이 두 번 열림(00:09:45·00:10:17) — 아무것도 누르지 않고 홈으로 나옴. 이후 통화 알림으로 복귀.
- 앱 처음 실행: 이번 실기 3회(Samsung 2·Xiaomi 1) + iPhone 1회(Owner) — 세션 상한 22회 모두 사용. 예상 운영 Supabase 약 780건.
- 재실기(Android 1.2.9 (99), 커밋 07ef48a30, 통화 30329cd7 Xiaomi→Samsung 00:25:41~00:27:59, 운영 DB `ended`):
  - R2 **통과** — 00:26:23 숨김 상태에서 큰 화면 탭 → 이름·상태·시간·줄이기·버튼 함께 보임(캡처).
  - R4 **통과** — 미리보기 연 채 홈 00:27:23 → `preview_suspended reason=pip` → 통화 알림으로 복귀 00:27:28 `preview_resumed` → 미리보기 화면 그대로(캡처). 그동안 Samsung 송출 없음(`publish` 기록 없음), Xiaomi 첫 화면 기록 없음.
  - R7 **통과** — 오른쪽 아래 종료 버튼으로 종료 00:27:58, 두 폰 작은 창·통화 알림·카메라 0.
  - 앱 처음 실행 2회(Samsung·Xiaomi), 예상 운영 Supabase 약 390건. Samsung 권한 원래대로 끔.

## 10. 이번 조사에서 본 기존 결함 (고치지 않음 · 보고만)
1. Android `NativeVoiceCallUpgradeBroadcast` 보내기가 상대 비공개 채널에 직접 들어가는 방식 — 서버 권한 정책(보내기는 INSERT)과 맞지 않아 실패할 가능성(실기 확인 안 함). 이 설계에서는 쓰지 않음.
2. iPhone `CallKitProvider.reportOutgoingCallStarted` 가 영상 여부 표를 채우지 않아, **영상 발신 통화의 CallKit 종료가 음성 쪽 분기로 감**(`Push/CallKitProvider.swift:604-620`, `:884-896`). 실제 증상은 확인 안 함.
3. 음성 통화 엔진에 연결 토큰 갱신 처리가 없음(토큰 1시간) — 1시간 넘는 음성 통화 영향 확인 안 함.
4. 쓰이지 않는 전환 코드(Android 요청/응답 방송·자격 조회, 웹 수락/거절)와 Android 빌드의 빈 Supabase 설정 경고 — 정리는 별도 지시 때.

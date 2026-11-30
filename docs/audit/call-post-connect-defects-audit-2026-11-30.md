# 통화 결함 감사 — 종료 뒤 새로고침 · 블루투스 「연결 중」 · 연결 직후 화면 튐 (2026-11-30)

Owner 지시(2026-11-30): 「통화가 완료된 시점에 앱으로 안 돌아가고 새로고침 부분이 나온다 · 블루투스 연결된 시점에 통화 연결 중 표시가 안 보인다 · 통화 연결 후 결함이 한 번씩 보인다 … 하나하나 확인해서 보고」.

범위: 보고만. 코드·DB·기기 변경 없음. 통화 변경 규정에 따라 수정은 설계·승인 뒤.

## 0. 확인한 것과 조건

| 항목 | 방법 | 결과 |
|---|---|---|
| 운영 서버 통화 흐름 | 운영 DB 읽기 전용, 11-27~11-30 통화 40건 (`community_messenger_call_sessions`·`_events`) | 받기→양쪽 연결 1.2~1.6초(2건 3.4~3.6초), 비정상 종료 없음. 서버 쪽 결함 증거 없음 |
| 최근 통화 기기 | `user_devices` | iPhone 1.2.9 (68) 2대, Android 1.2.8 (89) 2대 |
| 기기 기록 | Mac 연결 Samsung·Xiaomi logcat | 오늘 통화에 쓰인 기기가 아님 → 이번 결함 기록 없음 |
| Owner 휴대폰 화면 | — | 확인 못 함 (Owner 기기·계정 미확인, 실기 시험 안 함) |

## 1. 통화 종료 뒤 보던 화면이 아니라 새로고침처럼 보임 — 원인 확인 못 함

공통: 통화 화면은 메신저와 다른 화면 묶음이다. 종료 시 통화 화면만 닫고, 메신저를 다시 앞으로 가져오는 코드는 없다.
- Android: `NativeVoiceCallActivity.finishIfActive` → `finish()` 만. 통화 화면 `taskAffinity=com.dibay.app.native.voice/video` (`AndroidManifest.xml:144-164`).
- iOS: 통화 화면 `.fullScreen` 표시 → 종료 시 `dismiss` (`NativeVoiceCallUiHost.swift:152,346`). 웹을 다시 부르는 코드 없음.

코드상 「새로고침」이 날 수 있는 경로 (실제로 일어났는지는 확인 못 함):
1. 통화 중 웹 화면 처리 프로세스 종료 → 돌아올 때 화면 전체 재생성
   - Android `MainActivity.onWebViewRenderProcessGone`(:2460-2500) → 복귀 시 `recreate()`(:1487-1491). 기록 `renderer_gone action=`, `renderer_gone_recreate_on_return`.
   - iOS Capacitor `webView.reload()` (프로세스 종료 시). 통화 화면이 떠 있으면 시작 화면 덮개만 생략(`DibayRootBridgeViewController.swift:828-830`) → 통화 화면을 닫으면 새로 뜨는 웹이 보임. 기록 `WebView process terminated`, `webcontent_terminated_continuation_skipped`.
   - 영상 통화(카메라·Agora)는 메모리를 많이 써서 뒤의 웹 화면이 정리될 가능성이 있다 — 추정, 증거 없음.
2. 새 웹 버전 확인 새로고침 — `lib/startup/web-version-resume.client.ts:126-163`: 30분 넘게 숨김 + 새 배포 + 하단 탭 첫 화면 + 통화 끝남이면 `location.reload()`. 30분 넘는 통화(예: 11-29 21:18 987초, 11-27 20:38 1057초)에서만 해당. 채팅방 안이면 해당 없음.
3. 잠금 화면에서 받아 앱이 새로 켜진 경우 — 통화 전 화면이 원래 없음.
4. 복귀 때 메신저 화면이 데이터를 다시 받는 모습이 보임 — 확인 못 함.

### 1-1. iPhone 원인 특정 (2026-11-30 추가 · Owner 「iPhone」)

운영 접속 기록(Vercel `[dibay-entry]`, 11-30 13:55~14:15 PHT, iOS 1.2.9 (68), webSha 22017ee)과 운영 DB 통화 760b6b20(iPhone 2ac8284f 가 받음)을 맞춘 결과:

| 시각 (PHT) | 서버 통화 기록 | iPhone 웹 기록 |
|---|---|---|
| 13:57:41.1 | 벨 (VoIP) | — |
| 13:57:42 | — | 웹 첫 문서 시작 (run 2c927412, 화면 숨김) = 앱이 꺼져 있다가 통화로 켜짐 |
| 13:57:47.2 / 48.3 | 받기 / 연결 | — |
| 13:58:03 | 통화 중 | 첫 문서 폐기(no_release, 숨김) → 13:58:06 새 문서 (run 8c27b27b, doc_reset) = **통화 중 웹 강제 재로드 1회** |
| 14:02:45.3 | 받은 쪽 종료 | 14:02:44 웹 해제(보임) |
| 14:02:46 | — | 다시 새 문서 (run 6874887a, doc_reset) = **종료 2초 뒤 또 재로드** |

코드 원인 (코드로 확인): `DibayRootBridgeViewController.swift` 시작 고장 판정(11-08 `1212c1fb4` 추가).
- 시작 덮개가 있는 동안 1초마다 「앱 활성 시간」을 세고(`tickStartupFaultProbe`:641-), 15초 안에 웹이 해제되지 않으면 1번째는 `wv.reload()`(:675-678), 2번째는 「앱 화면을 불러오지 못했습니다 / 다시 시도」 오류 화면(`showStartupErrorView(kind: .web)`)을 띄운다.
- 앱이 비활성일 때만 멈추고, **네이티브 통화 화면이 떠 있는지(`presentedViewController`)는 보지 않는다.** 같은 파일의 첫 문서 대기(:560, :613)와 웹 프로세스 종료(:828)는 통화 화면을 빼는데 이 판정만 빠져 있다.
- 통화 화면이 웹을 덮고 있으면 웹은 숨김 상태라 해제될 수 없다 → 받은 뒤 약 15초에 재로드, 약 30초에 오류 화면이 통화 화면 뒤에 깔린다 → 통화를 끝내면 오류 화면(다시 시도)이 보이고, 누르면 처음부터 다시 불러온다.
- 발생 조건: 앱이 꺼져 있을 때(잠금·종료 상태) 걸려 온 전화를 받고 15초 넘게 통화. 앱이 켜져 있던 쪽(같은 시각 iPhone 631a4438 발신, run a6df9145)은 종료 뒤 정상 복귀(resume, 재로드 없음).

추가 확인 (2026-11-30 2차):
- 받은 iPhone 2ac8284f = 프로필 「김봉기」(운영 `profiles`) — Owner 계정 통화.
- 시작 덮개는 `viewDidLoad` 에서 무조건 설치(:238) → VoIP 로 앱이 켜진 경우에도 설치됨.
- 웹 해제 신호(`dismissSplash`)는 iOS 에서 `requestAnimationFrame` 두 번 뒤에 보냄(`lib/startup/startup-metrics.ts:317-326`). 통화 화면(`.fullScreen`)에 가려 웹이 숨김이면 그림 프레임이 돌지 않아 해제 신호가 나가지 않음 — 운영 기록 `visible:false` 와 일치.
- 오류 화면(`showStartupErrorView`)은 덮개를 걷고 그 위에 남음. 웹이 나중에 해제 신호를 보내도 오류 화면은 「다시 시도」 전까지 걷히지 않음(:395-404, :839-).
- 웹 버전 새로고침(`update_reload`) 기록 없음, 웹 프로세스 종료 시 덮개 재설치 경로는 통화 화면이면 건너뜀(:828) → 13:58:03 재로드는 15초 판정과 시각이 맞음(받기 13:57:47 + 활성 15초).
- 11-27~29 다른 iPhone 통화는 Vercel 기록 보관 기간이 지나 조회 불가.

확인 못 한 것: 14:02:44~46 사이 오류 화면이 실제로 보였는지·사용자가 「다시 시도」를 눌렀는지(기기 로그 `[DibayRootBridge] startup_fault reason=WEB_NOT_RELEASED autoReloads=` · `startup_error_view_shown` · `startup_error_retry` 미수집). 이 iPhone 이 Owner 기기인지 확인 못 함.

### 1-2. 실기 재현 1회차 (2026-11-30 14:31~14:33 PHT · Owner 「준비됨, 진행」)

조건: 받는 쪽 **계정 BK 631a4438 의 iPhone (기기 id 7ce3219f, 1.2.9 (68))** — 앱 완전 종료 후 잠금. ※ 정정(15:00 PHT): 처음엔 iPhonebk(14 Pro Max)라고 적었으나 운영 `user_devices` 확인 결과 iPhonebk 는 계정 「김봉기」(기기 id cbb3b394)이고, BK 계정 기기는 다른 iPhone(같은 시각 인트로 세션이 1.2.9 (70) 을 설치한 iPhone 13 mini 로 보임 — 기기 대응은 확인 못 함). 재현 결과(통화 중 재로드·「다시 시도」 Owner 눈 확인)는 그대로 유효 · 거는 쪽 Samsung SM-M156S (q테스트1, 1.2.8 (89)) · 영상 통화 eaf12da3 · Production webSha 22017ee.

| 시각 (PHT) | 서버 (운영 DB) | iPhone 웹 (Vercel `[dibay-entry]`) |
|---|---|---|
| 14:32:05.6 | 벨 | — |
| 14:32:08 | — | 웹 첫 문서 시작, 숨김 (run ac483759) = 앱이 통화로 켜짐 |
| 14:32:15.6 / 16.8 | 받기 / 연결 | — |
| 14:32:29 | 통화 중 | 첫 문서 폐기 (no_release, 숨김) → 14:32:31 새 문서 (run 71ca3bca, doc_reset) = **통화 중 강제 재로드 재현** |
| 14:33:01.7 | iPhone 종료 | 웹 보임·해제 |

→ 종료 직후 iPhone 화면 = **「다시 시도」 오류 화면** (Owner 눈 확인, 14:3x PHT). 통화 화면 뒤에 오류 화면이 깔려 있다가 종료 시 드러남 — 결함 1 원인 확정.
→ 11-30 13:57 Owner 통화와 같은 순서가 그대로 재현됨. 받기 후 약 14초에 재로드 = 15초 판정과 일치.
콘솔 실시간 기록: 14:30:17 iPhone 잠김 이후 끊겨 이번 통화 로그 미수집. 앱 실행 횟수: Samsung 1 · iPhone 1(통화로 켜짐).

### 1-3. 언제부터 생겼나 (운영 기록 · 2026-11-30)

- 원인 코드: `1212c1fb4` (11-08 17:08, 「OS 시작 화면 고장 판정」 — 녹색 로고 무한 대기 대책). iOS 빌드 28(11-08 19:22) 부터 모든 빌드에 들어 있음(`git show <bump>:DibayRootBridgeViewController.swift` 로 빌드 21~64 확인: 27 이하 없음, 28 이상 있음). 이후 이 판정 부분은 바뀌지 않음(`git log -L`, 11-08 `fd2cd7b32` 통화 경로 판정 함수 교체만).
- `app_entry_failures`(11-08 20:00 부터 보존): 11-08~11-14 iPhone 기록은 빌드 22·23·27(판정 없는 앱) 위주 → 통화 중 재로드 기록 0건. **11-15 빌드 31·35 가 깔리면서부터 통화 중 재로드가 나타나 오늘까지 계속**(빌드 31·35·53·56·58·68 모두).
- 11-15 이후 iPhone 이 받은 통화 128건 중 49건에서 통화 중 재로드 기록(시간이 겹친 iPhone 기록 기준 · 다른 iPhone 기록이 섞일 수 있어 근사값).
- Owner 「김봉기」 iPhone 이 받은 통화 10건(11-15~11-30) 중 재로드는 11-30 13:57 1건뿐 — 나머지는 앱이 켜져 있던 상태라 판정이 돌지 않음. Owner 에게 「최근」 으로 보인 것은 앱이 꺼진 상태에서 전화를 받은 것이 오늘 처음이었기 때문(운영 기록 기준).
- 결론: 최근 배포가 새로 만든 결함이 아니라 11-08 판정 추가가 원인이고, 11-15 앱 업데이트부터 사용자에게 나타남.

## 2. 블루투스 연결 때 「연결 중」이 안 보임 — 원인 확인 못 함

- 블루투스(오디오 경로)에 따라 상태 글자를 바꾸는 코드는 Android·iOS 모두 없음 (Android `onAudioRouteChanged`(:415)는 기록·근접 센서만, iOS 경로 변경 처리 없음).
- 원래 「연결 중」이 없는 화면이 있음 (코드로 확인):
  - Android 음성 발신: 연결 전 내내 「전화 거는 중」 (`NativeVoiceCallUiPresenter`:83-85).
  - Android 영상 수신: 연결 중 단계에 상태 글자 칸 숨김 (`NativeVideoCallUiPresenter`:89, `NativeVideoCallActivity`:1244).
- iPhone 영상 받기 (코드로 확인, 2차): 받은 뒤 연결 중 단계에서 상태 글자 칸(「연결 중…」)을 숨긴다 — `NativeVideoCallUiPresenter.swift:38,50` (`showStatusOverlay: !videoPhase`, 연결 중도 videoPhase) → `NativeVideoCallViewController.swift:204`. 대신 상대 영상 칸을 바로 보이게 한다(:267-273). 블루투스와 상관없이 iPhone 영상 받기에서는 「연결 중」이 원래 안 나온다. 최근 통화는 모두 영상.
- iPhone: 블루투스·차량·이어폰 버튼으로 받으면 앱 화면 대신 iOS 기본 통화 화면만 보이고 앱 화면은 미뤄짐(`NativeVoiceCallUiHost.swift:125-141`). 또 iOS 기본 통화 화면에 「연결됨」 시각을 알리는 `reportOutgoingCall(connectedAt:)` 호출이 저장소에 없음 (`startedConnectingAt` 만, `CallKitProvider.swift:780`).
- iPhone 수신: 통화 화면은 수락 처리 뒤 애니메이션으로 뜨고, 그 전에 이미 연결될 수 있어 「연결 중」 구간이 거의 안 보일 수 있음.
- 어느 화면(음성/영상, 걸기/받기, Android/iPhone)이었는지가 정해져야 원인이 하나로 좁혀짐.

## 3. 연결 직후 화면이 한 번 튐 — 코드로 확인된 것 2건 + 후보

코드로 확인 (연결될 때마다 일어남):
1. **음성 통화 글자 묶음이 위로 튐 (Android·iPhone 둘 다)** — 연결 순간 통화 시간 줄이 나타나는데 사진·이름·상태 묶음이 세로 가운데 정렬이라 애니메이션 없이 한 번에 위로 올라감. 같은 순간 줄이기 버튼 등장, 상태 글자 변경.
   - Android `NativeVoiceCallActivity`:940-956, `activity_native_voice_call.xml`:16-21.
   - iOS `NativeVoiceCallViewController.swift:81-85`, `infoStack.centerYAnchor`(:248).
2. **iPhone 발신 연결 순간 소리 출력 경로 초기화** — 발신음 멈춤 이유를 `"call_connected"` 로 보내는데(`NativeVoiceOutgoingCallCoordinator.swift:125`, 영상 `NativeVideoOutgoingCallCoordinator.swift:119`) 비교는 `"connected"` (`NativeOutgoingRingbackOwner.swift:78`) → 연결될 때마다 `overrideOutputAudioPort(.none)` 실행. 스피커·블루투스로 듣던 소리가 연결 순간 바뀌거나, 스피커 버튼 표시와 실제가 어긋날 수 있음. 체감 여부는 확인 못 함. 결함 2(블루투스)와도 관련 가능.

후보 (확인 못 함):
- Android 근접 센서(11-17 `b48668e3d` 신규) — 수화기 경로일 때 화면이 잠깐 꺼질 수 있음.
- Android 최근 앱 카드 갱신(`CallRecentsCardPresenter`:30-34), 발신 화면 재실행(:1246-1275).
- 영상: 배경 전환·영상 칸 다시 붙이기(Android :1245-1253, :2676-2682), iPhone 내 화면 → 작은 창 0.32초 전환(`NativeVideoCallViewController.swift:473-525`).

## 4. 남은 확인 (실기 필요)

Owner 휴대폰 종류·설치 버전과 그 기기의 통화 기록(Android logcat / iPhone 콘솔)이 있어야 1·2번 원인을 하나로 정할 수 있다. 실기 시험은 통화 변경 규정 행렬·앱 실행 10회 상한 안에서, Owner 지시 뒤에만 한다.

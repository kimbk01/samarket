# 설계 — iPhone 통화 종료 뒤 「다시 시도」 화면 (시작 화면 고장 판정이 통화 화면을 무시) · 2026-11-30

Owner 지시: 「통화 부분은 정말 민감한 중요한 부분 … 추측으로 하지 말고 끝까지 확인」(2026-11-30) → 「설계서 작성」(2026-11-30).
감사·재현 근거: `docs/audit/call-post-connect-defects-audit-2026-11-30.md` §1-1~1-3.
통화 변경 규정 §3 에 따라 **Owner 승인 전 구현하지 않는다.**

## 0. 내 잘못 먼저

11-08 승인 설계(`docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md` :97)는 「[통화 수락] 통화 화면(네이티브) 먼저 → 메인 비가시 동안 고장 판정 보류 → 표시 시 판정」 이었다. Android(C1)는 그대로 구현됐지만(`MainActivity` 통화 화면이 뜨면 `onStop` → `appVisible=false` → 판정 멈춤), **iPhone(C7, `1212c1fb4`)은 「앱 비활성」일 때만 멈추고 「통화 화면이 웹을 덮고 있음」은 빠뜨렸다** — 승인 설계와 다른 구현. 같은 파일의 첫 문서 대기(T_doc)·웹 프로세스 종료 경로에는 통화 화면 제외가 있는데 이 판정에만 없다. 11-15 앱 업데이트부터 iPhone 이 받은 통화의 상당수(128건 중 약 49건, 근사값)에서 통화 중 재로드가 났다.

## 1. 확인된 원인 (증거)

| 항목 | 증거 |
|---|---|
| 재현 | 11-30 14:31~14:33 PHT iPhonebk(1.2.9 (68), 앱 종료 상태) 영상 수신: 받기 14:32:15 → 14:32:29 통화 중 재로드 → 종료 14:33:01 → **「다시 시도」 화면** (Owner 눈 확인) |
| Owner 실제 통화 | 11-30 13:57 「김봉기」 iPhone 같은 순서 (운영 DB 760b6b20 + Vercel `[dibay-entry]`) |
| 코드 | `ios/App/App/DibayRootBridgeViewController.swift` `tickStartupFaultProbe` — `applicationState == .active` 만 보고 시간을 셈. `presentedViewController` 확인 없음 → 15초 뒤 `decideStartupFault` → 1회 `wv.reload()`, 2회째 `showStartupErrorView(kind: .web)` |
| 웹이 해제 못 하는 이유 | 해제 신호(`dismissSplash`)는 `requestAnimationFrame` 2번 뒤 전송(`lib/startup/startup-metrics.ts` R17-OS iOS). 통화 화면(`.fullScreen`)이 덮으면 웹은 숨김(`visible:false` 기록) → 프레임이 안 돌아 신호가 안 나감 |
| 통화 화면 위치 | 음성·영상 모두 window root 에서 맨 위 presented 로 띄움(`NativeVoiceCallUiHost.topPresenter`, `NativeVideoCallUiHost.topPresenter`) → 통화 중 `DibayRootBridgeViewController.presentedViewController != nil` |
| Android | 해당 없음 (코드: 통화 Activity 는 다른 작업 묶음 → MainActivity `onStop` → 판정 멈춤 · 운영 기록: Android 수신 89건 중 같은 시간 기록 3건, 원인 확인 못 함) |

## 2. 수정 (1곳, iOS 네이티브)

파일: `ios/App/App/DibayRootBridgeViewController.swift` · 함수: `tickStartupFaultProbe(docURL:)` 와 `decideStartupFault(docURL:)`.

1. `tickStartupFaultProbe`: 앱 활성 확인 바로 뒤에 「웹을 덮은 화면이 있으면(`presentedViewController != nil`) 이번 1초는 세지 않고 JS 확인도 하지 않고 넘긴다」. 타이머는 그대로 1초마다 돈다(누적 시간 유지). — 승인 설계 「메인 비가시 동안 판정 보류 → 표시 시 판정」 그대로.
2. `decideStartupFault`: 발동 순간에도 `presentedViewController != nil` 이면 재로드·오류 화면 없이 돌아간다(첫 문서 대기 :613 과 같은 「발동 시점 재확인」).

바뀌는 동작:
- 통화 화면이 떠 있는 동안: 재로드 0, 오류 화면 0. 웹은 숨김 상태로 그대로 둔다(이번 변경 전 11-08 이전과 같음).
- 통화를 끝내 통화 화면이 닫히면: 웹이 보임 → 프레임이 돌아 해제 신호 → 시작 화면 덮개 걷힘(재현에서 종료 순간 해제 기록 확인). 웹이 진짜 고장이면 보인 뒤 15초부터 기존대로 판정.
- 통화 중 작은 창(PiP)으로 줄여 웹이 보이면: 덮은 화면 없음 → 기존대로 셈 → 웹이 보이므로 바로 해제.

바뀌지 않는 것: 판정 값(8초·15초), 자동 재로드 1회 상한, 오류 화면 문구, 첫 문서 대기(T_doc), 웹 프로세스 종료 처리, 통화 경로 제외 판정, Android 전부, 웹·서버 전부. 통화 런타임·CallKit·PushKit·Agora·통화 화면 파일 **무수정**.

## 3. 영향 경로 (통화 변경 규정 §3)

| 경로 | 영향 |
|---|---|
| 발신 시작·세션 생성·VoIP/FCM 발송 | 없음 (파일 무수정) |
| iOS CallKit 수신 화면·수락 | 없음 — 판정은 웹 덮개만 다룸. 잠금 화면 CallKit 중에는 앱 비활성이라 원래 멈춤 |
| 앱이 꺼진 상태 수신 (이번 결함) | 통화 중 재로드·오류 화면 제거 |
| 앱이 켜진 상태 수신·발신 | 덮개가 이미 걷혀 판정이 없음 → 변화 없음 |
| 취소·거절·종료·부재중·상태 확인·통화 기록 | 없음 |
| 통화 화면 닫힘 뒤 복귀 | 오류 화면 대신 원래 웹 화면 |
| 통화 밖에서 웹을 덮는 다른 화면(사진 선택 등)이 시작 15초 안에 뜬 경우 | 그동안 세지 않음 → 닫힌 뒤 판정. 덮인 동안은 웹이 해제할 수 없으므로 같은 이유로 올바름 |
| 진짜 시작 고장(통화 없음) | 변화 없음 — 덮은 화면이 없으면 기존과 같이 셈 |

설치된 구 바이너리 호환: 웹·서버 변경이 없어 구 바이너리 동작은 그대로(결함 유지). 고쳐지려면 **새 iOS 빌드 설치(앱 업데이트)가 필요**. 현재 iPhone 사용자는 1.2.9 (68). 웹 쪽 우회(숨김 중 해제 신호 강제)는 채택하지 않음 — 해제 신호의 의미(「첫 화면이 실제로 그려짐」)를 바꾸고, 통화 중 진짜 시작 고장을 가리게 된다.

회귀 위험: ① 덮은 화면이 끝없이 떠 있으면 판정이 끝없이 미뤄짐 — 덮은 화면이 있는 동안 웹은 보이지 않으므로 사용자에게 녹색 로고 무한 대기가 생기지 않음(덮은 화면이 보임). ② `presentedViewController` 가 통화 화면이 아닌데 남아 있는 경우 — 닫히면 즉시 다시 셈.

롤백: 이 커밋 되돌림 + 이전 iOS 빌드. 서버·DB 변경 없음.

## 4. 검증

코드: `lib/startup/__tests__/r17-os-native-visual.test.ts` 에 소스 계약 추가 — `tickStartupFaultProbe` 가 활성 확인 뒤 `presentedViewController != nil` 이면 세지 않음, `decideStartupFault` 발동 시 재확인. 기존 계약(8초·15초·재로드 1회·통화 경로 제외) 유지 확인. `npm run typecheck:test` · 관련 vitest · 변경 파일 eslint. 네이티브: `npm run native:prepare`(iOS build 70→71) 후 Mac 빌드.

실기 (iPhonebk 새 빌드 + Samsung, 운영 서버, Production SHA·PHT 기록):
1. **결함 재현 조건**: iPhone 앱 종료·잠금 → 영상 수신 → 45초 통화 → 종료: 통화 중 `no_release` 기록 0, 종료 뒤 「다시 시도」 없음, 웹 화면 정상. 음성도 1회.
2. 앱 켜진 상태 수신·iPhone 발신: 변화 없음.
3. 정상 콜드 시작(통화 없음): 덮개 정상 해제.
4. 통화 규정 최소 행렬: Android↔iPhone 음성·영상 발신·수신, 거절, 벨 중 취소, 취소 후 지연 푸시(재울림 없음), 통화 중(busy), 무응답 타임아웃, 종료 후 즉시 재발신 — 각 발신·세션 생성·VoIP 발송·수신 화면·연결·종료 시각을 운영 DB 와 대조.
- iPhone 「받기」·화면 확인은 Owner 손이 필요(미러링은 CallKit 화면이 안 보임). 로그는 맥 콘솔(iPhone 잠기면 끊김 — 시험 전 잠금 해제 상태 유지).
- 앱 실행 예상: iPhone 약 4회 + Samsung 2회 = 6회(상한 10) · 예상 운영 Supabase 요청 약 1,170건(6 × 195).

## 5. 반영 순서

통화 규정 §4: 이 수정만 단독 커밋·단독 PR(다른 변경 섞지 않음) → 로컬 검증 → PR(**자동 병합 등록 안 함**, 통화 변경) → Owner 승인 → 병합 → iOS 빌드 → 실기 행렬 PASS → 스토어 업로드는 Owner 별도 승인.

## 6. 범위 밖 (이번에 고치지 않음 · 보고만)

- iPhone 영상 수신 「연결 중」 글자 숨김(`NativeVideoCallUiPresenter.showStatusOverlay`) — 블루투스(차량) 결함과 함께 실기 확인 뒤 별도.
- 음성 통화 연결 순간 글자 묶음 튐 · iPhone 발신 연결 순간 소리 경로 초기화(`call_connected` vs `connected`) — 실기 체감 확인 뒤 별도.
- 통화 중 네트워크 오류 등 다른 시작 오류 화면(`startupFaultLoadFailed`·`startupFaultHttpStatus`)도 통화 화면 뒤에 깔릴 수 있음 — 이번 재현 경로가 아니고 실제 오류라 이번 범위 아님.

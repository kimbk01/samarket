# 인트로 최종 점검 결함 3건 — 수정 설계안 (2026-11-30 · 보고만, 미구현)

> Owner 지시 원문(2026-11-30): 「인트로 부분에 문제 여부를 최종 확인 해서 과다호출 누수 누락 오류 병목 중복이 없는지 확인 하고, 최종 보고 해라」 → 「설계안 만들기」
> 기준 코드: main `081cf415b` · 운영 소재 `93009617` 1개
> 범위: 최종 점검에서 **결함**으로 판정한 3건만. 위험·참고 항목(§5)은 이번 범위 밖 — 보고만.

## 요약

| # | 결함 | 바뀌는 곳 | 앱 재빌드 |
|---|---|---|---|
| 1 | 어드민 소재 저장이 실패하면 올린 초안 그림이 저장소에 남는다 | 서버 `lib/launch-intro/pool-server.ts` 1곳 | 없음(웹) |
| 2 | 인트로가 떠 있는 동안 그 소재가 꺼지면 그 그림이 기기에 남는다 | 웹 `lib/launch-intro/native-intro-client.ts` | 없음(웹 — 네이티브는 이미 「다시 맞추기 = 목록 밖 그림 삭제」를 한다) |
| 3 | ~~기기 저장 실패(`ok:false`)를 웹이 성공으로 친다~~ **철회** — 30분 대기가 재시도 상한이라 지금 동작이 맞음 | 변경 없음 | — |

세 건 모두 웹 변경 → PR 1개 · 병합 1회 · 운영 배포만으로 모든 앱(Android 91+·iOS 72+)에 적용. 통화·네이티브 코드 무변경.

## 결함 1 — 소재 저장 실패 때 초안 그림이 남음

- 증거: `pool-server.ts` `createLaunchIntroPoolCreative` — 다른 실패는 모두 `rejectWithDraftCleanup`(초안 삭제) 를 쓰는데, **DB 행 저장 실패**만 `return { ok: false, error: "save_failed", status: 500 }` 로 끝나 초안 파일(`launch-intro-drafts/draft/…`)을 지우지 않는다(같은 함수 안 `if (error || !data)` 분기). 공개 저장소에 복사한 그림은 `removeUnreferencedLaunchIntroImage` 로 지우지만 초안은 남는다.
- 운영 현재: 초안 저장소 파일 0개(11-30 조회) — 실제 누수는 아직 없음, 코드 경로만 있음.
- 수정: 그 분기도 `rejectWithDraftCleanup("save_failed", 500)` 로 바꾼다(공개 그림 정리는 그대로 먼저).
- 영향: 어드민 「새 인트로」 저장 실패 때만. 성공 경로·수정·복제·삭제 무변경.
- 시험(실패 재현): 삽입이 오류를 돌려주는 가짜 DB로 `createLaunchIntroPoolCreative` 를 부르면 초안 `remove([draftPath])` 가 불린다 — 고치기 전 실패 · 고친 뒤 통과.

## 결함 2 — 떠 있던 소재 그림이 기기에 남음

- 증거:
  - 네이티브 다시 맞추기(`sync`)는 「지금 떠 있는 소재 그림」을 지우지 않는다 — Android `DibayNativeIntro.sync` 정리 단계(`showing != null && !finished` 면 건너뜀), iOS `runSync`(`showing = !finished ? selected?.file : nil`).
  - 웹은 기기 판과 서버 판이 같으면 다시 맞추지 않는다(`native-intro-client.ts` `if (state?.revision === device.revision) return true`).
  - 발견은 인트로가 떠 있는 동안 돈다(앱 시작 직후 OS 해제 뒤).
  - 결과: 인트로가 떠 있는 실행에서 서버 목록이 바뀌어(예: 그 소재 끄기) 다시 맞추면, 떠 있던 그림이 남는다. 그 뒤 판이 같으면 다시 맞추지 않으므로 다음 판 변경까지 남는다(최대 5MB · 1개).
- 수정(웹만):
  1. `syncNativeIntroPool` 이 실제로 `sync` 를 보낼 때 그 순간 네이티브 인트로가 떠 있었으면(`getState().active === true`) 「인트로 끝난 뒤 한 번 더 맞추기」 표시를 남긴다.
  2. 네이티브 `done` 이벤트(`startNativeIntroBridge` 의 `e.type === "done"`)에서 표시가 있으면 마지막으로 보낸 같은 묶음을 **판 비교 없이 1번** 다시 보낸다. 이때는 인트로가 끝나 `showing` 보호가 풀려 있으므로 목록 밖 그림이 지워진다.
  3. 1번만 — 표시를 바로 지운다(반복 없음). 서버 요청 없음(마지막 묶음 재사용).
- 영향: 인트로가 뜬 실행 중 목록이 바뀐 경우에만 네이티브 저장 1번 추가(파일 쓰기·지우기, 백그라운드 스레드). 평소 실행(목록 그대로)에는 변화 없음.
- 시험(실패 재현): 가짜 플러그인 `getState → active:true` 상태에서 다른 판으로 `syncNativeIntroPool` → `done` 이벤트 → `sync` 가 같은 묶음으로 한 번 더 불린다. 고치기 전 실패(1번만) · 고친 뒤 통과. `active:false` 면 추가 호출 없음.

## 결함 3 — 기기 저장 실패를 성공으로 침 → **철회 (구현 중 재감사 2026-11-30)**

> 철회 이유(코드 확인): 네이티브 `sync` 는 그림 **1개만** 받지 못해도 `ok:false` 를 돌려주고(Android `return !anyFailed` · iOS 같음), 그때 기기 판을 비워 둔다(`revision = ""`) → 다음 발견에 판이 달라 다시 맞춘다. 웹이 이를 실패로 치면 다시 열기 발견의 30분 대기가 없어져, 실패가 이어질 때(예: 공개 그림이 지워짐) **앱으로 돌아올 때마다 `/api/launch-intro/live` 재요청 + 최대 5MB 재다운로드**가 된다(과다호출). 지금 동작(30분 대기 + 빈 판으로 재시도)이 맞다 — 결함 아님. 아래 원래 설계는 기록으로만 남긴다.

(원래 설계)

- 증거: `native-intro-client.ts` `syncNativeIntroPool` 이 `await plugin().sync(device); return true;` — 네이티브는 `{ ok: false }`(폴더 생성·목록 파일 쓰기 실패 등)를 돌려준다(Android `NativeIntroPlugin.sync` `r.put("ok", ok)` · iOS `runSync` `done(Bool)`). 웹은 이를 보지 않아 발견이 성공 시각을 남기고 다시 열기 발견이 30분 쉰다.
- 수정: `const r = await plugin().sync(device); return r?.ok !== false;` — 실패면 `false` → 발견이 성공 시각을 남기지 않아 다음 다시 열기에 다시 맞춘다(기존 설계 「결함 2 재감사 2026-11-27」 그대로).
- 영향: 저장 실패 때만. 응답 형식이 없는 예전 앱(`undefined`)은 지금처럼 성공.
- 시험(실패 재현): 가짜 `sync → {ok:false}` 이면 `syncNativeIntroPool` 이 `false` — 고치기 전 `true` · 고친 뒤 `false`.

## 진행 · 검증

1. 최신 main 에서 브랜치 → 세 수정 + 실패 재현 시험 3개(+ 기존 인트로 시험 전부)
2. 로컬 1회: `typecheck` · 인트로 vitest · eslint · `ci:static`
3. 독립 재감사 통과 → PR · 자동 병합 → 운영 배포 SHA 확인
4. 실기 확인(앱 처음 실행 2~3회, 시뮬레이터 우선 — 앱 저장 폴더를 직접 볼 수 있음):
   - 인트로가 떠 있는 동안 어드민에서 소재를 껐다 켬 → 인트로 끝난 뒤 앱 저장 폴더에 목록 밖 그림이 없음
   - 평소 실행에서 다시 맞추기 추가 호출 없음(운영 로그)
5. 보고: 원인·수정·검증·배포 SHA·남은 위험

## 이번 범위 밖 — 위험·참고 (보고만, 고치지 않음)

| 판정 | 내용 |
|---|---|
| 위험 | 인트로 목록 받기가 계속 실패하면 앱으로 돌아올 때마다 바로 다시 요청(간격 없음) — `discovery.ts` |
| 위험 | 웹 인트로 게시본이 다시 켜지면 `/api/launch-intro/live` 1번당 DB 3번 → 예산 2.0 초과 |
| 위험 | `/api/launch-intro/events` 가 요청 예산 표에 없음(`lib/perf/request-budget.ts`) |
| 위험 | 첫 화면 전에 인트로 그림을 메인 스레드에서 읽음(시간 미측정) |
| 위험 | 브라우저에서 올리기 마무리가 실패하거나 저장 전에 창을 닫으면 초안이 남음(서버가 모르는 경우) — 주기 정리 작업 없음 |
| 참고 | 아이폰 인트로의 「광고·건너뛰기·잠시만요」 문구가 코드 안 문자열(언어 규칙 위반, 이전부터) |
| 미확인 | Android 같은 실행 ID 로 인트로 발견 2번(47번 중 3건) — 원인 확인 못 함 |

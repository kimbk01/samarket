# 배포 계약 (SSOT · Owner 2026-12-03)

> Owner 2026-12-03: 「배포를 무조건 막는 부분이 아니다, 정확히 규정을 만들고, 규정을 지키는 부분을 원하는 부분이다, 규정만 지킨다면 얼마든지 배포해도 된다」

main 병합 1회 = 운영 배포 1회(Vercel Production 빌드, 유료). **횟수 상한은 없다.** 아래 계약을 지킨 PR 만 병합된다.
절차(브랜치·검증·자동 병합·Redeploy·장애 복구)는 AGENTS.md 「개발 프로세스」, **무엇을 배포해도 되는가**는 이 문서가 정한다.

## 왜 만들었나 (git·Vercel 조회)
- 11-26~12-03 하루 main 병합 20~44회, 12-02 운영 빌드 34회.
- 승인 단계마다 병합(정보공유 1~6단계 PR 6개, 텔링 1~5단계), 병합 뒤 재감사 결함을 새 PR 로 재병합(디픽 관리자 4회·거래 관리자 4회).
- 설계·감사 보고서(`docs/audit/**`)가 12-01 이후 코드 PR 40건 이상에 섞여 main 에 올라감.
- 문서 규정만 있었고 병합 시점에 검사하는 장치가 없었다.

## 1. PR 본문 계약 블록 (필수)
PR 본문에 아래 블록을 그대로 채운다(`.github/pull_request_template.md`). `<…>` 가 남은 칸은 빈 칸으로 본다.

```
<!-- deploy-contract -->
- 작업: <영문 작업 이름, 같은 작업은 끝까지 같은 이름 — 예 info-share-admin>
- 지시: <Owner 지시 원문 「…」 YYYY-MM-DD>
- 단계: <완료 — 중간 단계면 병합하지 않는다>
- 배포 구분: <웹 / DB / 네이티브 — 실제 파일과 일치>
- 로컬 검증: <최종 HEAD typecheck:build PASS · vitest n PASS · eslint PASS>
- 재감사: <병합 전 완료 / 해당 없음>
- 운영 DB: <해당 없음 / 적용 완료 HH:MM PHT>
- 통화 승인: <해당 없음 / Owner 승인 「…」 YYYY-MM-DD>
- 규정 변경: <해당 없음 / Owner 지시 「…」 YYYY-MM-DD>
- 코드 없음: <해당 없음 / Owner 요청 「…」 YYYY-MM-DD>
- 후속: <없음 / #이전PR 원인 …>
<!-- /deploy-contract -->
```

## 2. 계약 조항
| 조항 | 내용 | 검사 |
|---|---|---|
| 2-1 설계안 금지 | 설계·감사 보고서·시안(`docs/audit/**`, `*.html`)은 저장소에 올리지 않는다. 로컬 파일·Artifact 로 Owner 에게 보이고 승인받는다. 구현 PR 에는 코드와 그 코드가 지키는 계약 문서(`docs/*-ssot.md` 등)만. | CI·훅 |
| 2-2 코드 없는 단독 배포 금지 | 화면·서버 코드 없는 PR(문서·테스트·스크립트·CI·네이티브만)은 같은 작업의 코드 PR 에 넣는다. Owner 가 따로 요청한 경우만 `코드 없음:` 원문. | CI |
| 2-3 단계 작업은 마지막 1회 | 승인 단계마다 병합하지 않는다. 같은 PR(브랜치)에 단계 커밋을 쌓고 `단계: 완료` 일 때 1회 병합. 단계 사이 화면이 깨지지 않게 묶는다. | CI |
| 2-4 같은 작업 1회 | 재감사는 병합 전에 하고 결함은 같은 PR 에. 같은 `작업` 이름이 이미 병합됐으면 결함 후속만 허용 — `후속: #이전PR 원인` 을 적고 완료 보고 맨 앞에 쓴다. 작업 이름을 바꿔 피하면 허위 보고. | CI |
| 2-5 통화 | 통화 경로 변경은 통화 변경 규정 3번 Owner 승인 원문·날짜. 통화는 다른 작업과 묶지 않는다. | CI |
| 2-6 DB | `supabase/` 변경은 Owner 승인 뒤 운영 DB 적용 완료를 먼저 하고 `운영 DB: 적용 완료`. | CI |
| 2-7 계약 변경 | 이 문서·검사 스크립트·`.github/workflows/`·AGENTS.md 변경은 Owner 지시 원문. CI 는 main 판 검사를 쓰므로 PR 안에서 검사를 약하게 고쳐도 그 PR 에는 적용 안 됨. | CI |
| 2-8 운영 배포 경로 | main 병합만. `vercel --prod`·deploy·redeploy·promote·rollback(CLI·MCP), `gh pr merge --admin` 금지. 장애 롤백은 Owner 가 Vercel 화면에서. | 훅 |
| 2-9 한 번에 푸시 | 로컬 검증 PASS 뒤 한 번에 푸시(푸시마다 CI 1회). 설계 단계에서 브랜치·PR 을 만들지 않는다. | 규정 |

## 3. 강제 방법
1. **CI `deploy-contract` job** (`.github/workflows/ci.yml`, `ci-ok` 에 포함) — `ci-ok` 가 main 보호 규칙의 필수 검사라서 Claude·Cursor·클라우드·GitHub 화면 병합 모두 계약을 어기면 병합 불가. 본문을 고친 뒤에는 실패한 job 만 다시 실행(`gh run rerun <run-id> --failed`).
2. **로컬 훅** `~/.claude/hooks/dibay-deploy-guard.mjs`(사용자 설정 PreToolUse · 이 Mac 모든 세션) — 병합·자동 병합 등록 직전에 같은 계약을 main 판 검사 스크립트로 검사해 CI 를 돌리기 전에 거부. CLI·MCP 배포·`--admin`·설계안 푸시·훅 수정도 거부.
3. 검사 코드 `scripts/ci/check-deploy-contract.mjs` · 시험 `scripts/ci/check-deploy-contract.test.mjs`.

## 4. 보고
완료 보고 첫 줄 `[배포 구분]` 다음에 `작업` 이름과 병합 PR 번호를 적는다. `후속` 이 있으면 맨 앞에 적는다(허위·추측 보고 금지 6번).

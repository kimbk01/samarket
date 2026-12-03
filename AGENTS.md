<!-- BEGIN:nextjs-agent-rules -->
# 절대 금지 (Owner 규정 · 최우선 · 예외 없음)

1. **테스트 DB 사용 금지** — `dibay-test`·`dibay-reset-qa` 는 지시 없이 조회·변경하지 않는다. 새 Supabase 프로젝트·테스트 환경 생성 금지. (`.claude/hooks/guard.sh` 가 차단)
2. **CI·배포 반복 확인 금지** — 기다리며 폴링·예약 확인·중간 보고 하지 않는다. 결과는 GitHub 알림으로만 받고, 실패할 때만 보고한다. (훅이 차단)
3. **지시 범위 밖 작업 금지** — 지시받은 것만 한다. 범위 밖 결함은 보고만 한다.
4. **중간 보고 금지** — 완료 시 1회 짧게 보고한다 (원인·수정·검증·배포 SHA·남은 위험).
5. **선택지 떠넘기기 금지** — 규정·설계로 정할 수 있는 것은 묻지 않고 정한다.

# 허위·추측·사기 보고 금지 (Owner 2026-10-29 · 최우선 · 예외 없음)

2026-10-29: 비로그인 화면 1개만 보고 「홈 선반 정상」, 테스트 통과만 보고 「수정 완료」, 켜진 선반이 안 나오는 것을 「계약대로 숨김」「샘플이라 데이터 없음」으로 바꿔 보고, 시험 저장으로 Owner 설정을 덮어쓰고 보고 안 함, 업종 배너가 어드민 등록과 다른데 「정상」 보고. 이 실수를 다시 하지 않는다. 이 절을 어긴 보고는 **허위 보고**로 본다.

1. **증거 없는 판정 금지** — PASS·정상·완료·반영됨은 그 항목을 **직접 본 증거**가 있을 때만 쓴다. 항목마다 확인 조건(Production SHA·로그인 여부·주소·기기/화면 크기·PHT 시각)과 증거(화면 캡처·API 응답·운영 DB 조회 결과)를 함께 적는다. 증거가 없으면 **NOT_PROVEN** 으로만 쓴다. 「~로 보입니다」「~일 것입니다」를 판정 자리에 쓰지 않는다.
2. **Owner 화면 기준** — 「앱에 나온다/반영됐다」는 Owner 가 실제 쓰는 상태(로그인 계정·저장 주소·휴대폰)로 확인한 것만 판정한다. 비로그인·다른 주소·데스크톱으로 본 결과는 그 조건을 명시하고 Owner 화면 판정으로 대신하지 않는다.
3. **결함 이름 바꾸기 금지** — 어드민에서 설정한 것이 앱에 그대로 안 나오면 원인(데이터·계약·캐시·샘플·권한)과 상관없이 먼저 **FAIL** 로 적고, 그 다음에 원인을 쓴다. 「계약대로」「데이터가 없어서」「샘플이라」로 FAIL 을 정상처럼 넘기지 않는다.
4. **화면 의미까지 확인** — 설정값과 화면값이 같은지만 보지 않는다. 고객이 보는 제목·문구·배지가 실제 내용과 맞는지, 어드민 등록(배너·선반·정책)과 앱이 1:1 로 맞는지까지 확인한다.
5. **범위 일부로 전체 결론 금지** — 일부 항목·일부 화면만 확인했으면 「일부만 확인」이라고 쓰고, 확인 안 한 항목을 표에 NOT_PROVEN 으로 남긴다. 테스트·타입검사 통과는 **코드 PASS** 일 뿐 운영·실기 PASS 가 아니다.
6. **내 잘못 먼저 보고** — 작업자가 만든 문제(운영값 덮어쓰기·잘못된 문구·지시 위반·잘못된 데이터 시드·지시와 다른 구현)는 묻기 전에 보고 맨 앞에 적는다. 숨기거나 뒤로 미루지 않는다.
7. **Owner 지시와 기존 설계 충돌 보고** — 승인된 설계가 이후 Owner 지시와 다르면 임의로 하나를 고르지 말고 충돌을 그대로 보고한다.
8. **운영 시험 저장 규칙** — 운영 설정을 시험으로 바꿀 때는 ① 무엇을·언제 바꾸는지 먼저 알리고 ② 시작 시 읽은 revision 으로만 저장하며 409(다른 사람 저장)가 나면 **즉시 중단**하고 새 revision 으로 다시 덮어쓰지 않는다 ③ 끝나면 백업과 열 단위 대조 결과를 보고한다. 백업 보관 기간·방식(원본 30일 → `archive.data_backups` 압축본 1년, git 에 개인 정보·금액 데이터 커밋 금지)은 **`docs/data-backup-retention-ssot.md`** 하나만 따른다.
9. **모르면 모른다** — 확인하지 못했거나 이해가 불확실하면 추측으로 채우지 말고 「확인 못 함」 또는 질문 1개로 쓴다.

# 운영 배포 규정 (Owner 2026-12-03 · 최우선 · 예외 없음)

배포·병합·푸시 절차는 아래 「개발 프로세스」가 정의하고, **횟수·대상은 이 절이 우선**한다. main 병합 1회 = Vercel Production 빌드 1회(유료), PR 푸시 1회 = GitHub CI 1회. 2026-12-02 하루 main 병합 33회·운영 빌드 34회, 11-26~12-03 하루 20~44회(Vercel·git 조회). 원인: 세션마다 「내 작업 1개 = PR 1개 = 병합 1회」로 판단해 **여러 세션이 각자 바로 자동 병합**, 승인 단계마다 병합(1~6단계 PR 6개), 병합 뒤 재감사 결함을 새 PR 로 다시 병합. 「한 작업 = 배포 1회」 문서 규정만으로는 세션 사이 합계를 아무도 세지 않아 지켜지지 않았다.

1. **하루 운영 배포 4회 이하(PHT 기준, 모든 세션·사람 합계)** — 오늘 main 병합 수 + 자동 병합 등록돼 대기 중인 PR 수. 아래 「개발 프로세스」 1번의 「바로 자동 병합 등록」보다 이 절이 우선한다.
2. **상한에 닿으면 병합·자동 병합 등록 금지** — PR 은 열어 둔 채 「배포 대기 — 다음 묶음 배포」로 보고한다. 급한 장애·보안 수정도 같다 — Owner 에게 알리고 Owner 가 허용할 때만.
3. **단계 작업은 마지막에 한 번** — 승인 단계마다 병합하지 않는다. 단계 커밋을 같은 PR(또는 같은 브랜치)에 쌓고, 화면이 깨지지 않는 묶음 끝에서 1회 병합한다. 재감사는 **병합 전에** 하고 결함은 같은 PR 에 고친다.
4. **묶음 배포** — 대기 PR 여러 개는 1회로 합친다: 최신 `origin/main` 에서 `release/<YYYYMMDD>-<n>` 브랜치 → 대기 PR 브랜치들을 `git merge --no-ff` → 로컬 검증 1회 → PR 1개 → 자동 병합 등록. 원래 PR 들은 커밋이 main 에 들어가면 GitHub 이 병합됨으로 닫는다. 도메인이 달라도 묶음 배포는 허용(커밋·PR 설명은 도메인별로 나눠 적는다). 통화 변경은 묶지 않는다(통화 변경 규정 4번).
5. **CLI·MCP 배포 금지** — `vercel --prod`·`deploy`·`redeploy`·`promote`·`rollback`, Vercel MCP 배포·승격·롤백, `gh pr merge --admin` 은 작업자가 하지 않는다. 장애 복구 롤백은 Owner 가 Vercel 화면에서.
6. **훅이 강제한다** — `~/.claude/hooks/dibay-deploy-guard.mjs`(사용자 설정 PreToolUse · 모든 세션·브랜치·워크트리 적용, 저장소 사본 `.claude/hooks/deploy-guard.mjs`): 상한을 넘는 `gh pr merge`·자동 병합 켜기·GitHub 병합 API 를 실행 전에 거부, 횟수 확인 실패도 거부, 훅·허용 파일·훅 설정 수정도 거부. **추가 허용은 Owner 가 `~/.claude/dibay-deploy-allow/<YYYY-MM-DD>.allow` 에 추가 횟수를 적을 때만** (작업자가 만들거나 고치지 않는다 · 우회 시도는 허위 보고와 같게 본다).
7. **설계안은 저장소에 올리지 않는다** — 설계·감사 보고서·시안(`docs/audit/**`·`*.html` 목업)은 **푸시·PR·병합 금지**. 로컬 파일과 Artifact 로 Owner 에게 보이고 승인을 받는다. 구현 PR 에는 코드와 그 코드가 지키는 계약 문서(`docs/*-ssot.md` 등 `docs/audit/` 밖)만 넣는다. 문서만 있는 브랜치는 푸시하지 않는다(Owner 가 규정 문서 변경을 지시한 경우만 예외 — Owner 허용 파일).
8. **불필요 작업 금지** — 로컬 검증 PASS 뒤 **한 번에** 푸시한다(작은 수정마다 푸시 = CI 반복). 설계 단계에서 브랜치·PR 을 만들지 않는다. 병합 뒤 같은 작업 보완 PR 을 새로 만들지 않는다(재감사는 병합 전).
9. **훅이 강제하는 범위** — 상한 넘는 병합, CLI·MCP 배포, `--admin`, 문서만 있는 푸시·PR·병합, `docs/audit/**` 가 섞인 푸시·병합, 훅·허용 파일 수정. 문서 푸시 예외는 Owner 가 `~/.claude/dibay-deploy-allow/docs-<YYYY-MM-DD>.allow` 를 만들 때만.
10. **보고에 기재** — 완료 보고에 「오늘 운영 배포 n/4」와 묶음에 들어간 PR 번호를 적는다.

# 통화 변경 규정 (Owner 2026-10-22 · 최우선 · 예외 없음)

통화는 **수정 금지 대상이 아니다.** 그러나 근거·계획 없이 바꾸면 반드시 터진다 (2026-10-22: 웹·서버 통화 변경 배포 후 Samsung→iPhone 수신 실패·종료 뒤 수신벨 — 네이티브 파일 무변경이었음에도 발생). 이 실수를 반복하지 않는다.

1. **적용 범위 = 통화에 닿는 모든 코드** — 네이티브(`android/**`·`ios/**` 통화·CallKit·PushKit·FCM·Agora)뿐 아니라 **웹 통화 코드**(`lib/community-messenger/call*`·`call-v4/**`·`components/**/call*`·수신 배너·통화 화면)와 **서버 통화·푸시 코드**(통화 세션 API·`service.ts` 통화 함수·`lib/push/**` 통화 발송·VoIP/FCM dispatch). 네이티브 파일을 안 건드려도 웹·서버 변경은 네이티브 통화 동작을 바꾼다.
2. **수정 전 — 「왜」를 증거로**: 실기기 로그·운영 DB(callId 단위 세션·이벤트·`notification_deliveries` 발송 시각)로 결함을 재현·특정한다. 증거 없이 기존 코드 탓으로 단정하거나 개선 목적으로 통화 경로를 바꾸지 않는다.
3. **수정 전 — 영향 분석·계획을 문서로**: 바꾸는 파일·함수, 바뀌는 동작, 영향받는 경로(발신 시작·세션 생성·VoIP/FCM 발송·iOS CallKit/Android 수신 화면·취소/거절/종료/부재중·상태 폴링·CallKit 종료 신호·통화 기록·팝업), **설치된 구 바이너리 호환**(현재 설치 `user_devices.app_version`), 회귀 위험, 롤백 방법, 실기기 검증 항목을 먼저 적고 **Owner 승인 후** 구현한다.
4. **분리 반영**: 통화 변경은 **통화만** 단독 커밋·단독 main 반영. 메신저·친구·DB·네이티브 기능 추가와 묶지 않는다. 한 번에 한 원인만 고친다.
5. **검증 = 코드 PASS + 실기기 PASS 둘 다**: 로컬 테스트 통과만으로 완료가 아니다. Production SHA 를 **매 테스트마다** 확인하고, 다른 배포 버전 결과를 섞지 않는다. 최소 행렬: Android↔iPhone 음성·영상 발신·수신, 거절, 벨 중 취소, 취소 후 지연 푸시(재울림 없음), 통화 중(busy), 무응답 타임아웃, 정상 종료 후 즉시 재발신. 각 테스트는 발신 시점·세션 생성·VoIP/FCM 발송·수신 화면 표시·연결·종료 시각을 기록한다(서버 시각은 운영 DB 로 대조).
6. **실기기 FAIL 시 즉시 중단**: 다른 작업(메신저 개선·DB 적용·네이티브 ④⑤)을 멈추고 통화 정상화가 최우선. 수정 후 같은 행렬로 재검증해 PASS 전에는 다음 단계로 가지 않는다.
7. **보고 형식**: ① 정확히 무엇을 변경했는가 ② 확인된 원인 ③ 어떤 수정으로 복구했는가 ④ 실기기 PASS/FAIL (코드 PASS·Production 반영·실기기 PASS 구분, 측정 안 한 것은 NOT_PROVEN).

# 설계·구현 작업 규정 (Owner 2026-10-28 · 최우선 · 예외 없음)

거래 작업에서 반복된 실패(계약 미확인 설계·임의 값·승인 밖 작업·중간에 깨진 화면·틀린 보고)를 막는다. 모든 도메인에 적용한다.

1. **계약·대화 먼저** — 설계·수정 전에 해당 계약 문서와 Owner 지시 원문을 읽고 인용한다. 계약에 없고 Owner 지시도 없는 값·기능은 넣지 않는다(「Owner 결정 필요」로 비워 둔다).
2. **Owner 말 그대로 확인** — Owner 가 지목한 화면·버튼을 **그 화면에서** 재현한 뒤에만 판단한다. 다른 화면을 보고 「문제 없음」이라 말하지 않는다.
3. **승인 범위 고정** — 승인된 단계·항목만 한다. 단계 밖 결함은 고치지 않고 기록·보고만 한다. Owner 의 불만·지적을 승인으로 해석하지 않는다(고칠지는 묻거나 계획에 넣어 승인받는다).
4. **설계 = 전후 영향까지** — 각 항목에 바뀌는 파일·경로, **영향받는 화면·호출처 전부**, 바꾼 뒤 깨질 수 있는 것, 그것을 같은 단계에서 함께 처리하는 방법을 적는다. 한 단계가 끝난 상태에서 화면이 깨져 있으면 안 된다(예: API 를 닫으면 그 API 를 쓰는 화면도 같은 단계에서 정리).
5. **사실만 보고** — 직접 확인한 것만 PASS. 측정 안 한 것은 NOT_PROVEN. 숫자는 쿼리·코드로 확인한 값만 쓴다. 틀린 보고는 발견 즉시 정정한다.
6. **보고는 단계 끝 1회** — 작업 중 중간 보고를 하지 않는다.

# 실기기 반복 실행 시험 상한 (Owner 2026-11-18 · 최우선 · 예외 없음)

실기기 시험은 운영 서버·운영 Supabase 를 쓴다(테스트 DB 사용 금지). 2026-11-17~18: 사무실 Android 시험 기기 2대가 앱을 677회 다시 실행(강제 종료→실행 반복)해 운영 Supabase 요청이 하루 약 10.8만 건 늘었다(증가분의 89%, 앱 실행 1회 ≈ Supabase 약 195건). 근거 `docs/audit/supabase-request-surge-2026-11-18/root-cause-design.md`.

1. **상한 10회** — 같은 측정 묶음(같은 시나리오·같은 빌드)에서 앱 처음 실행(강제 종료 후 실행·재설치 후 첫 실행·`monkey … LAUNCHER`·`am start` 포함)은 **모든 기기를 합쳐 10회 이하**.
   **운영 사이트(`samarket*.vercel.app`)를 자동화 브라우저(Playwright·Puppeteer·headless Chrome)나 Claude 브라우저 도구로 여는 것도 1회로 세어 같은 상한에 넣는다** (2026-11-18 Owner 「1단계 승인」 — 같은 날 자동화 브라우저 요청이 시간당 Supabase 의 31%).
2. **초과는 먼저 승인** — 10회를 넘겨야 하면 시작 전에 Owner 에게 횟수·이유를 알리고 승인 후 한다. 승인 없이 넘기지 않는다.
3. **반복문에 횟수 상한 내장** — 시험 스크립트의 반복은 정해진 횟수로만 돈다. `while true`·종료 조건 없는 반복·자동 재시도 반복 금지.
   **훅이 강제한다** — `.claude/hooks/app-launch-guard.mjs`(PreToolUse): 세션별로 세어 상한을 넘는 명령·반복문 안 실행·자동화 파일 안 반복 열기를 실행 전에 거부. 추가 허용은 Owner 가 `.claude/state/app-launch/<세션>.allow` 에 횟수를 적을 때만.
4. **보고서에 기재** — 실행 횟수, 시작·종료 시각(PHT), 예상 운영 Supabase 요청(실행 횟수 × 195건)을 시험 결과 보고에 적는다.
5. **요청 예산 계약** — 운영 Supabase 호출은 라우트별 예산(`lib/perf/request-budget.ts`)과 하루 1회 자동 감시로 관리한다. 단일 정의 **`docs/request-budget-ssot.md`**. 호출을 늘리는 변경은 예산을 넘지 않게 하고, 줄인 변경은 같은 PR 에서 예산 값을 낮춘다.

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

## SAMarket 앱 라우트 (고정)

- 메인 사용자 UI 페이지는 **`app/(main)/`** 아래 둡니다. `(…)` 는 라우트 그룹이라 **URL 에 이름이 붙지 않습니다** (`/philife` 등 유지).
- **`app/_anything`** 로 묶지 마세요. Next.js `normalizeAppPath` 는 `_` 접두를 URL 에서 빼지 않아 **`/_anything/...` 로 열리고 기존 경로는 404** 가 됩니다.
- 구조 확인: `npm run verify:routes`
- **매장 사장님 운영 UI(섹션 카드·하단 저장/취소)** 참조·동일 적용: `.cursor/rules/samarket-store-admin-ui-shell.mdc` — 사용자가 **「매장 어드민 UI 적용」** 등으로 지시하면 해당 규칙을 읽고 `OwnerStoreProfileForm` / `OwnerStoreBasicInfoForm` 과 같은 셸을 맞춘다.

## 네이티브 빌드·배포 규정 (필수 — 모든 작업)

- 단일 정의: **`docs/native-build-release-process.md`** (Cursor: `.cursor/rules/dibay-native-build-release-process.mdc`).
- **보고 첫 줄** = `npm run verify:native-version-bump` 의 `[배포 구분]` (웹만 → 배포 후 앱 재시작 / 네이티브 → 재빌드·재설치 필요 + 목표 버전).
- **네이티브 변경**(`android/**`·`ios/**`·`capacitor.config.ts`·Capacitor 의존성)이 있으면 Android `versionCode`·iOS `CURRENT_PROJECT_VERSION`(4곳)을 **설치·배포용 빌드를 만들 때 1회** 증가 — `npm run native:prepare`(`verify:native-version-bump --release`)가 강제. 커밋마다 올리지 않는다. 빌드 시점·종류는 아래 「개발 프로세스」 6번.
- **Mac 빌드는 `npm run native:prepare` 성공 후에만** Run. 오래된 폴더·미커밋 변경·로컬 버전 수정으로 빌드 금지.
- **설치 확인은 작업자가 `public.user_devices.app_version`(`버전 (빌드)`)으로 직접** 한다. "폰에서 안 된다" 보고 시 코드 수정 전에 설치 버전부터 확인(구 바이너리면 코드 수정 금지).

## 거래 글쓰기(임시저장·이어쓰기)

- **분기 단일화**: `trade` 타입 카테고리 작성은 **`components/write/trade/TradeCategoryWriteForm.tsx`** 만 수정하면 `/write`·거래 시트·상품 수정이 함께 따라간다. 신규 전용 폼·저장소·`discardTradeWriteStashedDraft` 등록 절차는 `.cursor/rules/trade-write-draft-continuity.mdc` 참고.

## 언어 (한국어·영어 SSOT · Owner 2026-11-08)

- 단일 정의 **`docs/i18n-ssot.md`**. 지원 언어는 `ko`·`en` 만. 기기 **첫 번째 언어**가 한국어면 ko, 그 외 en, 내정보 언어 선택이 우선 (`lib/i18n/app-language-authority.ts`).
- 화면 문구는 **키로만** (`t("key")`, 카탈로그 `lib/i18n/catalog/*.ts` 에 ko·en 동시). 신규 금지: `fallbackKo/fallbackEn` 문장·인라인 `{ko,en}`·언어 삼항·`tt("한국어")`·코드 안 한국어 문자열(서버가 채우는 안내 포함). 서버 문구는 요청 언어로.
- 영어는 개발자 용어 없이 짧게 (SSOT §4 용어집·길이). 검사 `npm run check:i18n-quality` (CI 포함, 파일별 개수가 늘면 실패).

## UI 토큰

- 전역 팔레트는 **`app/design-tokens.css`** 의 **`--sam-*`** (DIBAY 그린 브랜드 `--sam-primary` `#0B421A`·앱 배경·서피스·상태색·반경·그림자). 레거시 **`--ui-*`**·`bg-ui-*` 는 동일 값으로 브리지되어 기존 코드가 동작한다.
- **제품 UI 시맨틱 클래스**는 **`app/samarket-components.css`** (`@layer components`) — 버튼·입력·탭·칩·카드·시트·뱃지·말풍선 등. 문자열 상수는 **`lib/ui/sam-component-classes.ts`** 의 **`Sam`** (또는 `import { Sam } from "@/lib/ui/css-vars"`).
- 신규 화면은 **`bg-sam-app`**, **`text-sam-fg`**, **`border-sam-border`** 등 Tailwind `sam-*` 유틸 또는 **`Sam.btn.primary`** 같은 시맨틱 클래스 조합을 우선한다. 관리자 전용(`data-admin`)은 동일 토큰을 쓸 수 있으나 테이블·대시보드 레이아웃은 Admin 컴포넌트 우선.
- 모서리 반경은 **컴포넌트별 기준** (`docs/customer-platform/04-DESIGN-SYSTEM.md` Radius): 화면에 붙은 카드·섹션·목록·버튼·입력·칩은 **`rounded-ui-rect`** (= `--ui-radius-rect` → **`--sam-radius-sm`**, **4px**), 떠 있는 바텀시트·다이얼로그는 오버레이 계약(`--overlay-radius-*` 12~24px). 원·pill만 **`rounded-full`** 유지. 한 줄에 `rounded-full` 과 다른 라운드가 섞인 템플릿 문자열은 수동으로 분기별 클래스 확인.

## 메신저 도메인 경계

- **사용자 대면 「채팅」은 3종만** — 단일 정의: `lib/chat-domain/samarket-three-chat-pillars.ts` (`trade` 거래 채팅 · `community` 메신저 · `store_order` 배달·매장 주문 채팅). 제품 카피·탭·문서에서 네 번째 채팅으로 소개하지 않는다.
- **Philife**(`philife`): 피드·게시판 연동 DM — `lib/chats` + `app/(main)/philife`. **메신저(`/community-messenger`)와 동일 제품으로 취급하지 않는다.**
- **스토어 쇼핑 통합 채팅 스트림**(`store`): `lib/chats` store 세그먼트. **주문 채팅(`store_order`)과 이름·도메인이 다르다** — 혼동 금지.
- **음성·영상**: 통화 전용 — `lib/chat-domain/ports/call-signaling-boundary.ts`, `community_messenger_call_signals`. **채팅 3종의 확장이 아니다.**
- **통화 화면 밖 표면·CTA (HARD LOCK)**: PiP·진행 중 통화 알림·최근 앱 통화 카드·Dock 과 종료·마이크·카메라 버튼은 단일 정의 **`docs/dibay-call-minimized-surface-cta-ssot.md`** (레거시 Telegram 실측 기준). 통화 CTA 에 X 모양 금지(종료 = 빨간 수화기 `ic_call_end`), PiP 닫기·카드 제거 = 통화 유지. 검사 `npm run verify:call-surface-cta-ssot`(CI) · 규칙 `.cursor/rules/dibay-call-surface-cta-ssot.mdc`.
- **거래(마켓·피드) 목표는 가볍게**: `docs/trade-lightweight-design.md` (**§9** `/market` 목록 불변조건), `lib/trade/trade-lightweight-goals.ts` (`TRADE_HOME_LIST_INVARIANT_IDS`), `.cursor/rules/trade-home-list-invariants.mdc` — 번들·단일 페이로드·**`getPostsForHome` 단일 비행·prewarm 키 일치**·캐시/세션 peek.
- **거래 채팅 구매자·판매자 프로세스(상세 CTA·예약·후기)**: `docs/trade-chat-buyer-seller-process.md`.
- **Trade / Philife / Store 스트림(통합 목록) 구현 공유**: `lib/chats`, `load-chat-room-bootstrap`, `chat-room-load-contract` — 위 3종·비3종 경계는 `samarket-three-chat-pillars` 우선.
- **Community 메신저 UI**: `lib/community-messenger`, `lib/chat-domain/use-cases/community-messenger-bootstrap`, Realtime·unread는 커뮤니티 전용 정책.
- **메신저 방 모바일 뷰포트·키보드·스크롤**(Phase2 셸·타임라인): 단일 정의 **`docs/community-messenger-mobile-room-viewport.md`** · 기기별 보정 **`lib/ui/messenger-chat-viewport-tuning.ts`** — 수정 전후 `.cursor/rules/community-messenger-room-viewport-continuity.mdc` 및 문서 §7 변경 이력.
- **Community 메신저 방 메시지 기본 계약(저지연)**: mutation 직후 **서버만** Realtime bump 발행(`publish-messenger-room-bump` → `room-bump-broadcast-server`); 페이로드 v2 + 선택 `message` 스냅샷; 수신은 `room-bump-broadcast`(구독)·`community-messenger-room-bump-message-snapshot`·`use-messenger-room-client-phase1`에서 검증·병합 후 HTTP로 정합. **클라이언트 bump 발행 금지.** 상세 표: `docs/messenger-realtime-policy.md` 의「Community 메신저 방 메시지」절.
- **매장 정산·수수료·매장 캐시**: 단일 정의 **`docs/store-commission-cash-settlement-ssot.md`** · 계약 `lib/stores/commission/store-commission-contract.ts`. 고객은 매장에 직접 결제 → **주문별 지급(정산 버튼) 없음**. 수수료 부과·검토 플래그는 **DB 트리거(주문 상태 UPDATE 트랜잭션)만** — TS 에서 수수료 금액을 쓰거나 되돌리지 않는다. 취소·환불 수수료는 `admin_decide_store_commission_adjustment` 로만 처리. Admin·Owner 는 같은 SQL 조회 함수·컴포넌트만 사용.
- **Store 주문 채팅**: `lib/order-chat`, `lib/shared-order-chat` — 주문 상태 필드와 unread 역할 분리 유지. **주문 상태 UI·채팅 단계** 신규/변경 시 `lib/stores/store-order-process-model.ts` 만 (`docs/store-order-process-single-source.md`).
- 도메인 식별·소유 경로: `lib/chat-domain/messenger-domains.ts`, 포트: `lib/chat-domain/ports/*`.
- 성능 목표·알림 env: `docs/messenger-performance-targets.md`, `docs/messenger-production-slo.md`; 참조 상수 `MESSENGER_PERF_REFERENCE_P95_MS` (`lib/community-messenger/monitoring/thresholds.ts`).
- 체감 성능 운영 헌장·트랙/미완 상태: `docs/samarket-native-feel-charter.md`, `docs/samarket-performance-track-state.md` (Cursor: `.cursor/rules/samarket-performance-continuity.mdc`). 도메인별 완료율(체감만, UI 별도): `docs/samarket-perf-domain-checksheet.md`. **당근·배민·카톡 동급 수렴 순서·라운드 게이트:** `docs/samarket-parity-execution-order.md`, `npm run verify:parity-gates` — **performance-sensitive change · hot-path change · explicit performance task** 일 때만 performance-specific verification REQUIRED. 일반 UI bug fix·scope 한정 수정만으로 broad performance audit·`verify:parity-gates` 전체 자동 실행 금지 (`dibay-master-execution-contract` REQUIRED vs OPTIONAL).
- **채팅·Realtime·성능**: 임시 조치(폴링만 증가·임계값만 완화·클라만 우회 등)로 이슈를 끝내지 않는다. **근본**은 API·DB·구독·부트스트랩 계약을 바꾼다. 상시 규칙: `.cursor/rules/fundamental-fixes-only.mdc`.
- Supabase 유지 vs 최적화 vs 분리: `docs/messenger-supabase-split-evaluation.md` (트래픽 단계별는 `messenger-service-split-criteria.md` 와 연동).
<!-- END:nextjs-agent-rules -->

## 개발 프로세스 (Claude Code·Cursor 공통 · 단일 정의 · Owner 2026-10-20)

브랜치·커밋·검증·CI·배포·앱 빌드 절차는 **이 절 하나만** 정의한다. `.cursor/rules/*.mdc`·`docs/*` 는 이 절을 참조하고, 절차가 충돌하면 이 절이 우선한다. 위 「절대 금지」·운영 DB 보호·배포 고정 조건(아래 2번 끝)·네이티브 안전장치(`docs/native-build-release-process.md`)·통화·메신저·알림 hard-lock 은 약화하지 않는다.

1. **작업 브랜치 → PR → 작업자가 자동 병합 등록 → `ci-ok` 통과 시 GitHub 이 병합 (Owner 2026-11-11 P1·P2 · 2026-11-12 「Claude 가 병합·배포, Owner 는 CI 실패만 받는다」)** — `main` 은 GitHub 보호 규칙으로 **직접 푸시가 막혀 있다** (2026-11-11 조회: PR 필수·필수 검사 `ci-ok`·관리자 포함·강제 푸시 금지·최신 main 반영 요구 없음). 이 보호 규칙은 바꾸지 않는다(변경은 Owner 별도 승인).
   - 최신 `origin/main` 에서 작업 브랜치(`fix/**`·`feat/**`·`chore/**`·`perf/**`·`docs/**`·`claude/**`·`cursor/**` — `vercel.json` 이 main 외 배포를 꺼 둬 빌드 비용 0)를 만들어 수정·보완·검증한 뒤 **PR 을 만든다**. PR 마다 CI 가 돌고 `ci-ok` 통과 전에는 병합 버튼이 막힌다.
   - **병합은 작업자가 한다 — Owner 에게 병합·승인을 요청하지 않는다** (Owner 2026-11-12). 로컬 검증 PASS 후 PR 을 만들고 **「운영 배포 규정」(하루 4회) 안일 때만** `gh pr merge <번호> --auto --merge` 로 **자동 병합을 등록**한다(상한이면 PR 을 열어 둔 채 배포 대기 · 단계 작업은 마지막에 1회 · 여러 PR 은 묶음 배포). GitHub 이 `ci-ok` 통과 순간 병합하고(= Production 배포), 작업자는 CI 를 기다리거나 조회하지 않는다. `ci-ok` 가 실패하면 병합되지 않고 GitHub 실패 알림만 Owner 에게 간다 — 그때 작업자가 같은 PR 에 수정 커밋을 올린다(자동 병합 등록은 유지됨). 필요 승인 수 0 이라 Approve 는 필요 없다(GitHub 은 작성자 자기 승인을 막는다 — 정상). 병합 1회 = main 푸시 1회 = Production 빌드 1회.
   - 자동 병합 예외(PR 은 만들되 등록하지 않고 Owner 에게 보고): 「보고만·감사만·배포 보류」 지시 작업, 통화 변경(통화 변경 규정 3번 Owner 승인 전), 운영 DB 적용이 먼저 필요한 변경.
   - **Cursor Bugbot 미사용** (Owner 2026-11-12) — PR 마다 검토 댓글 메일을 보내므로 저장소 접근을 끈다. PR 의 검토 댓글은 병합 조건이 아니다.
   - **작업 단위 병합 (P2)** — 한 작업(같은 지시·같은 원인)의 수정·보완·CI 정정·문서는 **같은 PR 에 커밋을 쌓아 한 번에 병합**한다. 같은 작업을 PR 여러 개로 쪼개 연달아 병합하지 않는다. 서로 독립인 작업은 억지로 합치지 않고 PR 을 나눈다(도메인 혼합 금지 — 아래 효율 규정 8번).
   - 네이티브 빌드 번호 증가는 기능 커밋과 **같은 PR** 에 넣는다. PR 전 `npm run typecheck:test` 를 로컬에서 1회 돌려 CI 재수정 커밋을 줄인다 (`typecheck:build` 는 테스트 파일을 보지 않는다).
   - `main` 이 앞서 충돌하면 작업 브랜치에서 `git fetch origin main` → `git rebase origin/main`(자기 커밋만) 또는 main 병합 후 PR 에 다시 올린다. force-push 는 자기 작업 브랜치에서만. 다른 세션의 커밋·미커밋 변경을 삭제·덮어쓰지 않는다.
   - **긴급 장애·보안 수정**도 같은 PR 경로(보호 규칙 우회 없음)로 하되, 다른 PR 보다 먼저 병합한다. 수정 반영 전 서비스 복구는 아래 2번 「장애 복구 절차」의 Instant Rollback 으로 한다.
   - 클라우드 Claude 세션이 `claude/*` 지정 브랜치를 받으면 그 브랜치에서 PR 을 만든다 (main 직접 푸시 불가).
2. **main 반영 = 웹 Production 배포** — `main` 푸시는 Vercel Git Integration 이 Production 으로 배포한다 (빌드 판정은 `scripts/vercel-ignored-build-step.mjs` 하나: 마지막 성공 배포 이후 누적 변경이 `docs/`·`.cursor/`·`android/`·`ios/`·`windows/`·`capacitor-www/`·`scripts/qa/`·루트 `*.md` 뿐일 때만 건너뛰고, 기준을 확인할 수 없으면 빌드한다. 빌드 강제 문구(`[vercel build]`)·Vercel 화면 버튼 배포는 쓰지 않는다). Owner 가 **구현을 지시한 작업**은 검증 PASS 후 main 반영까지가 승인 범위다. 다음은 각각 Owner 별도 승인: 「보고만·감사만·배포 보류」 지시 작업의 반영 · 운영 DB 적용(마이그레이션·함수·RLS·트리거·데이터 변경) · 스토어 업로드·출시 · GitHub·Vercel·Supabase 설정 변경. **불필요한 단독 푸시 금지 (Owner 2026-11-10)** — 작업 확인에 필요한 코드는 main 에 언제든 올린다. 그러나 **화면·서버에 반영할 코드가 없는 커밋은 단독으로 올리지 않는다** — 감사·실기·설계 문서(.md·.html), 테스트만, 스크립트·CI 설정만, 네이티브(`android/`·`ios/`·`windows/`)만, 동기화 생성 파일, 빈 커밋. 이런 변경은 작업 브랜치에 두었다가 **같은 작업의 다음 코드 푸시에 함께** 올리거나, Owner 가 요청할 때 올린다. 단 **설계·감사·시안(`docs/audit/**`·`.html`)은 코드와 함께여도 올리지 않는다** — 「운영 배포 규정」 7번. 같은 작업의 보완·CI 정정은 나눠 올리지 말고 한 번에 — main 반영 전 `npm run test:ci`(vitest 전체)를 1회 돌린다.
   - **배포 고정 조건 (옛 `docs/dibay-build-deploy-hard-lock.md` 에서 옮김, 2026-11-11 7단계)** — 운영 배포는 Git 연동(main 병합)만. 금지: `vercel --prod`·`vercel deploy --prod` 등 CLI 운영 배포, 수정 안 된 트리의 운영 배포, Git 빌드 실패 후 CLI 로 덮기, 같은 SHA 불필요 재배포, 화면 Redeploy 를 반영 경로로 쓰기, GitHub Actions 에서 `next build`, CI 의 `next typegen`→`typecheck:test` 를 빼는 것(Vercel 빌드는 `ignoreBuildErrors: true` 로 타입 검사를 하지 않고 CI 가 1회 검사 — Owner 2026-11-12 「빼고 진행」), Turbo 빌드 머신, Enhanced 대신 NODE_OPTIONS·heap 조정, `tsconfig.build.json`(next build)·`tsconfig.test.json`(테스트·스크립트) 분리 되돌리기. 빌드 머신 = Enhanced 8c/16GB 고정. Git 빌드 실패 시 실패 그대로 두고 수정 커밋을 새로 반영한다.
   - **Redeploy·장애 복구 절차 (Owner 2026-11-11 P3)** — Vercel 「Redeploy」는 **같은 SHA 를 다시 빌드**한다(빌드 1회 비용, 코드 변경 없음 — 2026-11-05~10 같은 SHA 재빌드 6쌍 중 5쌍이 수동 Redeploy). 반영·재시도·측정 목적으로 쓰지 않는다. 환경변수 변경을 운영에 적용해야 할 때만 Owner 승인 후 1회 쓴다.
     - **운영 장애 즉시 복구 = Instant Rollback** (재빌드 없음, 몇 초): Vercel → Deployments → 정상이던 이전 Production 배포 「…」 → Instant Rollback. 요금제 Pro(2026-11-11 조회) → 직전뿐 아니라 그 이전 Production 배포로도 되돌릴 수 있다. 실패(ERROR) 빌드는 애초에 운영 주소에 연결되지 않으므로 롤백이 필요 없다(10-28·11-02 실패 2건 `aliasAssigned=false` 실측).
     - **롤백 후 주의**: 롤백하면 Vercel 이 「운영 주소 자동 연결」을 멈춘다 — 그 뒤 main 병합 빌드는 운영에 **자동으로 나가지 않는다**. 수정 PR 병합 후 그 배포가 Ready 이면 Vercel 에서 그 배포 「…」 → **Promote**(또는 롤백 화면의 Undo)로 다시 연결해야 자동 연결이 돌아온다. 이 Promote 는 장애 복구 절차의 일부로 Owner 가 누르거나 Owner 지시로 작업자가 누른다.
     - 순서: ① Instant Rollback(복구) ② 원인 수정 PR → `ci-ok` → 병합 ③ 새 배포 Ready 확인 ④ Promote 로 자동 연결 복귀 ⑤ 보고(롤백 시각·대상 배포 ID·Promote 배포 ID, PHT).
3. **검증은 로컬 1회** — 최종 트리에서 `npm run typecheck:build` + 변경 관련 `vitest` + 변경 파일 `eslint` (+ 해당 도메인 `verify:*`) 를 **한 번** 돌리고, 통과하면 `git commit --no-verify` (pre-commit 의 같은 tsc 재실행 금지). 같은 트리에서 PASS 한 검사는 다시 돌리지 않는다. 전체 `npm run ci` 는 로컬에서 돌리지 않고, `npm run build` 는 빌드 설정·라우트 구조 변경 때만 1회. 문서·규칙만 바뀐 커밋은 코드 검증을 생략한다.
4. **GitHub CI 는 기다리지 않는다** — PR·main 푸시 때 CI 가 자동 실행되는 것은 유지하되, 결과를 기다리거나 반복 조회하지 않는다 (절대 금지 2번·훅 차단). PR 의 `ci-ok` 는 GitHub 이 자동 병합 조건으로 강제한다(위 1번). Owner 가 확인을 요청하면 그때 1회 조회한다. 완료 보고는 로컬 검증 결과 + 푸시 SHA 로 한다. CI 실패가 알려지면 (GitHub 알림·Owner 전달) 이 변경과 관련된 오류인지 판단해 관련 오류만 새 커밋으로 고친다. 무관한 기존 실패는 보고만 한다.
5. **변경 분류는 작업자가 자동 판정** (Owner 에게 묻지 않는다) — 실제 변경 파일과 기능 의존성으로 정하고, 보고 첫 줄에 `npm run verify:native-version-bump` 의 `[배포 구분]` 을 쓴다.
   - **웹** (`app/`·`components/`·`lib/`·API·관리자 UI 등): main 반영 후 앱 재시작만. APK·AAB·iOS 빌드·버전 변경 없음.
   - **DB** (`supabase/` 마이그레이션·함수·RLS·트리거): 파일 커밋은 웹과 같다. 운영 DB 적용은 Owner 승인 후 적용 결과를 확인한다. DB 변경만으로 앱을 재빌드하지 않는다.
   - **네이티브** (`android/**`·`ios/**`·`capacitor.config.ts`·Capacitor 플러그인·앱 설정·네이티브 브리지 계약, 또는 새 네이티브 기능을 요구하는 웹 코드): 6번.
6. **앱 빌드는 필요할 때만** — Android APK 는 실기기 직접 설치 검증이 필요할 때, AAB 는 Google Play 에 새 버전을 등록할 때, iOS 는 실기기 검증·TestFlight·App Store 배포가 필요할 때만 만든다. 웹·DB 수정마다 빌드하지 않는다. 빌드 번호는 커밋마다가 아니라 **설치·배포용 빌드를 만들 때 1회** 올린다 (마지막 증가 이후 네이티브 변경이 있는 플랫폼만 · main 커밋 후 빌드 · `native:prepare` 가 미증가 시 중단). Mac 빌드는 `npm run native:prepare` 성공 후에만 (`docs/native-build-release-process.md` §4). 스토어 업로드와 출시 승인은 별개 — Owner 승인 없이 출시하지 않는다.

## Claude 작업 효율 규정 (Owner 지시 · 예외 없음)

1. **범위 고정**: 지시받은 범위만 구현한다. 다른 화면·정책·감사·문서로 넓히지 않는다. 범위 밖 결함은 보고만 한다.
2. **검증·커밋·푸시·CI**: 위 「개발 프로세스」 1~4번.
3. **대기 금지**: 10분 이상 걸리는 작업(빌드·서브에이전트)은 백그라운드로 돌리고, 그동안 다음 작업을 한다. 결과를 기다리며 설명을 늘어놓지 않는다. CI·배포 결과는 기다리지 않는다 (절대 금지 2번).
4. **푸시 전 필수 확인**: `git show HEAD:<file>` 로 수정 파일이 실제 커밋에 들어갔는지 확인한다. `"use client"` 파일이 서버 전용 모듈(`next/server` after, 알림 append, web-push, service-role supabase, `lib/audit`)을 import 하지 않는지 확인한다.
5. **결과 구분 보고**: 로컬 검증 PASS / Preview PASS / Production PASS / 실기기 PASS 를 구분한다. Preview 는 선택 — 확인 불가 시 NOT_PROVEN 1회 표기. 측정하지 않은 것은 NOT_PROVEN. main 반영(PR 병합) = 운영 배포라는 점을 명시한다.
6. **데이터 먼저 확인**: 화면 숫자·지표를 고칠 때는 운영 DB 를 읽기 전용으로 조회해 실제 값이 맞는지 먼저 확인한다.
7. **보고는 짧게**: 한 일·결과·남은 일만. 같은 계획·감사를 반복하지 않는다. 선택지(A/B/C)를 Owner 에게 떠넘기지 않는다.
8. **Owner 고정 작업 방식 (2026-10-19)**: 기존 감사·설계 재사용(같은 분석 반복 금지) · 한 작업 = PR 1개·병합 1회(불필요한 분할 PR·보고 금지) · 다른 도메인 수정 혼합 금지 · 검사는 최종 HEAD 에서 1회 · Preview 는 필수 단계 아님(접근 불가 시 반복 확인 금지) · 승인 변경은 충돌·회귀 확인 후 main 반영 + Production 반영 1회 확인 (작업 환경에서 Vercel·운영 주소 접근 불가면 로컬 검증 PASS + 배포 SHA 로 보고하고 Production 은 NOT_PROVEN 1회 표기 후 Owner 확인 — 반복 확인 금지) · 웹 변경은 기존 앱 재시작으로 확인, 네이티브 변경 시에만 새 빌드 · 승인된 완료 기준 외 조건 추가 금지 · 실제 결함만 수정(개선 과제 무한 추가 금지) · 완료 보고 = 원인·수정·검증·배포 SHA·남은 위험.
9. **시간 기준 = 필리핀 현지 시간 (2026-10-19)**: Owner 보고·일정·예약 작업의 시간은 **필리핀 시간(PHT, `Asia/Manila`, UTC+8)** 으로 표기한다 (예: `17:27 PHT`). 예약 작업 cron 은 `CRON_TZ=Asia/Manila` 로 등록한다. 서버(GitHub·Vercel·Supabase) 시계와 **DB 저장값은 UTC 그대로 두고 변경하지 않는다** — 필리핀 시간 변환은 표시 단계에서만 한다.
10. **운영 DB 임의 조회 규칙 (Owner 2026-11-14 「B 작업 규칙도 정리해서 진행」)**: 작업자의 추측 SQL 이 운영 Postgres 오류의 절반을 차지했다(11-08~14 7일 371건 중 MCP 임의 SQL 83건 + 스크립트 가짜 id 약 30건 — `docs/audit/postgres-error-log-audit-2026-11-14.md` §2-B). 대시보드 오류 수를 부풀려 실제 결함을 가린다.
   - **컬럼·표를 추측하지 않는다** — 운영 DB 를 처음 조회하는 표는 먼저 `information_schema.columns`(또는 `pg_get_functiondef`)로 컬럼·정의를 확인한 뒤 SELECT 를 쓴다. 저장소 마이그레이션 첫 정의와 운영 현재 정의가 다를 수 있다(뒤 마이그레이션이 바꿈) — 판단 근거는 운영 현재 정의.
   - **읽기 전용으로 감싼다** — 임의 조회는 `begin read only; set local statement_timeout = '30s'; … rollback;` 안에서만. 쓰기는 「운영 시험 저장 규칙」(허위 보고 금지 8번)과 운영 DB 적용 승인(개발 프로세스 2번)을 따른다.
   - **가짜 id 로 운영 API·REST 를 부르지 않는다** — `verify-*`·`audit-x-*` 같은 문자열을 uuid 열 자리에 넣지 않는다. 확인용 id 는 운영 DB 에서 실제 행을 읽어 쓴다.
   - **훅이 강제한다 (2026-11-16)** — `.claude/hooks/sql-guard.mjs` 가 운영 project MCP `execute_sql` 을 보내기 전에 문법(Postgres 17 파서)·표·컬럼 이름(운영 스키마 사진)을 검사해 틀리면 거부하고 실제 이름을 알려 준다. 읽기 전용이 아닌 문장은 Owner 확인 창. 시험 실행은 `DO … RAISE` 대신 `begin; … ; rollback;`. 설계 `docs/audit/mcp-sql-guard-hook-design-2026-11-16.md`.
   - **오류 감사 때 작업자 오류를 구분한다** — Postgres 로그 상세 `query` 에 `-- source: POST /mcp` 가 붙은 것은 작업자 MCP 임의 SQL 이다. 앱 결함 집계에서 따로 센다.

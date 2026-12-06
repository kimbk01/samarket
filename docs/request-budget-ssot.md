# 요청 예산 계약 (SSOT)

- 근거: `docs/audit/supabase-request-surge-2026-11-18/root-cause-design.md`(원인 분해), `fundamental-countermeasure-design.md`(대책)
- 목적: Supabase 요청 급증(11-08·11-18)이 다시 날 때 **Owner 가 대시보드로 발견하기 전에** 운영 데이터로 자동 감지한다.

## 1. 구성 (운영에 들어가는 것)

| 구성 | 파일 | 하는 일 |
|---|---|---|
| 예산 표 | `lib/perf/request-budget.ts` | 라우트별 「요청 1회당 Supabase 호출」 상한(운영 측정값), 경보 배수 |
| 시험 표지 | `lib/perf/test-traffic.ts` | 사무실 시험 기기 UA·시험 계정 목록 |
| 호출 계수기 | `lib/perf/supabase-call-counter.ts` · `lib/perf/install-supabase-call-counter.server.ts` · `instrumentation.ts` | 운영 서버 fetch 를 감싸 Supabase 호출을 라우트별로 세고 5분마다 `cm_monitoring_rollup_hourly` 에 저장 |
| 하루 감시 | `app/api/cron/request-budget-watch` · `lib/perf/request-budget-watch*.ts` · `lib/perf/request-budget-vercel-usage.server.ts` · `vercel.json` (`0 1 * * *` = 09:00 PHT) | 직전 하루를 예산과 비교, 넘친 경우에만 관리자 알림 1건. 판정 측정은 아래 「2-1」 |
| 매시 이상 감시 (D4 · 2026-11-26 Owner 「순서 승인」) | `app/api/cron/hourly-anomaly-watch` · `lib/perf/hourly-anomaly-watch*.ts` · `vercel.json` (`7 * * * *`) | 직전 1시간: ① 플랫폼별 실시간 재시도 ≥200 이고 성공의 3배 이상(`realtime.subscription` 집계, 토큰 불필요) ② 방 경로 1개 요청 ≥120/h(Vercel `request_path`, `VERCEL_OBSERVABILITY_TOKEN` 필요 — 없으면 건너뜀). ③ 관리자 화면 반복(2026-11-29 Owner 「매시간 감시 추가도 진행해라」 — 계수기 `server.supabase_route`, 토큰 불필요): 대시보드 `api.admin.dashboard.overview` 요청 ≥70 또는 호출 ≥3,000 · 관리자 종 `api.admin.admin-bell` 요청 ≥120 또는 호출 ≥500 (계수기 값 — 실제보다 적게 셈, 11-29 급증 계수기 75/4,325 · Vercel 103). 이상 시 관리자 알림, 대상별 하루 1건. 요청당 비용 감시가 못 잡는 「요청 수만 느는 반복」용 |

## 2-1. 판정 측정 (2026-11-26 · Owner 「C·D 승인」)

- **환경변수 `VERCEL_OBSERVABILITY_TOKEN` 이 있으면** 라우트 1회당·하루 합계는 **Vercel 관측**으로 판정한다 — 예산 값을 정한 측정과 같다.
  - 창: 직전 **UTC 하루**(08:00~08:00 PHT). 호출 = `external_api_request`(Supabase 호스트) `origin_route` 별, 요청 = `request.count` `route` 별. `/_middleware` = `unknown`.
  - 하루 합계 비교 = 그 전 7일 Vercel 하루 합계 중앙값. 시험 기기 호출 수(참고 표시)만 계수기 값.
  - 알림 본문 앞에 `[vercel]` 이 붙는다.
- **토큰이 없거나 Vercel 조회·해석이 실패하면** 지금처럼 계수기(§2)로 판정하고 본문 앞에 `[counter]`. 실패는 로그 `vercel_usage_failed` 1줄.
- 계수기는 표·함수 분해 용도로 남는다(라우트 판정 기준 아님). 근거: 계수기는 인스턴스 정지 때 마지막 셈을 잃고(저장 42~85%), 분모가 Supabase 를 부른 요청뿐이다 — `docs/audit/supabase-request-surge-2026-11-18/budget-alert-final-2026-11-26.md` §1 D1·D2.
- 토큰: Owner 가 Vercel 에서 만들고 운영 환경변수로 등록(작업자는 만들거나 보지 않는다). 읽기 전용 범위·만료일 지정 권장.

## 2. 집계 키 (`cm_monitoring_rollup_hourly`, platform=`unknown`)

| category | metric | event_count | value_count | value_max |
|---|---|---|---|---|
| `server.supabase_route` | 라우트(`/api/a/[id]/b` → `api.a.:id.b`, 저장소 밖 호출 = `unknown`) | 호출 수 | 요청 수 | 요청 1회 최대 호출 |
| `server.supabase_route_test` | 위와 같음 — 시험 기기 UA | 〃 | 〃 | 〃 |
| `server.supabase_target` | `rest.<표>`·`rpc.<함수>`·`auth.<경로>`·`storage`·`realtime` | 호출 수 | 0 | — |
| `server.supabase_route_units` | 표지 붙은 라우트(`…::post`) | 단위 합(보내기 = 받는 사람 수) | 0 | — |
| `server.supabase_route_target` | `<표지 붙은 라우트>::<rest.표·rpc.함수…>` (96자) | 그 요청들의 표별 호출 수 | 0 | — |

- **요청 표지 (2026-11-22)**: Next 요청 저장소에는 요청 방식이 없어 계수기가 GET·POST 를 스스로 나누지 못한다. 핸들러 첫 줄 `tagSupabaseCallRequest("post")` 로 표지를 달면 그 요청(응답 뒤 `after()` 포함 — 같은 저장소)은 `<라우트>::post` 로 센다. 지금 표지: 메시지 라우트 POST(보내기) 1곳. 받는 사람 수는 `addSupabaseCallRequestUnits(n)`.
  집계 함수가 metric `^[a-z0-9_.:-]{1,96}$` 만 받아 구분자는 `::`. 예산 표 키는 `"/api/…/messages@post"` 로 쓰고 같은 규칙으로 바꿔 비교한다.
  분리 뒤 표지 없는 메시지 키(GET)는 보내기가 빠져 1회당 값이 내려간다 — 실제 감소가 아니라 분리 때문이다(2026-11-22 이전 값과 비교 금지).

- `value_count`(요청 수)는 **Supabase 를 1번 이상 부른 요청**만 센다(계수기는 fetch 만 본다). 예산 초깃값은 Vercel 「모든 요청」 기준이라 정의가 다르지만,
  2026-11-19 00~12 UTC 실측에서 8개 예산 라우트의 1회당 값이 Vercel 과 10% 안으로 같았다(거의 모든 요청이 Supabase 를 부름). 캐시만으로 끝나는 요청이 많은 라우트를 새로 예산에 넣을 때는 이 차이를 확인한다.
- 계수기는 인스턴스가 멈추면 마지막 전송 전 셈을 잃는다. **2026-11-22 실측(7일): 저장분 = Vercel 호출의 9~58%(라우트마다 다름), 남은 표본의 1회당 값이 Vercel 보다 1.07~2.5배 높았다** — 「1회당 판정에 영향 없음」이 틀렸다. 원인 일부: 5분 타이머 전송이 요청과 묶이지 않아 인스턴스 정지로 끊김(`rollup_failed fetch failed`) → 2026-11-22 전송을 그 요청의 `after()` 로 묶음. 근거 `docs/audit/supabase-request-surge-2026-11-18/budget-alert-7-routes-and-counter-loss-2026-11-22.md`.
- **경보가 오면 먼저 같은 24시간의 Vercel 1회당(`external_api_request` Supabase ÷ `request.count`)으로 대조한다.** 예산 값은 Vercel 기준으로 정했다.

## 3. 경보 기준

| 경보 | 기준 |
|---|---|
| `route_over_budget` | 예산 라우트의 24시간 1회당 호출 > 예산 × 1.2 (요청 30회 이상인 라우트만) |
| `route_over_budget` (단위 예산) | `ROUTE_SUPABASE_CALL_UNIT_BUDGET` 키: 24시간 호출 > (요청 1번당 × 요청 + 단위 1개당 × 단위 합) × 1.2. 값은 7일 실측 뒤 넣는다(지금 비어 있음 → `unbudgeted_route` 판정) |
| `unbudgeted_route` | 예산 없는 라우트가 24시간 1,000건 이상, **또는 24시간 요청 30회 이상이면서 1회당 5 초과**(2026-12-06 — 전에는 7일 판정까지 기다림) |
| `daily_total` | 24시간 합계(시험 기기 제외) > 직전 7일 하루 합계 중앙값 × 1.5 |
| `counter_silent` | 24시간 합계 0건 — 계수기·저장 고장 |

알림: 관리자 알림 `request_budget_alert`(활성 관리자 전원, 푸시 포함), 하루 1건(`request_budget_alert:<PHT 날짜>`).

## 4. 규칙

1. 예산 값은 **내리기만** 한다. 호출을 줄인 PR 이 같은 PR 에서 값을 낮춘다. 올리려면 Owner 승인 — **PR 단계에서 강제**(2026-12-06, `scripts/ci/check-request-budget-gate.mjs`): base(main) 보다 큰 값은 같은 PR 이 이 문서 §7 에 그 예산 키·「올림」·Owner 원문(「…」)을 담은 줄을 넣어야 통과.
2. **새로 만드는 라우트·페이지(`app/**/route.ts`·`page.tsx`)가 서버에서 Supabase 를 부르면 같은 PR 에서 예산 키를 등록한다** — PR 단계에서 강제(같은 스크립트, 가져오기 그래프로 판정 · `"use client"` 파일은 따라가지 않음). 값은 코드로 센 1회 최대(또는 호출 세기 시험)로 넣고 7일 뒤 운영 값으로 내리기만.
3. 경보가 오면 원인을 이 집계(라우트·대상 표·시험 기기)로 먼저 나누고 보고한다 — 추측 금지.
4. 계수기 끄기(긴급): Vercel 환경변수 `SUPABASE_CALL_COUNTER=0` (Owner 승인 후 재배포).
5. 고객센터 (2026-11-28 최종 감사 L10): `/api/support/cases` 3.0 — 목록(로그인 확인 1 + 목록 1 + 첫 페이지 개수 1) · FAB 숫자 `?summary=unread`(2, 클라이언트 5초 캐시·요청 공유). 코드 계산값, 7일 뒤 Vercel 값으로 내리기만.
   - 2026-11-28 최종 점검 L12 (코드 계산값 · 응답 뒤 어드민 알림은 support 어드민 수 비례라 제외 — 측정 뒤 단위 예산 대상): `/api/support/cases/[caseId]` 7.0 (상세 GET 4~7 · 「확인했어요」 7 · 추가 문의 4) · `/api/support/cases/open` 11.0 (새 문의 9~11 · 진행 중 문의에 붙음 6~9) · `/api/admin/support/cases` 12.0 (권한 2 + 목록 1(+검색 2) + 탭 숫자 5 + 표시 이름 1~2) · `/api/admin/support/cases/[caseId]` 13.0 (GET 10~12 · 답변 12~13 · 종료 8 · 답변 삭제 최대 17 드묾). 계산 내역은 `lib/perf/request-budget.ts` 주석.
   - 2026-11-29 고객센터 전체 수정 — **실측**(시험 `support-full-fix-server-2026-11-29` 「요청 예산」이 요청 1회 DB 호출을 세어 예산 이하로 고정): `/api/support/cases` 3 이하(FAB 2 · 쓰기 창 3 · 「내 문의」 첫 페이지 3 — 진행 중을 한 번 읽어 개수·페이지) · `/api/support/cases/[caseId]` 7 이하(GET 4 · seen 7 · 추가 문의 5) · `/api/support/cases/open` **11.0 → 7.0**(회원 3 · 사장님 4, 참조·안내문 +1~3) · `/api/admin/support/cases/[caseId]` 13 이하(답변 13 · 재전송 4 · 삭제 13 · GET 6 · seen 8 · 종료 7). 받는 어드민 수에 비례하는 알림·푸시·숫자 신호는 응답 뒤(`after`)로만.
   - 2026-12-02 정보 공유 어드민 2단계 (코드 계산값 · 신규 등록): `/api/admin/community/engine/posts` 9.0 (권한 2 + 목록 1 + 탭 숫자 5(목록과 병렬) + 작성자 표시 1) · `/api/admin/community/engine/comments` 13.0 (권한 2 + 목록 함수 1 + 행·글 제목·부모 댓글·신고·표시 이름 5 + 탭 숫자 5). 탭 숫자는 고객센터 어드민 목록과 같은 방식. 운영 측정 뒤 조정.
   - 2026-12-02 정보 공유 문의 범위판 탭 건수 (코드 계산값 · 독립 재감사): `/api/admin/support/cases` **12.0 그대로** — `group=community&tabCounts=1` 이면 전체 탭 숫자 5 대신 같은 범위·같은 조건 탭 숫자 5(목록과 병렬)를 세어 요청 1회 9~12 유지, 화면 1회당 이 API 호출 5번 → 1번(탭별 개별 호출 제거).
   - 2026-12-02 정보 공유 어드민 2단계 (코드 계산값 · 신규 등록, 탭 건수 E10·CSV C13): `/api/admin/community/members` 6.0 (권한 2 + 목록 함수 1 + 탭 숫자 3) · `/api/admin/community/reports` 9.0 (신규 목록 JSON — CSV 가 화면과 같은 함수로 읽음: 권한 2 + 묶음 1 + 행·글·댓글·부모 글·주제·표시 이름 5~6) · `/api/admin/moim/moims` 17.0 (권한 2 + 후보·신고 스캔 0~2 + 목록 1 + 선택지 2 + 표시 3 + 탭 숫자 7, CSV 제외) · `/api/admin/moim/reports` 12.0 (목록 보기 9 · 메신저 보기 12 — 탭 숫자 4 포함). 운영 측정 뒤 내리기만.
   - 2026-12-02 정보 공유 어드민 3단계 게시글 목록 (코드 계산값): `/api/admin/community/engine/posts` **9.0 그대로** — 탭 7개(게시 중·숨김·삭제·공지·고정·가져온 글·신고된 글·전체)를 추가 조회 5번으로 셈(지금 탭 = 목록 count, 전체 = 게시 중+숨김+삭제 · 상태 칸 NOT NULL·CHECK 3값 운영 확인). 새 서버 일괄 `bulk-status`·`bulk-topic`(상한 100)·`bulk-delete`(검색 결과 전체 추가, 상한 50)은 관리자 드문 요청이라 표 미등록(하루 1,000건 미만): 요청 1회 = 권한 2 + 검색 결과 전체 대상 1(선택 id 면 0) + 처리 전 읽기 1~2 + 조건부 변경 ≤2 + 신고 종결 1(숨김·삭제) + 성공 글마다 단건 PATCH 와 같은 부수효과(감사 기록·작성자 알림·포인트 회수). 예전 화면은 글마다 단건 PATCH 1번(글당 권한 2 + 읽기·변경·부수효과)이라 같은 건수에서 줄어든다.
   - 2026-12-02 정보 공유 어드민 3단계 댓글 시트·일괄 (코드 계산값 · 표 미등록 — 관리자 드문 요청, 하루 1,000건 미만): 시트 열기 = `/api/admin/community/engine/comments?commentId=` 단건(권한 2 + 행 1 + 글 제목 1 + 부모 댓글 0~1 + 신고 1 + 표시 이름 1 = 6~7, 예산 13.0 안) + `…/[commentId]/revisions`(권한 2 + 이력 1 + 수정자 이름 0~1) · 상태 변경 `…/[commentId]` PATCH = 권한 2 + 읽기 1 + 조건부 변경 1(충돌 시 다시 읽기 +1) + 포인트 회수 1(숨김·삭제) + 감사 1 + 작성자 알림 1건 + 신고 종결 1(숨김·삭제, 닫은 신고마다 신고자 알림) · 새 일괄 `…/bulk`(상한 100) = 권한 2 + 읽기 1 + 댓글마다 단건과 같은 변경·부수효과 + 신고 종결 1 — 예전 화면은 댓글마다 PATCH 1번(댓글당 권한 2 + 읽기 1 더)이라 같은 건수에서 줄어든다 · 댓글 수정 `…/content` = 권한 2 + 운영 설정 1 + 수정·이력 DB 함수 1 + 감사 1 + 작성자 알림 1건 + 포인트 자격 0~1 · 영구 삭제 `…/hard-delete` = 권한 2 + 사전 읽기 3(병렬) + 감사 1 + 삭제 1 + 포인트 회수 1. 알림 1건의 내부 호출 수는 알림 함수 공통이라 따로 세지 않았다.
   - 2026-12-02 정보 공유 어드민 3단계 게시글 상세·글 쓰기·공지 (코드 계산값): `/api/admin/community/engine/posts/create` **13.0 신규 등록** (권한 2 + 섹션 slug 1 + 주제 확인 2 + 동네 0~2 + 활성 섹션 1 + 글 저장 1 + 사진 행 0~2 + 고정 함수 0~1 + 감사 1 = 8~13) · `/api/admin/community/notices/pin-order` **7.0 신규 등록** (권한 2 + 지금 고정 묶음 1 + 순서 저장 DB 함수 1 + 바뀐 글마다 감사 1, 피드 한도 3 → 4~7 · 재감사 10 정정 9.0→7.0). 표 미등록(관리자 드문 요청)인 상세 `…/engine/posts/[postId]` PATCH 는 늘어난 칸만: 질문 표시 주제 확인 0~1 · 동네 0~2 · 사진 순서 바뀌면 사진 행 2 · 숨김/삭제 성공 시 열린 신고 종결 1(닫은 신고마다 신고자 알림). 공지 `…/notices/[postId]` PATCH 는 고정 변경 시 +6(저장 전 검증 = 글 읽기 1 + 한도 세기 1 · 고정 칸 읽기 1 + 버전 확인 고정 함수 1 + 감사 1 + 결과 다시 읽기 1 — 재감사 5) · 게시글 상세 「고정 수정」 `…/[postId]/pin` PATCH = 권한 2 + 읽기 1 + 한도 세기 1 + 고정 칸 읽기 1 + 고정 함수 1 + 감사 1 + 다시 읽기 1 = 8 · 열린 신고 종결은 신고 읽기 1 + 조건부 변경 1 + 닫은 신고마다 감사 1·신고자 알림(재감사 4)·공지로 올리기 = 권한 2 + 읽기 1 + 조건부 변경 1 + 감사 1.
   - 2026-12-06 앱 스토어 리뷰 요청 (코드 계산값 · 표 미등록 — 드문 요청, 계정·기기당 평생 1~2번): `/api/me/app-review/claim` POST = 인증 확인(공통) + DB 함수 1(`claim_app_review_prompt`) · `/api/me/app-review/release` POST = 인증 확인(공통) + DB 함수 1(`release_app_review_prompt`, 폰이 창을 띄우지 않았을 때만). 앱 시작 요청은 0건 증가(폰에 진행 중 기록이 남았을 때만 복구 1건, 실패 재시도 하루 1번). 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10.
   - 2026-12-06 내정보 요약·홈 회원 카드 숫자 = DB 함수 1번 (수정 D · Owner 「1·2·3번 구현 승인」 · 실측 = 시험 `lib/mypage/__tests__/member-home-summary-counts.test.ts` ③ 이 요청 1번 호출을 세어 고정): `/api/me/mypage-summary` **4.0 신규 등록** (예전 운영 12-05 Vercel ≈ 14 — 숫자마다 목록 전체를 읽고 개수만 셈 → 로그인 1 + `member_home_summary_counts` 1 + 배너 1 + 이벤트 배너 확인 0~1 = 3~4) · `/api/home/hero-card` **13.0 → 8.0** (포인트·CREW REP·판매중·진행 중 주문 6번 → DB 함수 1번 · 로그인 1 + 함수 1 + 구매 거래중 2~4 + 친구 요청 1 + 매장 1 = 6~8). DB 함수가 없거나 오류면 예전 경로로 계산(값 같음) — 운영 DB 적용 뒤 병합해야 예산 안이다. 마이그레이션 `supabase/migrations/20271206200100_member_home_summary_counts.sql`.
   - 2026-12-02 정보 공유 어드민 4단계 (코드 계산값 · 값 변경 없음): `/api/admin/moim/reports` **12.0 그대로** — 검색 `q`(C12, 검색어 있을 때만) = 후보 찾기 +2(모임 이름·신고자 병렬) → 목록 보기 9→11 · 묶음 8→10 · 메신저 보기 12→16(+모임 방 찾기 2). 기본 화면(검색어 없음)은 그대로라 평균 상한은 두고 7일 운영 값으로 확인. 표 미등록(관리자 드문 요청, 하루 1,000건 미만): 모임 종료 `…/moims/[moimId]/lifecycle` `action=close` = 권한 2 + DB 함수 1(`moim_admin_close`, 종료·일정 정리·방 잠금·감사 한 트랜잭션) + 응답 뒤 알림(멤버 전원·취소 일정 확정자, 알림 함수 공통) · 수동 포인트 지급·회수 `/api/admin/points/adjust`(·`/api/admin/trade/points/adjust`) POST = 기존 + 회원 알림 1건(받는 사람 언어 1 + 알림 기록 1 — 새 원장 행일 때만, 같은 키 재요청은 0) · 운영 기록 `/api/admin/community/audit` 은 대상 유형 4개(`moim`·포인트 정책 3종)만 늘어 호출 수 그대로.
   - 2026-12-02 정보 공유 어드민 4단계 회원 상세·목록 (코드 계산값 · 표 미등록 — 관리자 드문 요청, 하루 1,000건 미만): 상세 `/api/admin/community/members/[userId]` +1(관리자 역할 `admin_memberships` 1건, 기존 조회와 병렬 — 계정 조치 판정용) · 새 탭은 처음 열 때만: 문의 = 기존 `/api/admin/support/cases`(범위·회원 조건) · 기기·알림 이력 = 기존 `/api/admin/push/devices` 1회 공유(권한 2 + 기기 1 + 발송 1) · 모임 = 새 `…/[userId]/moims`(권한 2 + 가입 1 + 모임 0~1) · 메모 = 기존 `/api/admin/member-notes?memberUserId=`(시트 열 때만) · 계정 조치 = 기존 공통 `/api/admin/users/[id]/moderation`·`/delete` · 일괄 = 기존 `/api/admin/community/restrictions` 의 `userIds`(상한 50 · 2026-12-02 재감사로 별도 `members/bulk-sanction` 폐지) = 권한 2 + 회원마다 단건과 같은 DB 함수 1(+중복이면 종료 시각 1) + 알림 + 감사 1 — 예전엔 회원마다 단건 요청(회원당 권한 2 더)이라 같은 건수에서 줄어든다. `/api/admin/community/members` 목록 6.0 그대로. · 2026-12-02 재감사: 신고 인정 시트 「계정 정지도 함께」 판정용 `…/members/[userId]?fields=account` = 권한 2 + 프로필 1 + 관리자 역할 1(다른 구역 조회 없음 · 시트 열 때 1번).
   - 2026-12-02 정보 공유 어드민 4단계 이의신청·활동 제한 (코드 계산값): `/api/admin/community/appeals` **11.0 신규 등록** (권한 2 + 탭 건수·페이지 DB 함수 1 + 문의·판정 2 병렬 + 제재·원 신고·글·댓글 각 0~1 + 표시 이름 1 + 판정자 이름 0~1 = 6~11). 표 미등록(관리자 드문 요청, 하루 1,000건 미만): 판정 `…/appeals/[caseId]/decide` POST = 권한 2 + 판정 DB 함수 1(판정 기록·제재 해제·다시 공개 한 트랜잭션) + 감사 1~3 + 회원 알림 0~2건(제한 해제·다시 공개) — 답변은 기존 `/api/admin/support/cases/[caseId]` PATCH(13 이하) · 기간 변경 `…/restrictions/[id]/period` = 권한 2 + DB 함수 1 + 감사 1 + 알림 1건 · 일괄 해제 `…/restrictions/bulk-revoke`(상한 50) = 권한 2 + 읽기 1 + 제한마다 해제 함수 1 + 감사 1 + 알림 1건 · 여러 명 제재 `POST …/restrictions { userIds }`(상한 50) = 권한 2 + 회원마다 단건과 같은 함수·알림·감사. 대시보드 「이의신청」 수 = 판정 대기 DB 함수 +1(서버 화면, 표 밖).
   - 2026-12-02 DIPICK 어드민 최종 감사 C-15 (코드 추정 · 보수적 · 신규 등록, 권한 확인 2 포함 · 7일 뒤 Vercel 값으로 내리기만): `/api/admin/ops-console/summary` 6.0 (대시보드·점검 RPC 2 — 15초 공용 캐시, 자동 조치 숫자 2 동시 · 화면은 60초마다만) · `/api/admin/ops-console/queue` 3.0 (15초마다 · 10분 무입력 멈춤) · `/api/admin/delivery-operation-alerts` 8.0 (요약 5번 → DB 함수 1번 `admin_delivery_alert_summary`, 함수 없으면 예전 5번) · `/api/admin/stats/delivery-operations` 5.0 · `/api/admin/store-orders/ops` 4.0 · `/api/admin/store-orders/ops/summary` 5.0 · `/api/admin/stores` 12.0 · `/api/admin/business/ops-list` 14.0 · `/api/admin/store-commission-ledger` 12.0 · `…/integrity` 4.0 · `…/payable` 4.0 · `/api/admin/store-products` 6.0 · `/api/admin/store-reports` 8.0 · `/api/admin/store-reviews` 6.0 · `/api/admin/store-inquiries` 6.0 · `/api/admin/order-chats` 6.0 · `/api/admin/delivery-riders` 5.0 · `/api/admin/store-fee-policies` 10.0 · `…/overview` 10.0 · `/api/admin/delivery-release-gate` 10.0 (독립 조회 8개 동시) · `/api/admin/commerce-settings` 8.0 (4묶음 동시) · `/api/admin/delivery/settings` 6.0 · `/api/admin/delivery/distance-stores` 3.0 (배달 거리 화면 전용 가벼운 매장 목록). DIPICK 대시보드(`/admin/delivery` 서버 화면)는 표 밖 — 처리 대기 숫자는 종 숫자 캐시 재사용, 주문·자동 조치 숫자 12번 → DB 함수 1번(`admin_delivery_order_metric_counts`).
6. 관리자 대시보드 (2026-11-29 · 대시보드 자동 갱신 호출 비용 설계 `docs/audit/supabase-request-surge-2026-11-18/admin-dashboard-autorefresh-cost-design-2026-11-29.md`): `/api/admin/dashboard/overview` **60.0 신규 등록** — 고치기 전 실측 59.7(11-29, 6,444/108). 같은 PR 에서 알림 지표 건수만 · 서버 공유 1분 캐시 · 입력 없이 10분이면 자동 갱신 쉼. 요청당 평균은 공유 캐시 적중률에 달려 7일 측정 뒤 내리기만.
7. 시스템 상태 (2026-12-02 · 감사 v3 6-2 재감사 「예산 미등록」): `/api/admin/runtime-health` **10.0 신규 등록** — 코드 구조값(운영 측정 전): 권한 2 + 계수기 집계 24시간 행 페이지 N(1,000행/쪽, 최대 4쪽으로 계산) + 최신 집계 시각 1 + 경보 7일 1 + DB 기능 감지 1(실패 시 저장 행 +1). 최고관리자가 화면을 열거나 새로고침할 때만 1번 · 7일 뒤 Vercel 값으로 내리기만.
8. 어드민 마켓 (2026-12-02 · 최종 감사 §5 「예산 미등록」 · 코드 계산, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만): `/api/admin/trade/overview` **47.0 신규 등록** — 권한 2 + 사전 조회 주제 1 + 게시물 탭 13 + 홍보 집계 1 + 처리 대기·기간 12 + 분포 2 + 최근 조치 1 + 마켓 칸 15(채팅 신고 = DB 함수 `admin_chat_report_period_counts` 1번 · 탈퇴 회원 노출 = 계산 열 1번 · 분쟁 수·글 id 1번 · 신고 합계 = 범위 합) · 예전 약 56·약 11단계 → 3단계. 기간 무관 값 60초 공유(설계 「약 30」)는 넣지 않은 값 · `/api/admin/trade/reports` **11.0** (권한 2 + 목록 1 + 탭 건수 4 + 위 탭 건수 2 + 거래글 0~1 + 회원 이름 1 · `counts=0` 이면 4~5). 다른 작업 묶음이 고치는 라우트는 설계 §5 「수정 후」 값: `/api/admin/trade/posts` **22.0** (첫 화면 약 22 · 쪽 이동 약 10) · `/api/admin/trade/posts/[id]` **14.0** · `/api/admin/trade-flow` **19.0** · `/api/admin/transaction-reviews` **8.0** · `/api/admin/trade/members/[id]/trade` **20.0** (탭 열 때만).

9. 홈 「배달 매장」 선반 (2026-12-04 · 홈 선반 직렬 사슬 설계 §5-6 · 코드 계산, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만): `/api/home/stores-shelf` **8.0 신규 등록** — 로그인 확인 0~1 + 저장 주소 1 + 배달 거리 정책 0~1(인스턴스 15초 캐시) + 후보 RPC 1 + `stores` 1 + 서비스 영역 1~2 + 최종 서비스 영역 0~1 + 메뉴 1 + 직접 고른 메뉴 0~1 = 보통 5~7 · 최대 10. 후보·배달 가능 판정은 `/api/stores/home-feed` 와 같은 공용 함수(`lib/stores/load-delivery-home-candidates.server.ts`)이며 캐시하지 않는다. 앱 홈 선반 1회 = 예전 home-feed(실측 약 12.4) + store-menus(2~3) 2요청 → 이 라우트 1요청. `/api/home/store-menus` 2.2 는 앱이 더 부르지 않으나 옛 화면 호환으로 1주기 남기고, 7일 호출 0 확인 뒤 라우트·예산 항목을 함께 지운다. `/api/stores/home-feed` 10.5 는 그대로(홈 몫이 빠져 요청 구성이 바뀜 — 실측 전 판단 안 함).
10. 허브 첫 화면 자리 공개 설정 묶음 (2026-12-05 · 허브 진입 남은 위험 설계 판 2 §7-1-2 · 코드 계산, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만): `/api/public/hub-config` **9.0 신규 등록** — 홈 구성 1 + 배달 오픈 상태 1 + 이벤트 배너 2자리 × 2 + 로그인 방법 1 + 아이디 로그인 설정 1 + 관심이웃 띠 설정 1 = 최대 9(서버 캐시가 모두 빈 요청). 항목별 서버 60초 공유 캐시 · 엣지 60초 캐시 · 앱은 문서당 쉬는 시간 1회 + 포그라운드 복귀(60초 간격), 통화·메신저 방 경로에서는 부르지 않는다.

11. 회원 주소 쓰기 경로 (2026-12-06 · 주소 단일 정의 3단계 O11 · 설계 `docs/audit/address-ssot-design-2026-12-06.md` §9 · 코드 계산, 운영 측정 전 — 7일 뒤 Vercel 값으로 내리기만). 같은 주소에 GET·POST(또는 PATCH·DELETE)가 있어 요청 표지(`tagSupabaseCallRequest`)로 나눠 등록한다. 로그인 확인은 토큰 직접 확인이라 0(만료 때만 인증 서버 +1), 미들웨어 동의 관문은 `unknown` 집계라 제외.
    - `/api/me/addresses@get` **1.1** = 목록 1(설계값).
    - `/api/me/addresses/[id]/mark-used` **1.1** = 마지막 사용 시각 UPDATE 1(설계값).
    - `/api/me/addresses@post` **9.0** = 같은 요청 확인 1 + 이름 중복 1 + 넣기 1(넣은 행을 같은 요청으로 받음) + 대표 있음 확인 1 + 목록 1 = **5**(대표 있는 회원의 보통 추가) · 첫 주소(대표 지정) = 5 + 대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 예전 표시 정리 1 = **8~9**. 고치기 전: + 같은 행 다시 읽기 1 + 표시 정리를 「회원 전체 행 읽기 1 + 표시 남은 행마다 UPDATE 1」 + 화면의 이름 보정 PATCH 1회(약 5, 1단계에서 제거) = 약 11.
    - `/api/me/addresses/[id]@patch` **8.0** = 행 읽기 1 + 이름 중복 0~1 + 쓰기 1 + 목록 1 = **3~4**(보통 수정) · 대표 지정 = 3~4 + 대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 표시 정리 1 = **7~8**. 고치기 전 같은 행 다시 읽기 1 + 표시 정리 2+N.
    - `/api/me/addresses/[id]@delete` **7.0** = 행 읽기 1 + 끄기 1 + 남은 목록 1 = **3** · 대표 삭제(승계) = 3 + 대표 함수 1 + 위치 읽기 1 + 위치 쓰기 0~1 + 표시 정리 1 = **6~7**(응답 목록은 읽은 목록에 대표 변경만 반영 — 다시 읽지 않음). 고치기 전: 매장 주소를 대표로 올렸다 내리는 경우 대표 함수 2번 + 표시 정리 2+N + 목록 다시 읽기.
    - 매장 연결 주소(운영 1건)는 + 중복 확인 1 + 매장 읽기 1. 매장 행 쓰기·노출 재계산·홈 매장 캐시 비움은 장소 id·좌표·도로가 저장된 값과 실제로 다를 때만(O2). 매장 스냅샷 다시 읽기는 없앰.
    - 같은 PR: 저장 응답에 쓰기 뒤 목록(`addresses`)을 함께 보내 화면이 목록·기본값(`/api/me/address-defaults` 1.1)을 다시 부르지 않는다(O5). 시험 `lib/addresses/__tests__/address-ssot-stage3-server-cost.test.ts` 가 추가 5·첫 주소 ≤9·수정 ≤4 를 가짜 DB 요청 수로 고정.

## 5. 한계 (알고 쓰는 것)

- 서버리스 인스턴스가 멈추면 마지막 저장 뒤 셈(최대 5분)은 잃는다 → 절대값보다 1회당 호출·전일 대비 배수로 판정한다.
- 미들웨어(`proxy.ts`)·요청 저장소 밖 호출은 `unknown` 으로만 잡힌다(총량 경보에는 포함).
- 앱이 Supabase 를 직접 부르는 호출(Realtime·Storage·브라우저 클라이언트)은 서버 계수기에 잡히지 않는다.
- CI 는 **예산 값 올림·새 라우트 미등록**만 막는다(2026-12-06). 라우트의 실제 호출 수는 가짜 빈 데이터로 재현하지 못해(측정: 방 메시지 운영 10.6 → 가짜 3) CI 에서 세지 않는다 — 실제 1회당은 운영 감시가 다음 날 잡는다.

## 6. 대기 중인 등록 (2026-11-28 모임 R4 · 결정 D-40)

모임 GET 라우트 약 15개는 예산 표에 없어서 `unbudgeted_route` 경보(하루 1,000회)로만 감시된다:

- `/api/moim/[moimId]/posts` · `/api/moim/posts/[postId]` · `/api/moim/posts/[postId]/comments`
- `/api/moim/[moimId]/schedules` · `/api/moim/schedules/[scheduleId]` · `/api/moim/[moimId]/album`
- `/api/moim/[moimId]/members` · `/api/moim/[moimId]/join-requests` · `/api/moim/[moimId]/invite-links`
- `/api/moim/invites` · `/api/moim/invite/[token]` · `/api/moim/[moimId]/boards`
- `/api/moim/[moimId]/notification-prefs` · `/api/moim/[moimId]/permissions` · `/api/moim/[moimId]/reports`

규칙 「초깃값 = 운영 측정」에 따라 추측값으로 등록하지 않는다. R4 병합 뒤 7일간 Vercel `external_api_request ÷ request.count` 로 잰 다음, 소수 첫째 자리에서 올린 값으로 한 PR 에 등록한다.

## 7. 등록 이력

- 2026-12-06 라운지 공감·댓글 쓰기 **내림(2차)** — `/api/philife/posts/[postId]/like` 20.8 → **14.0** · `…/comments@post` 24.2 → **19.5**. 알림 1건의 받는 사람 언어·알림 설정 4표·푸시 대상을 DB 함수 1번으로(`notification_recipient_push_facts`, 마이그레이션 `20271206200200_notification_recipient_push_facts.sql`, 함수가 없으면 예전 경로) · 알림 다시 읽기 제거 · 댓글 라우트 알림 목표의 차단 다시 읽기 제거 → 알림 1건 8번 감소(공감 15~16 → 6~7, `lib/notifications/__tests__/notification-recipient-push-facts.test.ts` 8 → 1). 계산 감소 = 요청당 알림 비율(운영 Vercel 11-30 ~ 12-05 알림 저장 수/요청 수: 공감 117/127 · 댓글 쓰기 116/206) × 8 (+ 댓글은 알림 목표 차단 1 × 같은 비율) = 공감 7.4 · 댓글 5.1 → 그보다 적게 뺀 값(공감 −6.8 · 댓글 −4.7). 통화 영향 분석(로컬 `notification-recipient-context-call-impact-2026-12-06.md`) · Owner 「구현 승인」 2026-12-06. 7일 뒤 운영 값으로 내리기만
- 2026-12-06 호출 급증 감사 재발 방지(F8 · Owner 「1·2·3번 구현 승인」) — PR 단계 검사 도입(올림 금지·새 라우트 등록) · 미등록 경보를 24시간 1회당 판정으로 · 서버 렌더 상세 페이지 **신규 등록** `/post/[id]` 4.9 · `/philife/[postId]` 3.3 (운영 Vercel 12-05 PHT 하루 실측 2,636/541 · 3,570/1,091)
- 2026-12-06 회원 주소 쓰기 경로 **신규 등록** — `/api/me/addresses@get` 1.1 · `@post` 9.0 · `/api/me/addresses/[id]@patch` 8.0 · `@delete` 7.0 · `…/mark-used` 1.1 (코드 계산값, 계산 내역 §4-11 · 7일 뒤 운영 값으로 내리기만) — 주소 단일 정의 3단계 O11
- 2026-12-06 라운지 공감·댓글·조회 **신규 등록** — `/api/philife/posts/[postId]/like` 24.8 · `…/comments@post` 28.2 · `…/comments@get` 4.1 · `…/view` 2.7. 수정 전 운영 7일 계수기 실측(공감 25.76 · 댓글 쓰기 30.13 · 댓글 읽기 5.07 · 조회 3.64)에서 모든 요청에서 확실히 빠지는 호출(글 id 확인과 글 읽기를 한 번으로 · 포인트 단계 글 다시 읽기 제거)만 뺀 값. 알림이 갈 때만 줄어드는 차단 재확인 생략은 넣지 않음. 7일 뒤 운영 값으로 내리기만 — 로컬 `docs/audit/lounge-engagement-request-cost-design-2026-12-06.md` v2
- 2026-12-06 라운지 공감·댓글 쓰기 **내림** — `/api/philife/posts/[postId]/like` 24.8 → **20.8** · `…/comments@post` 28.2 → **24.2**. 요청 안 확인을 DB 함수 1번으로(`community_post_like_set`·`community_comment_guard`, 마이그레이션 `20271206200000_community_engagement_single_call.sql`, 함수가 없으면 예전 경로) · 댓글 쓰기 운영 설정은 공유 캐시 · 포인트 단계 profiles 다시 읽기 제거. 시험으로 센 요청 안 호출: 공감 새로 넣기 6 → 2 · 해제 5 → 1 · 이미 공감 4 → 2 · 댓글 쓰기(앞 관문 뒤) 6 → 2(`lib/community/__tests__/lounge-engagement-single-call.test.ts`). 회원별 시간·하루 한도는 넣지 않음(Owner 2026-12-06 범위 변경). DB 적용 뒤 7일 운영 값으로 내리기만
- 2026-12-05 `/api/me/store-coupons/claimable` = 7.0 **신규 등록** (디픽 화면 S22 매장 상세 쿠폰 줄 · 매장 상세 진입당 유휴 시 1회, 기기 메모리 60초 · 샘플·판매 차단 매장은 부르지 않아 지금 운영(전부 샘플)은 0 요청 · 코드 계산 최대 = 로그인 1 + 활성 캠페인 1 + 회원 문맥 2(주문·보유 쿠폰) + 보유 쿠폰 1 + 캠페인 상세 1 + 매장 그림 1 = 7, 최소 2 · 7일 뒤 운영 값으로 내리기만) — `docs/audit/dipick-audit-2026-12-05/design-screen.md` S22 §4
- 2026-11-30 `/api/launch-intro/events` = 3.0 (네이티브 인트로 기록 · 코드 계산 최대 = 소재 상태 읽기 1 + 기록 넣기 1 + 토큰 만료 때 인증 1 · 스토어 출시 뒤 7일 운영 값으로 내림 · 운영 측정 전 코드 계산값 등록은 `/api/home/my-activity` 선례를 따름 — 출시 전이라 측정할 운영 요청이 없음) — `docs/audit/intro-remaining-all-design-2026-11-30.md` §4-2
- 2026-12-05 `/api/home/hero-card` 5.0 → **13.0 (올림 · Owner 「승인, 병합해」 2026-12-05)** — 홈 v2 다시 만들기(`docs/design/home-v2-redo-design-2026-12-05.md` §3-3): 회원 카드 숫자를 목적지 화면과 같은 함수로 계산(포인트·CREW REP·판매중·진행 중 주문 = 내정보 요약 일부 필드, 구매 거래중 = 구매 내역 「거래중」 규칙, 친구 요청 = 받은 대기 요청). 코드 계산 11~13(로그인 1 + 포인트 1 + CREW REP 2 + 판매중 1 + 주문 2 + 구매 2~4 + 친구 요청 1 + 매장 1). 설계서의 「약 5~6 + 1」 추정은 틀렸다(작업자 계산 잘못). 판매글 관심(1)은 카드에서 빠짐. 7일 뒤 운영 값으로 내리기만.
- 2026-12-05 `/api/home/hero-card` = 5.0 (홈 v2 흰 카드 · 코드 계산 = 회원 1 + 신뢰 스냅숏 1(없으면 1번 더) + 판매글 관심 1 + 매장 1, 홈이 v2 일 때 회원만 · 7일 뒤 운영 값으로 내리기만) · `/api/public/youtube-news` = 0.1 (정보 공유 뉴스 영상 띠 · 서버 캐시 하루 1번 만료 + 엣지 60초 — 어드민 빼기·끄기가 1분 안에 반영) — `docs/design/home-v2-and-youtube-news-final-design-2026-12-05.md` §2-4·§3-5. 같은 PR 에서 기사 가져오기 예약 작업 2개(`community-import-collect` 15분·`community-import-publish` 5분, 하루 384번)를 지웠다.
- 2026-12-03 어드민 감사 5단계 재감사 (코드 계산값 · 예산 값 올림 없음): `/api/admin/support/assignees` = 5.0 **신규 등록** (권한 2 + 멤버십 1 + 프로필 1 + 저장 권한 0~1 — 관리자 수와 무관, 예전 관리자 1명당 약 3회를 묶음 조회 3회로) · `/api/admin/stores/[id]/banners`·`…/notices` 6.0 그대로 — 삭제(사진 있음) 7 → 6 (행 조회에 매장 주소 `stores(slug)` 를 끼워 받아 캐시 무효화의 매장 조회 1회 제거) · `/api/admin/store-inquiries` 6.0 그대로 — 검색 시 이름 맞는 매장 조회가 이름·사장님 칸까지 받아 매장 보강을 대신(최악 7 → 줄 매장이 모두 이름 일치면 6; 내용만 맞은 다른 매장 줄 + 관리자 판정이 함께 필요한 검색 1쪽만 7, 평균 상한 6 유지) · 제재 기록 `/api/admin/reports/sanction-ledger`·회원 `/api/admin/users/[id]/sanctions` 는 원장 2개(모임·광고 제재)가 늘어 요청 1회 +4(원장마다 건수·줄 2) — 관리자 드문 조회(하루 1,000건 미만)라 규칙 2에 따라 표 미등록(`unbudgeted_route` 경보로 감시).

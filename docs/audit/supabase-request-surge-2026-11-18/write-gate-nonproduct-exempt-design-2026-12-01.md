# 회원 쓰기 관문 — 회원 쓰기가 아닌 POST 5개를 관문에서 빼기 · 설계 + Auth HARD LOCK Amendment 초안 (2026-12-01 PHT)

- 지시: Owner 「설계 진행」(2026-12-01) — `scaling-audit-2026-12-01.md` §3-1 「기록용 POST 의 쓰기 관문 면제」.
- **설계만 했다.** 코드·운영 DB 변경 없음. Auth HARD LOCK(`docs/auth-hard-lock.md`) Reopen §4 trigger 4(보안·운영 요구) — **Owner 승인 뒤** 구현.
- 앞선 같은 종류: 접속 표시 `POST /api/community-messenger/presence` EXEMPT(2026-11-01), 진입 계측·팝업 이벤트·조회수 NON_MEMBER(`isNonMemberMutationPath`), 공개 설정 GET 회원 상태 확인 제외(Amendment 2026-11-19).

## 1. 실측 (11-30 하루 PHT · Vercel)

- 미들웨어 쓰기 관문 `rpc member_write_gate_snapshot` **하루 3,322건** — 회원 쓰기(PRODUCT_WRITE)로 분류된 POST·PATCH·DELETE 마다 1번, 캐시 없음(`enforce-api-member-mutation-policy.ts:172-175` 「Always re-read DB」 — 제재 직후 쓰기를 바로 막기 위한 의도된 설계).
- 그중 **회원 쓰기가 아닌** 요청:

| 경로 | 하루 요청 | 실제로 하는 일 (코드 확인) | 로그인 필요 |
|---|---:|---|---|
| `POST /api/launch-intro/events` | 186 | 인트로 광고 노출·클릭 기록(`getOptionalAuthenticatedUserId` — **비로그인도 같은 기록**) | 아니오 |
| `POST /api/community-messenger/monitoring/events` | 157 | 성능 계수기(`cm_monitoring_rollup_add`)만 | 예 |
| `POST /api/feed-ads/events` | 82 | 피드 광고 노출·클릭 기록(**비로그인도 같은 기록**) | 아니오 |
| `POST /api/community-messenger/trade-chat-list-meta` | 53 | **읽기** — 거래 채팅 목록 썸네일·가격 보강(쓰기 없음) | 예 |
| `POST /api/posts/listing-visibility` | 35 | **읽기** — 목록 글의 공개 상태·찜 여부(쓰기 없음) | 아니오(로그인이면 찜 여부 추가) |
| **합계** | **513** | | |

- 넣지 않은 것: 통화 세션 `PATCH /api/community-messenger/calls/sessions/[sessionId]`(하루 1,659 — 생존 신호·수락·종료가 한 경로라 본문을 읽어야 나눌 수 있음 · 통화 변경 규정 대상) · 기기 등록·앱 언어·앱 버전 보고(제재 회원의 기기 정보는 지금처럼 막는다).

## 2. 설계

| 묶음 | 경로 | 바꾸는 것 | 제재 회원에게 바뀌는 것 |
|---|---|---|---|
| ① 기록(비로그인 허용) | `launch-intro/events` · `feed-ads/events` | `isNonMemberMutationPath` 에 정확한 경로 2개 추가(팝업 이벤트와 같은 칸) | 없음 — 비로그인 방문자와 같은 기록만 남긴다. 지금도 로그아웃하면 기록된다 |
| ② 기록(로그인) | `community-messenger/monitoring/events` | 같은 칸(NON_MEMBER) | 정지 회원의 성능 계수 1줄이 더 쌓일 수 있음 — 회원 데이터·상품 데이터 아님. 차단·탈퇴는 세션 회수로 라우트 로그인 확인에서 막힘 |
| ③ POST 로 하는 읽기 | `trade-chat-list-meta` · `listing-visibility` | 쓰기 관문 대신 **읽기 관문**(`enforceApiMemberReadPolicy` — 토큰 클레임 `dibay_m`, DB 0)을 적용 | 없음 — GET 읽기와 같은 규칙(차단·탈퇴 403). 정지 회원은 지금 GET 읽기도 허용 |

- 효과(추정): 쓰기 관문 하루 3,322 → 약 2,800 (**−513**). 요청 수에 비례하던 몫(인트로·광고 기록은 광고 노출 수 × 회원 수)이라 회원이 늘수록 차이가 커진다.
- 불변: 다른 모든 쓰기의 「항상 DB 다시 읽기」(P0-R3) · 약관·가입 관문 · 라우트 인증 · 세션 의미 · EXEMPT 목록 개수 계약(16 — ①②는 EXEMPT 가 아니라 NON_MEMBER).

## 3. 영향 · 깨질 수 있는 것

| 항목 | 내용 | 막는 법 |
|---|---|---|
| 분류 계약 시험 | `lib/auth/__fixtures__/member-p0-mutation-classification.csv` 5행 · `member-action-registry` 계약 시험 | 같은 PR 에서 표·시험을 함께 바꾼다(5행 NON_MEMBER/READ) |
| 광고 측정 | 인트로·피드 광고 노출 기록이 정확히 같은 함수로 들어감(관문만 빠짐) | 기록 함수·한도(`enforceAdEventRecordQuota`) 그대로 |
| 비슷한 이름의 다른 경로 | 정확한 경로만 비교(하위 경로·접두어 없음) | 시험: 비슷한 경로는 기존대로 관문 |
| ③ 읽기 관문 | 클레임 없으면 지금 GET 과 같이 프로필 1번 조회 | 시험: 차단 클레임 → 403 |

## 4. Auth HARD LOCK Amendment 초안 (승인 시 `docs/auth-hard-lock.md` 끝에 추가)

> ## Amendment 2026-12-01 — 회원 쓰기가 아닌 POST 5개의 쓰기 관문 제외 (Reopen §4 trigger 4: 보안·운영 요구 — 운영 Supabase 요청이 요청 수에 비례 · Owner 「…」)
> 설계: `docs/audit/supabase-request-surge-2026-11-18/write-gate-nonproduct-exempt-design-2026-12-01.md`
> Contract delta:
> - `isNonMemberMutationPath` 에 `POST /api/launch-intro/events` · `POST /api/feed-ads/events` · `POST /api/community-messenger/monitoring/events` 추가(정확한 경로).
> - `POST /api/community-messenger/trade-chat-list-meta` · `POST /api/posts/listing-visibility` 는 쓰기 관문 대신 GET 읽기 관문(P2-6, 클레임 우선)을 적용.
> - 의미: 위 5개는 회원 데이터를 만들거나 바꾸지 않는다(기록 3개는 비로그인 방문자와 같은 기록, 2개는 읽기). 차단·탈퇴 회원의 읽기는 P2-6 으로 계속 403.
> - 불변: 다른 모든 쓰기의 P0-R3 DB 재확인 · 약관·가입 관문 · Route Handler 인증 · Session / Destination / Completion / Profile 의미 · EXEMPT 16.
> 증거: 분류 표·계약 시험 · 관문 시험(5개 통과·비슷한 경로 관문·차단 클레임 읽기 403).

## 5. 검증 (구현 뒤)

- 시험: 위 표 · 운영 반영 다음 날 쓰기 관문 RPC 하루 건수(Vercel `/_middleware` → `member_write_gate_snapshot`)와 5개 경로 응답 코드 분포가 전날과 같은지.
- 실기기: 인트로 광고 1회 노출 → 기록 1건(운영 DB) · 거래 채팅 목록 썸네일 표시 · 마켓 목록 숨김 글 걷힘 — Android 1대.

## 5-1. 구현 결과 (2026-12-01 · Owner 「승인」)

- 독립 재감사 반영: 성능 기록(`monitoring/events`)은 로그인이 필요한 경로라 NON_MEMBER 로 두면 차단·탈퇴 회원이 관리자 성능 숫자에 가짜 값을 쌓을 수 있다 → **읽기 관문(클레임 우선, DB 0)** 묶음으로 옮김. 효과(−513/일)는 같다.
- 약관 관문 변화를 Amendment 에 정확히 적음(5개는 약관 미동의 회원도 통과 — 회원 데이터 안 바꿈).
- 시험: 쓰기 관문 없음 5개 · 읽기 관문 3개 차단·탈퇴 403·정지 통과 · 비슷한 경로 쓰기 관문 403 — 고치기 전 코드에서 실패 확인.

## 6. 확인 못 한 것

- 5개 경로의 요청 수는 11-30 하루 값(시험 기기 포함).
- 통화 세션 PATCH 를 나누는 방법(본문 기준)은 이번 범위 밖 — 통화 변경 규정으로 따로.

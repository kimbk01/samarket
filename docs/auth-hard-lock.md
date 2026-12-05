# DIBAY Auth HARD LOCK

**Status:** AUTH HARD LOCK  
**Locked at:** 2026-08-05  
**HEAD / Production:** `0d6da8324` (`0d6da83241498bbba6e53208c22928e2d62a521e`)  
**Product code change at lock:** 0  
**Code First Break:** NO / NOT PROVEN  

This document is the final operational freeze for the Auth program through Slice 9.  
It does **not** redesign Auth. It freezes Authority, SSOT, evidence, and reopen policy.

Companion rule: `.cursor/rules/dibay-auth-hard-lock.mdc`  
Evidence bundle: `.qa-logs/auth-slice10-hard-lock-2026-08-05/`

---

## 0. Program status at LOCK

| Stage | Status |
|---|---|
| Phase A | LOCK |
| Phase B | LOCK |
| Slice 1 | LOCK |
| Slice 2 | RUNTIME PASS / CLOSED |
| Slice 3 (Kakao) | BLOCKED / CLOSED |
| Slice 4 (Google) | PARTIAL_EXTERNAL_CLOSED |
| Slice 5 (Apple) | PARTIAL_EXTERNAL_CLOSED |
| Slice 6 (Common Completion) | DEPLOYED RUNTIME PASS / CLOSED |
| Slice 7 (Profile Writer) | RUNTIME PASS WITH EXISTING EXTERNAL LIMITATIONS / CLOSED |
| Slice 8 (State Machine) | DEPLOYED RUNTIME PASS / CLOSED |
| Slice 9 (Member Product) | AUTH MEMBER PRODUCT PASS WITH OPS LIMITATIONS / CLOSED |
| Slice 10 | **AUTH HARD LOCK** |

### Product PASS scope (Slice 9)

Directly verified PASS:

- Android Google (Samsung / Xiaomi)
- Session / Profile / Completion / Client Sync / Navigation (×1)
- Cold / Resume / Logout / Restore block
- A→B Account Isolation

Existing External (unchanged; not product FAIL):

- Kakao → BLOCKED / CLOSED
- Apple → PARTIAL_EXTERNAL_CLOSED
- Google iOS → PARTIAL_EXTERNAL_CLOSED

OPS NOT_RUN (Slice 9; not product FAIL):

- Email Admin/QA
- Windows Web

---

## 1. Authority LOCK

| Concern | Owner (final) | SSOT / modules |
|---|---|---|
| Session Lifecycle | `dibay-session-manager` / `DibaySessionPhase` | `lib/auth/dibay-session-manager.ts`, `lib/auth/dibay-session-policy.ts`, `lib/auth/state/auth-session-lifecycle-ownership-contract.ts` |
| Common Completion (client) | `finishClientAuthLogin` → `runCommonAuthClientCompletion` | `lib/auth/finish-client-auth-login.client.ts`, `lib/auth/completion/run-common-auth-client-completion.client.ts` |
| Profile Writer | `ensureAuthProfileForLogin` (+ Google hard gate `ensureProfileForUserId`) | `lib/auth/completion/ensure-auth-profile-for-login.server.ts`, Slice 7 contracts |
| Destination | `resolveCommonAuthDestination` | `lib/auth/completion/resolve-common-auth-destination.server.ts` |
| Client Sync | `syncCommonClientSessionAfterAuth` | Slice 6 Client Sync owner |
| Thin Handoff | `buildNativeAuthCompletionHandoff` | `lib/auth/completion/build-native-auth-completion-handoff.client.ts` |
| Identity | Provider login + `user_auth_identities` (PLAN_I2 boundary) | Slice 7-4 identity I2 contracts |
| State Boundary | PLAN_B4 · NO_MEGA_FSM | `lib/auth/state/auth-state-boundary-contract.ts` |
| Provider Boundary | Adapter / native start → Thin Handoff only | `lib/auth/state/auth-completion-provider-ui-boundary-contract.ts` |
| Observability | `auth-lifecycle-trace` (PLAN_T1; non-driving) | `lib/auth/oauth/auth-lifecycle-trace.ts`, Slice 8-2 contract |
| UI Presentation | loading / error / handoff forward only | Slice 8-4 UI forwarders |
| QA External Classification | QA tokens ≠ product enums | `lib/auth/state/auth-external-classification-contract.ts` |

### Forbidden under HARD LOCK (without reopen)

- Unified mega Auth FSM
- Dual Completion pipelines for the same request
- Provider/UI owning Destination / Profile / Session phase
- Trace / QA tokens driving product Auth meaning
- Reopening Slice 6–9 “to tidy” without Reopen Policy (§4)

---

## 2. SSOT LOCK

| SSOT | Location | Slice closed |
|---|---|---|
| Completion | `lib/auth/completion/*`, `COMMON_AUTH_COMPLETION_OWNERS` | 6 |
| Profile Writer | `ensureAuthProfileForLogin` + Google hard gate contracts | 7 |
| State Boundary | `lib/auth/state/auth-state-boundary-contract.ts` (+ 8-2…8-5) | 8 |
| External Classification | `lib/auth/state/auth-external-classification-contract.ts` | 8-5 |
| Product Acceptance | `.qa-logs/auth-slice9-member-product-pass-2026-08-05/` | 9 |

Architecture fixed: **NO_MEGA_FSM** · Boundary strategy **PLAN_B4** · Trace naming **PLAN_T1**.

Verify scripts (do not delete or hollow out without reopen):

- `verify:auth-state-boundary-contract`
- `verify:auth-lifecycle-trace-observability-contract`
- `verify:auth-session-lifecycle-ownership-contract`
- `verify:auth-completion-provider-ui-boundary-contract`
- `verify:auth-external-classification-contract`
- Related Slice 6/7 completion / profile / thin-handoff / identity contract tests

---

## 3. Evidence LOCK

| Bundle | Path |
|---|---|
| Program status | `.qa-logs/auth-program-status-2026-08-05/` |
| Slice 6 Deployed Runtime | `.qa-logs/auth-slice6-7-deployed-runtime-2026-08-05/` |
| Slice 7 Deployed Runtime | `.qa-logs/auth-slice7-6-deployed-runtime-2026-08-05/` |
| Slice 8 Deployed Runtime | `.qa-logs/auth-slice8-6-deployed-runtime-2026-08-05/` (`SLICE8-6-REPORT.*`) |
| Slice 9 Product PASS | `.qa-logs/auth-slice9-member-product-pass-2026-08-05/` (`SLICE9-REPORT.*`) |
| This HARD LOCK | `.qa-logs/auth-slice10-hard-lock-2026-08-05/` |

Frozen facts:

- HEAD = origin/main = Production alias target at lock: **`0d6da8324`**
- Slice 8-6 / 9 deploy gate: Production `dpl_FcH1fDQAWggLMvrpmfUmQLtQwCZF` · `samarket.vercel.app`
- Product code change for Slice 8–10 lock path: **0**
- Runtime PASS: Android Google Samsung/Xiaomi (login, completion chain ×1, cold/resume/logout, restore block)
- Product PASS: Slice 9 matrix (plus A→B isolation PASS)
- External + OPS scopes: as in §0

---

## 4. Reopen Policy

Auth may be reopened **only** when at least one applies:

1. New Provider addition
2. Product Auth contract change (Destination / Completion / Session / Profile meaning)
3. New **Code First Break** directly proven in Runtime (product path)
4. Security requirement change forcing Auth contract edit
5. Platform policy change that requires contract modification

### Do **not** reopen for

- QA environment differences
- External auth automation limits
- Instrumentation / CDP / tooling limits
- OPS **NOT_RUN** rows (Email Admin/QA, Windows Web)
- Maintaining **PARTIAL_EXTERNAL_CLOSED** / **BLOCKED/CLOSED** external judgments
- Cosmetic refactors, dead-code sweeps, or “cleanup” without a reopen trigger above

### Reopen procedure (mandatory)

1. Explicit user approval citing which reopen trigger applies
2. Record First Break / contract delta before any product edit
3. Do not silently reopen Slice 6–9
4. After change: new contract + Runtime/Product evidence as required; update this HARD LOCK or supersede with dated amendment

---

## 5. AUTH HARD LOCK declaration

```
AUTH HARD LOCK

HEAD / Production: 0d6da8324
Authority LOCK: YES (§1)
SSOT LOCK: YES (§2)
Runtime Evidence LOCK: YES (§3)
Product PASS: AUTH MEMBER PRODUCT PASS WITH OPS LIMITATIONS / CLOSED (Slice 9)
External scope: Kakao BLOCKED/CLOSED; Apple & Google iOS PARTIAL_EXTERNAL_CLOSED
OPS limitations: Email Admin/QA NOT_RUN; Windows Web NOT_RUN
Code First Break: NO / NOT PROVEN
Reopen Policy: §4
Product implementation under lock: FORBIDDEN without §4 reopen
```

**AUTH HARD LOCK — DECLARED.**

---

## Amendment 2026-10-18 — consent version single authority (Reopen §4 trigger 3: Code First Break)

OWNER execution approval 2026-10-18 (DIBAY FIRST ENTRY + ADMIN LEGAL CMS 계약 준수 복구).
First Break (audit B11): `resolvePostLoginRoute` (Destination) and `/api/me/signup-status` re-derived consent
with STORE_* constants while `getOnboardingStatus` used the CMS-required version — after an Admin publish of a
new version the destination disagreed with the server gate.
Contract delta: **none in meaning** — Destination still = consent-only gate; it now judges with
`OnboardingStatus.requiredConsent` (the same CMS versions). Session / Completion / Profile writer unchanged.
SSOT: `docs/dibay-first-entry-legal-consent-ssot.md`.

---

## Amendment 2026-10-21 — auth 통합 SSOT (Reopen §4 trigger 3 Code First Break · trigger 4 보안)

OWNER 승인 2026-10-21: `docs/dibay-auth-full-audit-ssot-design-2026-10-21.md` 7개 묶음 일괄 구현.
Contract delta:
- Identity: Naver 비활성 · 이메일 일치로 기존 계정 세션 발급 금지(웹 자동 연결 포함) · native 로그인은 owner 자격 증명을 덮어쓰지 않음 · owner 세션 재발급 = magiclink 주경로.
- Completion 입력: 아이디(password) 로그인도 `consentComplete` 를 Destination 에 전달 (Destination 의미 불변 — 동의 1조건).
- Session: 다른 탭 명시적 로그아웃 broadcast → 같은 wipe + 하드 리로드 · 탭 단위 A→B 감지 wipe · logout-all 이전 발급 토큰의 registry 자동 재등록 금지.
- 불변: NO_MEGA_FSM · PLAN_B4 · Thin Handoff · resolveCommonAuthDestination 단일 Destination.

---

## Amendment 2026-10-30 — 관리자 가드 요청당 1회 조회 (Owner 승인 2026-10-30 「1단계 진행」)

OWNER 승인 2026-10-30: 요청 증폭 근본 수정 1단계 (설계: `docs/audit/supabase-request-fanout-root-fix-design-2026-10-30.md` §2 A-1).
First Break (운영 `pg_stat_statements` 7.86일): 관리자 API 1회가 `profiles` 3회 · `admin_memberships` 4회를 조회
(`requireAdminApiUser` → `requireAdmin` 후 `requireAdminApiActor` 가 같은 행을 다시 읽음). admin_memberships 94,691회.
Contract delta: **판정 의미 없음** — 같은 요청에서 이미 읽은 행을 재사용만 한다.
- `requireAdmin(userId, { profile })` — 세션 확인이 읽은 profile 재사용, 판정과 membership 행을 `loadPrivilegedAdminMembership` 1회로 함께 얻음
  (판정식 = `hasActiveAdminMembershipOrLegacyRole` 와 동일: 활성 membership role 이 admin·super_admin).
- `requireAdminApiUser` 가 profile·membership 을 반환 → `requireAdminApiActor` 재조회 0회. 정지 운영자 차단(AD-07)·최고관리자 예외·직원 권한 로드 불변.
Session / Destination / Completion / Profile writer 불변. 회원 공통 가드(proxy) 변경 없음.

---

## Amendment 2026-10-30 (2) — 세션 확인 반복 중지 (Owner 승인 2026-10-30 「2-A·2-C 진행」)

First Break: `components/auth/AuthSessionBoundary.tsx` 의 `/api/auth/session` 1초 probe 가 「로그인됨」 확인 뒤에도 멈추지 않음
(effect 의존성에 `sessionApiAuthenticated` 누락 — 컴포넌트 테스트 재현: 10초 11회).
Contract delta: **없음** — probe 는 확인 전 1초 간격 그대로, 확인되면 중지. `sessionApiAuthenticated` 는 기존과 같이 true 로만 바뀐다.
Session / Destination / Completion / Profile 불변.

---

## Amendment 2026-10-30 (3) — 회원 쓰기 검사 1회 조회 (Owner 승인 2026-10-30 「2-A·2-C 진행」·「적용 허용·진행」)

First Break (운영 `pg_stat_statements` 7.86일): proxy PRODUCT_WRITE 검사가 회원 상태(profiles status·deleted_at)·동의 행(profiles terms·privacy·role)·
활성 관리자(admin_memberships)를 각각 조회 — 쓰기 1회당 서버→DB 직렬 왕복 3~4회(왕복당 42~117ms).
Contract delta: **판정 의미 없음** — DB 함수 `member_write_gate_snapshot(p_user_id)` 1회로 같은 행을 읽고, 판정은 기존 TS
(`resolveMemberAccountLifecycle`·`assertMemberProductAction`·`hasStoreTermsConsent`·`isPrivilegedAdminRole`) 그대로.
- P0-R3 유지: 캐시 없이 매 쓰기 요청 DB 새로 읽기, 조회 실패·프로필 없음·형식 오류 → 503 fail-closed.
- 약관 필수 버전은 기존 단일 권위 `resolveRequiredConsentVersionsStrict` (Amendment 2026-10-18) 그대로.
- 차이 1건(오류 코드만): 이전에는 상태 조회 성공 후 동의 조회만 실패하면 `consent_state_unavailable`, 이제 한 번에 읽으므로 같은 상황이 `account_state_unavailable` — 둘 다 503 fail-closed.
- 운영 DB 적용 2026-10-30 · 전 회원 137명 대조: 프로필 129명 9개 값 일치, 프로필 없음 8명 `found=false` 일치, 실행 권한 service_role 만.

---

## Amendment 2026-10-31 — 로그아웃 후 재로그인 401 · 세션 실패 응답 공유 (Reopen §4 trigger 3: Runtime 에서 증명된 Code First Break)

1. **로그아웃 후 같은 기기 재로그인 → 최대 5분 `/api/auth/session` 401** (2026-10-31 07:53~08:05 PHT Android `qqqq` 실기 · Vercel 로그 · 운영 `user_sessions`)
   - 원인: 단일 로그아웃(`app/api/auth/logout`)은 registry 행만 무효화하고 `profiles.active_session_id` 를 남겼다.
   - 재로그인 `syncActiveSessionForUser` 가 같은 기기에서 그 id 를 재사용했다. 300초 throttle 안이라 registry upsert 를 건너뛰어 무효화된 행이 남았다.
   - Contract delta: 로그아웃 시 `profiles.active_session_id` 를 **로그아웃한 id 와 같을 때만** null (logout-all 과 같은 정리). 무효화 행 재활성화 금지 정책은 그대로다.
2. **동시 세션 검증 실패 시 「failed to pipe response」 500** (2026-10-31 00:25 UTC 운영 POST messages)
   - 원인: `validateActiveSessionLightDeduped` 의 single-flight 가 실패 Response 1개를 합류한 호출자에게 같이 돌려줬다.
   - Contract delta: 실패 내용(status·본문·헤더)만 공유하고 응답은 호출자마다 새로 만든다. status·본문 불변.
Session / Destination / Completion / Profile 의미 불변.

---

## Amendment 2026-10-31 (2) — 쿠키 없는 요청의 공용 세션 번호 `"∅"` 제거 (Reopen §4 trigger 3 · Owner 승인 2026-10-31 「1단계 진행」)

First Break (운영 `user_sessions`): 활성 세션 쿠키가 없으면 세션 번호로 `"∅"` 를 그대로 써서, 전역 UNIQUE `session_id` 한 줄을
사용자끼리 덮어썼다 (같은 행이 iPhone `w테스트1` → Android `q테스트1` 로 바뀜). 설계: `docs/audit/auth-cookieless-session-sentinel-design-2026-10-31.md` 1단계.
Contract delta: 쿠키 없는 요청의 세션 번호 = 사용자별 `cookieless:<userId>` (`/api/auth/session` · `ensureApiRouteAuthGate` · 매장 상품 API).
판정 불변 — 쿠키 없는 요청은 지금처럼 등록 후 통과, 전체 로그아웃 이후 발급 토큰 검사(P2-5)·무효화 행 재활성화 금지 그대로.

---

## Amendment 2026-11-01 — 필수 약관 버전을 버전 번호만 1회로 읽기 (Owner 승인 2026-11-01 「순서 2 진행」)

근거: 운영 edge_logs 10-31 24시간 `app_legal_documents` 3,237회 — 쓰기 검사·회원 접근 판정마다 약관·개인정보를 각각
최대 20행 **본문 포함**(약 11KB) 읽고 버전만 썼다. 30초 기억은 서버 인스턴스별이라 거의 무효. 설계: `docs/audit/supabase-request-fanout-full-root-cause-2026-11-01.md` 순서 2.
Contract delta: `readRequiredConsentVersions` 가 `required_consent_versions('ko')` 1회로 버전만 받는다. 고르는 규칙은 기존
`pickCurrentPublishedLegalDoc` 와 같다(종류별 적용 시각 최신 20행 → 적용 시각 없음 또는 지난 것 → 적용·게시 시각 최신).
호출 실패·예외 → 기존 문서 읽기 경로. 게시 문서 없음 → STORE_* fallback, 읽기 실패 시 lastGood·strict fail-closed 그대로.
판정 불변 — 동의 버전 비교·재동의 판정·관리자 판정 변경 없음.

---

## Amendment 2026-11-01 (2) — 가입 상태 확인 1회 조회 · 필요 항목 없는 기능 게이트 조회 생략 (요청 증폭 근본 수정 순서 4 · Owner 「순서 4 진행」)

1. `getOnboardingStatus` 의 프로필 · 기본 주소 · 활성 관리자 조회(DB 3회)를 DB 함수 `member_onboarding_facts` 1회로 묶었다
   (마이그레이션 `20271101030000`, 실행 권한 service_role 만). 함수가 없거나 실패하면 기존 표별 조회로 넘어간다.
   - 판정(동의 버전·@id·전화·관리자 면제·가입 완료)은 TS 그대로. 관리자 판정 = 활성 membership role 만 (기존과 같음, 사용자당 활성 1행 unique).
   - 차이 1건: 기존 주소 조회의 900ms 시간 제한은 함수 경로에 없다(같은 1회 왕복 안에서 읽음). 함수 실패 시 기존 경로는 시간 제한 그대로.
   - 운영 대조 2026-11-01: 전 회원 137명 — 프로필 129명 21개 값 일치 · 프로필 없음 8명 일치 · 주소 137/137 · 관리자 137/137.
2. `requireProfileFieldsForAction` 은 필요한 항목이 없는 기능(`messenger_open` — 메신저 bootstrap·home-sync·방 목록 GET)이면 프로필·주소를 읽지 않고 통과.
   - 차이 1건: 이전에는 이 경우에도 프로필 조회 오류면 500 이었다(판정에는 쓰지 않는 값). 이제 통과. 계정 상태 차단은 P2-6 읽기 정책이 그대로 담당.
Session / Destination / Completion / Profile 의미 불변.

---

## Amendment 2026-11-01 (3) — 접속 상태 하트비트 쓰기를 P0-R3 EXEMPT 로 (Owner 「설계대로 구현」 · 설계 `docs/audit/presence-write-gate-exempt-design-2026-11-01.md`)

- Contract delta: `POST /api/community-messenger/presence` 를 `MEMBER_MUTATION_EXEMPT_RULES` 에 추가 — EXEMPT 인벤토리 **13 → 14**, DENY(쓰기 검사) 경로 279 → 278 (`lib/auth/__fixtures__/member-p0-mutation-classification.csv`).
- Contract delta (2026-11-12, Owner 「옛 모임 전부 삭제」): 옛 모임 API(`/api/community/meetings/**`·`/api/philife/meetings/**`·`meeting-ensure-participant`) 23행 삭제 — DENY(쓰기 검사) 경로 279 → 256.
- 이유: 12초 하트비트마다 쓰기 검사 DB 함수(`member_write_gate_snapshot`) 1회 — 24h 약 5,300건. 본인 접속 상태 행 1개만 쓰고 상품·다른 회원 데이터 쓰기 없음. 동의 검사는 이미 제외(`telemetry_or_removed`).
- 상태별: 차단·탈퇴 = 로그인 금지·세션 회수라 라우트 로그인 확인(401)에서 막힘(변화 없음). 정지 = 로그인·열람 허용 상태라 접속 상태 기록 허용(앱을 켜면 「온라인」). 정지 회원의 메시지·글 등 다른 쓰기는 그대로 403.
- 불변: 하트비트 12초·신선도 15초(NEW-22)·온라인/자리비움 판정·같은 방 푸시 억제·자동 읽음·라우트 로그인 확인·요청 제한(180/분)·다른 모든 쓰기의 검사.
Session / Destination / Completion / Profile 의미 불변.

---

## Amendment 2026-11-02 — 관리자 판정 조회 캐시 (Owner 「15초 허용·구현」 · 설계 `docs/audit/admin-membership-read-cache-design-2026-11-02.md`)

- Contract delta: 관리자 **판정** 경로(`loadPrivilegedAdminMembership` · `hasActiveAdminMembershipOrLegacyRole` / `resolveEffectiveAdminRole`)가 활성 membership 행을 서버 프로세스 메모리에 재사용 — **있음 15초 · 없음 60초** · 같은 사용자 동시 조회 1회 · 조회 오류는 캐시하지 않음(가드는 지금처럼 deny).
- **반영 지연 (Owner 허용 2026-11-02):** 권한 회수는 처리한 서버 인스턴스에서 즉시, **다른 인스턴스에서는 최대 15초** 늦게 거부된다. 권한 부여는 다른 인스턴스에서 최대 60초 늦게 통과. 정지 운영자 차단(AD-07, profile 판정)·강제 로그아웃(세션 회수)은 캐시 대상이 아니라 즉시.
- 변경·대상 확인 경로(`loadActiveAdminMembership` 직접 — 권한 부여·회수·회원 삭제·제재 대상 확인·`/api/admin/me`·관리자 알림 수신자)는 캐시 없이 매번 DB. `upsertActiveAdminMembership`·`revokeActiveAdminMembership` 성공 직후와 권한 부여·회수 시작 시 대상 사용자 캐시 무효화.
- 이유: 24h `admin_memberships` 3,474건(관리자 계정 2,230 · 일반 회원 1,244) — 요청마다 같은 행 재조회.
- 불변: 판정식(활성 membership role 이 admin·super_admin) · 최고관리자 예외 · 직원 권한 로드 · 세션 확인 · DB·RLS.
Session / Destination / Completion / Profile 의미 불변.

---

## Amendment 2026-11-08 — Windows 셸 로그인을 기본 브라우저로 (Reopen §4 trigger 5: 플랫폼 정책 · Owner 「W2 구현」)

- **First Break:** Windows 데스크톱 셸(WebView2, W0 빌드)에서 Google 로그인 시 Google 이 「보안 코드」를 요구 → 정상 로그인 불가 (노트북 실기 화면 2026-11-08). 근거: Google OAuth 정책 — 앱이 제어하는 임베디드 user-agent 금지.
- **Contract delta:** Windows 셸(브리지 v2 이상)에서만 `web_oauth_start` 의 실행 위치를 「앱 창 안」 → 「기본 브라우저」로 바꾼다.
  - 서버 경로는 Android Custom Tab 과 같다: `launch=native` → `capacitor-return` → `dibay://auth/callback` → 셸 `auth.return` → `deliverNativeOAuthReturnUrl(…, "windows_shell")` → `/auth/callback`.
  - Destination·Completion·Session·Profile 의미는 무변경이다.
  - 방식 결정표(`oauth-native-routing.ts`) 무변경. 서버·Supabase 설정 무변경.
  - Android·iOS·브라우저 경로 무변경 (분기 조건 `isDibayWindowsShell()` + 셸 v2).
- **계획서:** `docs/audit/windows-shell-w2-login-plan-2026-11-08.md`
- **Evidence:** 코드 PASS(계약 테스트 19건 · 인증 테스트 · 타입검사). 실기 W2-1~7 은 노트북 셸 0.2.0.0 설치 후 — 그 전까지 NOT_PROVEN.

## Amendment 2026-11-08 (2) — Windows 셸 기본 브라우저 로그인(W2) 되돌림 (Owner 「W2 되돌리기」)

- 노트북 실기: Google 로그인 시 크롬 창이 열리는 동작이 Owner 가 원하는 화면이 아님 → Owner 지시로 W2(`a86a303c3`) 전체를 되돌린다.
- 결과: Windows 셸 로그인은 W0 상태(앱 창 안 웹 OAuth)로 돌아간다. 카카오·Apple 은 앱 창 안, **Google 은 Google 정책(임베디드 로그인 금지)으로 보안 코드 요구 — 미해결**. Windows 앱의 Google 버튼 처리는 Owner 결정 대기.
- 인증 계약은 W2 이전과 같다. Android·iOS·브라우저 무변경(W2 때도 무변경).

## Amendment 2026-11-08 (3) — Windows 셸 Google 로그인만 기본 브라우저 (Owner 「구글은 다른 창이 뜨는 부분이면 그렇게 해야지」)

- Owner 결정: Google 버튼을 숨기지 않는다. Google 은 Google 정책(임베디드 로그인 금지)상 같은 창이 불가하므로 **Google 만** 기본 브라우저로 로그인한다. 카카오·Apple 은 같은 창(W0)을 유지한다.
- 내용: W2(`a86a303c3`) 코드를 다시 넣되, 분기 조건을 `provider === "google"` 로 좁혔다. 셸 `Program.cs` 빌드 오류 CS0029 를 고쳤다. 셸 0.4.0.0.
- Contract delta 는 Amendment 2026-11-08 과 같다(Google 한정). Android·iOS·브라우저 무변경.
- Evidence: 코드 PASS. 실기(Google 브라우저 로그인 → 앱 복귀)는 노트북 셸 0.4.0.0 설치 후 — NOT_PROVEN.

## Amendment 2026-11-08 (4) — PC QR 로그인 (Reopen §4 trigger 2: 새 로그인 방식 · Owner 「그래 만들어」)

- **계약 변경점:** 로그인된 휴대폰 디바이 앱이 PC(Windows 앱) 로그인 요청을 승인하면, PC 에 **그 회원의 세션**을 1회 발급한다.
- **세션 발급 방식은 새로 만들지 않았다:** 네이티브 로그인과 같은 `mintNativeOwnerSessionViaMagicLink`(메일 발송 없음)를 쓴다.
- **로그인 뒤 처리도 같다:** 탈퇴 회수 → `resolveCommonAuthDestination` → `syncActiveSessionForUser`. 클라 완료는 `finishClientAuthLogin`(Set-Cookie 동기화 = 네이티브 교환과 같은 경로)이다.
- Destination·Completion·Session·Profile 의미는 무변경이다. 완료 경로를 둘 만들지 않았다.
- **보안 장치:**
  - 2분 만료
  - 승인·소비 각 1회(조건부 UPDATE)
  - QR 의 nonce 와 PC httpOnly 쿠키 비밀값을 분리 — 해시만 저장
  - 휴대폰 확인 화면(기기·시각·위치)
  - 차단·탈퇴 회원 거부(정지는 로그인 허용 규칙 그대로)
  - IP·회원별 횟수 제한
  - 감사 기록 `auth.pc_qr_login_approve` · `auth.pc_qr_login`
- **중앙 변경 게이트:** `POST /api/auth/qr-login/start`·`approve` 를 EXEMPT 로 추가했다(14 → 16). 라우트가 자체 판정한다 — 다른 로그인 라우트와 같은 방식이다.
- **DB:** `public.pc_login_requests`(RLS 강제·service_role 전용). **운영 적용은 Owner 별도 승인이다.** 적용 전에는 QR 영역이 숨겨진다(시작 API 503).
- **설계:** `docs/audit/windows-qr-login-design-2026-11-08.md`

## Amendment 2026-11-08 (5) — 앱 로그인 응답 활성 세션 쿠키 운반 (Reopen §4 trigger 3: Code First Break · Owner 「묶음 1 진행」)

- **First Break (테스트 재현):** `POST /api/auth/native/exchange` 최종 응답이 Supabase 세션 쿠키만 싣고, 로그인 처리가 임시 응답에 쓴 `samarket_active_session_id` 를 버렸다. 탈퇴 거절 응답도 쿠키 삭제를 싣지 않았다.
- **Contract delta:** 임시 응답을 쿠키 운반 응답으로 두고 최종 응답에 옮긴다.
  - 성공: 전부 옮긴다.
  - 실패: 삭제 쿠키만 옮긴다 — 실패한 로그인이 세션 쿠키를 남기지 않는다.
- Destination·Completion·Session·Profile 의미는 무변경이다. 웹 OAuth·PC QR·비밀번호 경로는 이미 같은 응답에 쓰므로 무변경이다.
- **Evidence:** `app/api/auth/native/exchange/__tests__/route-active-session-cookie.test.ts` (성공 200 에 활성 세션 쿠키, 탈퇴 403 에 삭제만). 앱 실기 NOT_PROVEN.
- **감사:** `docs/audit/post-plan-backlog-audit-2026-11-08.md` B-3

## Amendment 2026-11-08 (6) — `/api` 게이트 갱신 없는 서명 검증 · proxy 만료 임박 캐시 건너뛰기 (Reopen §4 trigger 2: Session 계약 변경 · Owner 「3-1 승인 (조건 2)」)

- **First Break:** 운영 증명 결함 없음 — 최근 3일 auth 로그 갱신 충돌 `refresh_token_already_used` 0건. trigger 3 이 아니라 trigger 2(세션 갱신 소유권 정의, Owner D3 원칙 승인 → 3-1 조건 2 인용 승인)로 재개.
- **근거(운영·문서):**
  - 세션 갱신의 64~84% 가 서버에서 발생 (11-05 483/577 · 11-06 208/277 · 최근 24h 287/459, auth 로그 `referer` 로 구분).
  - Supabase 갱신 한도는 IP 단위 1,800회/시·순간 30회 (`guides/auth/rate-limits`) — 서버 갱신은 공유 Vercel IP 로 몰림.
  - `/api` 게이트는 쿠키를 쓸 수 없어 갱신 결과를 버렸다 (`setAll` 무동작).
- **Contract delta:**
  - `/api` read·mutation 게이트(`resolveApiIdentity`)는 쿠키의 access token 을 `getClaims(token, { allowExpired: true })` 로 **서명만** 검증해 사용자를 식별한다 — 세션 로드·갱신 0. 토큰을 못 읽거나 검증 실패 시 기존 경로로 폴백.
  - proxy 화면 문서·RSC 경로는 서버 측 유일 갱신자로 유지. 12초 신원 캐시가 적중해도 토큰이 만료 90초 이내면 캐시를 쓰지 않고 갱신한다(RSC 갱신 유실 경로 제거).
  - Route Handler 의 인증·갱신, 401 계약, Session Lifecycle 소유(`dibay-session-manager`)는 **무변경**.
- 보안 수준 동일: 기존 `getClaims()` 로컬 검증도 세션 폐기를 확인하지 않았다. 만료 토큰으로 식별한 사용자도 최종 인증은 Route Handler 가 한다. 차단·탈퇴 판정 규칙 무변경.
- **설계:** `docs/audit/phase3-auth-request-structure-design-2026-11-08.md` §3-1
- **Evidence:** `lib/auth/__tests__/read-access-token-from-cookies.test.ts`, `lib/auth/__tests__/api-gate-no-refresh.test.ts`. Production: auth 로그 서버 갱신 비중 감소·`already_used` 0 유지로 판정 (배포 후 측정).

## Amendment 2026-11-08 (7) — `/api` 세션 신선도 관문 (Reopen §4 trigger 2: Session 계약 변경 · Owner 「3-2a 승인 (조건 2)」)

- **First Break:** 운영 증명 결함 없음 (갱신 충돌 0건). trigger 2 로 재개 — 세션 갱신 시점 계약 변경.
- **근거(코드·운영):**
  - 앱이 보이게 되면 SDK 는 잠금을 잡고 `_recoverAndRefresh()` 로 만료 임박 세션을 갱신한다 (`@supabase/auth-js GoTrueClient.ts:3230-3261`).
  - 같은 순간 다른 리스너(복귀 감지 파일 73개)의 `/api` 요청은 갱신 완료를 기다리지 않고 만료 토큰으로 나가 Route Handler 가 서버에서 갱신 → 서버 갱신 64~84%·공유 IP 한도 위험.
- **Contract delta:**
  - 같은 출처 `/api/*` 요청은 브라우저 쿠키 토큰이 만료 90초 이내(또는 만료)일 때만 `auth.getSession()`(SDK 잠금 = 갱신 완료 대기, 단일 비행)을 기다린 뒤 나간다. 상한 3초 후·관문 오류 시 그대로 보낸다.
  - 제외: 통화 경로(`call` 포함, 통화 규정) · `/api/auth/*`(세션 관리자 경로, 잠금 교착 방지) · `/api/telemetry/*` · `/api/app/web-version`.
  - 설치: `components/app/AppBootProvider.tsx` 모듈 로드 시 1회 (`lib/auth/session-freshness-fetch-gate.client.ts`).
  - 무변경: 세션 수명 소유(`dibay-session-manager`), Route Handler 인증·갱신, 401 계약, Amendment (6) 게이트.
- **설계:** `docs/audit/phase3-auth-request-structure-design-2026-11-08.md` §7
- **Evidence:** `lib/auth/__tests__/session-freshness-fetch-gate.test.ts`. Production: auth 로그 서버 갱신 비중(목표 20% 이하)·`already_used` 0·`/api` 401 불변·C8 해제 시각 악화 없음 (배포 후 측정).

---

## Amendment 2026-11-18 — 로그인 확인 결과 공유 (Owner 승인 2026-11-18 「1부터 진행」 · 설계 `docs/audit/app-entry-device-fail-root-cause-design-2026-11-17.md` §24 D5)

First Break (11-18 Xiaomi 실측 · 채팅 알림 진입): `components/auth/AuthSessionBoundary.tsx` 의 1초 probe 가 공용 세션 조회(`fetchAuthSessionNoStore` 단일 비행·3초 「로그인됨」 캐시)와 결과를 공유하지 않아, 같은 순간 다른 확인과 `/api/auth/session` 이 따로 나간다(2회 측정 중 1회 연속 2회 · 3276ms·3760ms).
Contract delta: **판정 의미 없음** — 3초 캐시의 의미(200 「로그인됨」 확인)만 읽고 쓴다.
- probe 시작 때 캐시가 살아 있으면 요청 없이 같은 결과(확인됨)를 쓴다 · probe 가 `authenticated: true` 를 받으면 캐시에 기록한다.
- 401·비회원 표식(`noteGuest401`)·재시도·Supabase `getSession` 경로는 바꾸지 않는다(공용 조회 함수로 바꾸면 401 때 비회원 표식이 생겨 판정이 바뀌므로 쓰지 않음).
Session / Destination / Completion / Profile 불변.

---

## Amendment 2026-11-18 (2) — 진행 중 확인에 합류 (위 Amendment 의 보완 · 같은 승인 「1부터 진행」 · 설계 §24 D5)

First Break (11-18 Xiaomi·Samsung 운영 `4d4a1da` 실측 · 요청 헤더 기록): 위 Amendment 뒤에도 6회 중 5회 `/api/auth/session` 2회 — 세션 관리자(`ensureHealthy:bindAuthListener`)의 공용 조회가 먼저 시작해 Supabase 준비(최대 320ms)를 기다리는 사이 경계 확인(헤더 없음)이 나가고, 공용 조회는 기다린 뒤 캐시를 다시 보지 않고 요청했다.
Contract delta: **판정 의미 없음** — 공용 조회가 요청 직전에 ① 캐시를 다시 보고 ② 진행 중인 경계 확인 결과를 기다린다. 결과가 「로그인됨」일 때만 캐시 적중과 같은 200 · 아니면(401·실패·예외) 지금처럼 직접 요청하고 401 재시도·비회원 표식 그대로.

---

## Amendment 2026-11-19 — 공개 설정 GET 의 회원 상태 확인 제외 (Reopen §4 trigger 4: 보안·운영 요구 — 운영 Supabase 요청이 회원 수에 비례해 증폭 · Owner 「재개봉 승인」 2026-11-19)

설계: `docs/audit/supabase-request-surge-2026-11-18/d2-d3-d9-structure-analysis-2026-11-19.md` D3 · 구현 #488(공개 설정 CDN 캐시) 후속.

First Break / 근거 (PROD 11-18 · CODE): 모든 회원에게 같은 공개 설정(`startup-config`·`app-settings`·`main-bottom-nav`·`neighborhood-topic-options`·`public/categories`)을 CDN 에 캐시해도, 로그인 회원의 `/api` GET 은 proxy `enforceApiMemberReadPolicy`(P2-6)가 **CDN 보다 먼저** 신원 확인 + 회원 상태(`profiles status,deleted_at`, 인스턴스별 5초 캐시)를 조회한다 → 실행·화면마다 Supabase 조회가 남는다(운영 `profiles` 25,779건/일 1위, proxy 16,323건/일).

Contract delta:
- `isMemberReadExemptPath` 에 `PUBLIC_CONFIG_READ_PATHS` 5개 경로 추가(정확히 같은 경로만 · 하위 경로 없음).
- 의미: 차단·탈퇴 회원도 이 5개 **공개 설정**은 읽을 수 있다. 이 경로들은 라우트에 인증 요구가 없고(비로그인도 같은 응답), 회원 데이터·개인정보가 없다 → 차단 회원이 얻는 정보는 비로그인 방문자와 같다.
- 불변: 다른 모든 `/api` GET 의 P2-6 차단·탈퇴 403 · 쓰기 게이트(P0-R3) · Route Handler 인증 · Session / Destination / Completion / Profile 의미.

증거: `lib/auth/__tests__/api-member-gate-p2.test.ts` (공개 설정 5개는 신원 확인 없이 통과 · 비슷한 이름의 다른 경로와 회원 데이터 경로는 기존대로 403).

---

## Amendment 2026-11-19 (2) — 회원 상태·약관 동의를 토큰 클레임으로 (D5 · Reopen §4 trigger 4: 보안·운영 요구 — 운영 Supabase 요청이 회원 수 × 화면 수에 비례 · Owner 「D5 승인」 2026-11-19)

설계·감사: `docs/audit/supabase-request-surge-2026-11-18/remaining-f7-d5-audit-2026-11-19.md` §3 D5-1·D5-2 · §4 D5.

First Break / 근거 (PROD PHT 11-18 · Vercel 관측): proxy → Supabase 16,323건/일 중 `profiles` 10,229 — ① `/api` GET 마다 회원 상태(`status, deleted_at`, 인스턴스별 5초 캐시 → 대부분 조회) ② 비공개 페이지마다 가입(약관) 확인 12열(캐시 없음). 7일 내내 하루 0.9~1.8만.

Contract delta:
- DB: `public.custom_access_token_hook(event jsonb)` — 토큰 발급·갱신 때 `profiles` 1행을 읽어 클레임 `dibay_m` = `{v:1, status, deleted_at, terms_accepted_at, terms_version, privacy_accepted_at, privacy_version}` 를 넣는다. 예외·행 없음이면 **토큰을 그대로 돌려준다**(로그인 실패 없음). 활성화는 Supabase 대시보드 Auth Hooks(Owner 설정 승인).
- proxy 읽기 게이트(P2-6): 쿠키의 access token 을 **만료 허용 없이** 서명 검증(`getClaims(token)`)하고, `sub` 가 신원과 같고 `dibay_m` 으로 계산한 lifecycle 이 `active`·`suspended` 이면 DB 를 읽지 않고 통과. 그 밖(클레임 없음·만료·blocked·withdrawn·unknown) → 지금처럼 DB.
- proxy 가입 게이트: 같은 검증 클레임의 약관 4필드로 `deriveDibaySignupStatus`(같은 함수·같은 필수 버전) 가 **완료** 이면 `profiles` 를 읽지 않는다. 미완료·클레임 없음 → 지금처럼 DB(관리자 판정 포함).
- **의미 변화 (Owner 승인 범위)**: 차단·탈퇴 회원은 이미 받은 access token 이 만료될 때까지(프로젝트 JWT 만료 설정) **읽기**와 비공개 페이지 열기가 가능하다(이전: 5초 + 인스턴스별 지연). 다음 토큰 갱신 때 훅이 새 상태를 넣으므로 그 뒤에는 DB 경로로 403. 쓰기 게이트(P0-R3 DB 스냅샷)는 **불변** — 차단 즉시 쓰기 금지.
- 불변: 쓰기 게이트 · Route Handler 인증 · 갱신자(proxy 만) · Session / Destination / Completion / Profile 의미 · 동의 버전 판정 함수.

증거: `lib/auth/__tests__/d5-member-token-claims.test.ts` (활성 클레임 → DB 0 · 만료 토큰·다른 sub·차단 클레임·클레임 없음 → DB 경로 · 약관 미완료 → DB 경로).

## Amendment 2026-11-24 — 가입 재료를 토큰 클레임에 · 가입 완료 시 토큰 1회 갱신 (Reopen §4 trigger 4 · Owner 「설계대로 진행」 2026-11-24 — 재감사 R3·G)

설계·감사: `docs/audit/registration-ssot-redesign-2026-11-24.md` §14 (재감사).

First Break / 근거:
- 2026-11-24 PR #575 가 이 문서 개정 없이 클레임 `dibay_m` 내용을 바꿨다(작업자 절차 위반 — 재감사 G). 이 개정으로 기록한다.
- 클레임은 토큰 갱신 때만 바뀐다. 가입(전화·주소)을 마친 회원도 토큰 만료 전까지 클레임이 「미완료」 → proxy 가입 관문이 회원 전용 화면 요청마다 DB 3회(재감사 C).

Contract delta:
- DB 훅 `custom_access_token_hook` 클레임 `dibay_m` 에 키 추가(마이그레이션 `20271124120000`, 운영 적용 2026-11-24): `reg:1` · `phone_verified` · `phone_verified_at` · `phone_verification_method` · `provider` · `auth_provider` · `email` · `role` · `has_phone`(번호 자체는 넣지 않음) · `has_default_master` · `admin_role`. 예외·행 없음이면 토큰 그대로(불변).
- proxy 가입 관문: 동의 완료 뒤 같은 클레임으로 `nextRegistrationStep` — 「완료」면 DB 0. 「미완료」면 DB(`resolveMemberRegistrationAuthority`)로 확인 후 단계 화면. 클레임에 `reg` 없음 → 판정 안 함.
- 클라이언트: 가입 단계가 서버 판정 「빠진 단계 → 완료」로 바뀌는 순간 **기존 단일 비행 갱신(`runBrowserAuthRefreshDeduped`)을 1회** 부른다. 새 갱신 경로·주기 없음.
  - 정정(2026-11-25 재감사2·3): 처음 구현(`DibaySignupGate` 안 「이전 단계」 기억)은 단계 화면에서 관문이 사라지고, 앱 복귀 때 supabase-js 가 `SIGNED_IN` 을 다시 보내(`_recoverAndRefresh`) 기억이 지워져 전환을 놓쳤다. 최종: **서버 판정 「완료」 + 현재 토큰 클레임 「미완료」(proxy 와 같은 식)일 때 그 토큰에 대해 1회** 갱신 — 기억 없음. 루트 `AppBootProvider` 모듈 로드 때 설치(`registration-complete-token-refresh.client.ts`). 증거 `lib/auth/__tests__/registration-complete-token-refresh.test.ts`.
- 불변: 쓰기 게이트 · Route Handler 인증 · 401 계약 · Session / Destination / Completion / Profile 의미 · proxy 서버 갱신 규칙.
- 추가(2026-11-25 전체 감사 A9): 약관 동의 저장 직후에도 같은 단일 비행 갱신을 1회 부른다(클레임의 동의 버전이 바뀌어 proxy 가 `profiles` 를 화면마다 읽지 않게). 가입 완료 갱신은 실패하면 같은 토큰에 1회 더 시도(토큰당 최대 2회).

증거: `lib/auth/__tests__/registration-ssot-2026-11-24.test.ts` · `lib/auth/__tests__/registration-reaudit-2026-11-24.test.ts`.

## Amendment 2026-11-25 — 가입 후속 감사: 재동의 도착 · 앱·QR 관리자 동의 면제 · 약관 버전 모름 · 돌아갈 주소 정리 (Reopen §4 trigger 4 · Owner 「오너 결정 부분은 권장안으로 진행 … 끝까지 확인」 2026-11-25)

감사: `docs/audit/registration-full-audit-2026-11-25.md` §C.

Contract delta:
- Destination: 이미 가입한 회원(`terms_accepted_at` 있음)의 약관 개정 재동의 뒤 `next` 가 없으면 로그인 착지 `POST_LOGIN_PATH`(/mypage) — 2026-11-25 A5 에서 `/` 로 바뀐 것을 되돌림. 신규 가입 흐름은 `/` 그대로. (`resolveRegistrationReturnPath(input, fallback)`)
- Completion(앱 로그인·PC QR): `deriveNativeExchangeGateFlags` 의 약관 판정 = `consentComplete || signupComplete` — 웹 OAuth·아이디 로그인과 같은 관리자 동의 면제.
- 가입 판정 재료: 필수 약관 버전을 한 번도 읽지 못했으면(Strict 실패) proxy 가입 관문은 보내지 않고, `signup-status`·`mandatory-address-gate` 는 503(클라이언트 재시도), 단계 화면은 그대로 그림, 동의 화면은 [다시 시도](화면 전체 새로 받기). `getOnboardingStatus(…, { strictConsentVersions })` 옵션 — 그 밖의 호출처(쓰기·통화 API)는 불변.
- `sanitizeNextPath`: 금지 경로 검사를 URL 로 정리한 경로에도 적용(`/./login`·`/%2e/login`·`/login#x`), `"/api/"` → `"/api"`(이전엔 `/api/x` 를 막지 못함). 반환값은 원문 그대로.
- 불변: Session · 갱신자 · 401 · 쓰기 게이트 · 관리자 판정(활성 membership) · 동의 버전 판정 함수.

증거: `lib/auth/__tests__/registration-followup-c-2026-11-25.test.ts`.

---

## Amendment 2026-11-25 — 관리자 API 인증 확인 1회 조회 (Reopen §4 trigger 3 · Owner 「S3 진행」 2026-11-25)

OWNER 승인 2026-11-25: 요청 예산 결함 D4 근본 수정 S3 (설계: `docs/audit/supabase-request-surge-2026-11-18/budget-alert-defects-design-2026-11-24.md`).

**First Break** (Vercel 관측 · 운영 · 관리자 종 2026-11-24 04~08 UTC, 요청 133):
- 관리자 API 요청마다 인증 확인으로 DB 를 3번 따로 왕복한다 — `profiles` 1.00 · `user_sessions` 0.96 · `admin_memberships` 0.92 / 요청.
- 세션 확인 캐시(10초)·관리자 판정 캐시(15초)가 관리자 종 폴링(75초)보다 짧아 거의 매번 적중에 실패한다.
- 관리자 종 1회 호출의 절반이 인증 확인이다.

**Contract delta: 판정 의미 없음.** DB 함수 `admin_api_actor_context(p_user_id, p_session_id)` 1회로 같은 세 행을 읽는다.
- 읽는 것: 프로필(SELECT_FULL 과 같은 열 — 계약 시험) · `user_sessions` active(user_id + session_id) · 활성 `admin_memberships`.
- 판정은 기존 TS 그대로: `resolveLoginDeniedForMemberAccount` · 세션 active · `isPrivilegedAdminRole(normalizeAdminRole(role))` · `isSuspendedNonSuperAdminActor`.
- **모두 통과할 때만** 빠른 경로로 끝낸다. 하나라도 아니면(프로필 없음·로그인 금지·세션 없음/비활성·관리자 아님·정지 운영자) 또는 함수가 없거나 오류이면 기존 3단계 경로를 그대로 탄다.
  → 거부 응답(코드·문구)·세션 등록 보완(P2-5 전체 로그아웃 가드 포함)·프로필 생성은 예전과 같다.
- 캐시를 늘리지 않는다. 빠른 경로는 매 요청 DB 를 새로 읽는다 → 권한·세션 회수 반영은 기존(10~15초)보다 빠르거나 같다.
- 실행 권한: service_role 만(`member_write_gate_snapshot` 과 같은 방식).
- 범위: `requireAdminApiUser`(관리자 API 공통 가드)만. 회원 가드(proxy)·RSC `getOptionalAdminUserId`·Session/Destination/Completion/Profile writer 불변.

---

## Amendment 2026-12-01 — 회원 쓰기가 아닌 POST 5개의 쓰기 관문 제외 (Reopen §4 trigger 4: 보안·운영 요구 — 운영 Supabase 요청이 요청 수에 비례 · Owner 「승인」 2026-12-01)

설계: `docs/audit/supabase-request-surge-2026-11-18/write-gate-nonproduct-exempt-design-2026-12-01.md`

First Break / 근거 (PROD 11-30 · CODE): 쓰기 관문 `rpc member_write_gate_snapshot` 하루 3,322건(P0-R3 「항상 DB 다시 읽기」). 그중 513건은 회원 데이터를 만들거나 바꾸지 않는 POST — 광고 기록 2개(비로그인 방문자도 같은 기록), 로그인 회원 성능 기록 1개, 본문을 보내려고 POST 를 쓰는 읽기 2개.

Contract delta:
- `isNonMemberMutationPath` 에 `POST /api/launch-intro/events` · `POST /api/feed-ads/events` 추가(정확한 경로 · `NON_MEMBER_RECORD_POST_PATHS`). 쓰기·읽기 관문 모두 없음 — 비로그인 방문자와 같은 기록.
- `POST /api/community-messenger/trade-chat-list-meta` · `POST /api/posts/listing-visibility` · `POST /api/community-messenger/monitoring/events` 는 쓰기 분류 NON_MEMBER(쓰기 관문 없음) + **GET 읽기 관문(P2-6, 클레임 우선)** 적용(`MEMBER_READ_VIA_POST_PATHS`). 차단·탈퇴 회원은 계속 403(성능 기록 가짜 값 포함). 이 3개는 `isNonMemberMutationPath` 에 넣지 않는다 — 그 목록은 읽기 관문에서도 빠진다.
- 약관 관문: 위 5개는 쓰기 관문을 거치지 않으므로 약관 미동의 회원도 통과한다(예전: 광고 기록 2개·목록 공개 상태는 미동의 403). 회원 데이터를 바꾸지 않는 기록·읽기라 의도한 변화. `member-consent-mutation-policy` 의 성능 기록·거래 채팅 목록 보강 동의 예외 줄은 이제 닿지 않는다(무해).
- 불변: 다른 모든 쓰기의 P0-R3 DB 재확인 · 다른 모든 쓰기의 약관·가입 관문 · Route Handler 인증 · Session / Destination / Completion / Profile 의미 · EXEMPT 16. 분류 표 NON_MEMBER 17 → 19, DENY 279 → 277 (광고 기록 2개·목록 공개 상태는 원래 표에 행이 없다).

증거: `lib/auth/__tests__/write-gate-nonproduct-exempt-2026-12-01.test.ts`(5개 쓰기 관문 없음 · 읽기 관문 3개 차단·탈퇴 403·정지 통과 · 비슷한 경로는 쓰기 관문 403) · `member-p0-r3-fail-closed.test.ts` 개수 계약.

---

## Amendment 2026-12-01 (2) — 로그인 화면 단일화 (Reopen §4 trigger 2: 제품 인증 계약 — 로그인 UI 표시만 · Owner 「승인, 구현 진행」 2026-12-01)

설계: `docs/audit/guest-browse-home-first-design-2026-12-01.md` v3 (Owner 지시: 「정확히 로그인 부분을 통일화 … 로그인이 동일하게 SSOT」).

First Break / 근거 (실기 Xiaomi 1.2.9 (99) 새 설치 · 2026-12-01 15:23 PHT · CODE): 같은 로그인이 3벌(로그인 창 `AuthModal` · 내정보 카드 `AuthLoginPanel` · `/login`)로 따로 만들어져 이유 문구·닫기·하단 탭이 화면마다 다르고, `AuthLoginPanel` 은 `AuthModal` 의 OAuth·아이디 로그인 처리를 복사본으로 가졌다. 비회원이 홈 「모임」을 누르면 닫기 없는 `/login` 이 떴다.

Contract delta (UI 표시·파일 소유만 — 의미 변화 없음):
- 화면 = `components/auth/AuthLoginView.tsx` 하나(`AuthLoginHeader` · `AuthLoginMethods`). `LoginProviderButtons` 를 그리는 곳은 이 파일뿐(CI `guest-access-contract.test.ts`).
- 앱 안 처리부 = `components/auth/useAuthLoginController.ts` — 예전 `AuthModal.tsx` 의 OAuth 성공 `finishClientAuthLogin` 호출(Thin Handoff 필드 전달 그대로)과 `usePasswordLogin` 을 **그대로 옮김**. 로그인 창(앱 전체 1개, 닫혀도 마운트)·내정보 카드가 같이 쓴다. `AUTH_FINISH_CLIENT_AUTH_LOGIN_CALLERS` 의 `AuthModal.tsx` → `useAuthLoginController.ts`. 처리부는 닫혀도 남는 곳(AuthModal 본체)에서 부르므로 앱 안 SNS 로그인 도중 창이 닫혀도 완료가 끊기지 않는다(예전과 같음).
- `/login`(`LoginPageClient`)의 처리(OAuth·아이디·PC QR·세션 자동 복원·URL 안내)는 그대로 두고 화면만 같은 부품으로. 로그인 방법 조회는 `lib/auth/fetch-login-methods.client.ts` 하나(세 곳 공용).
- 로그인 창: 행동별 이유 한 줄(`guest-access-contract` `GUEST_ACTION_REASON_KEY`) + 「나중에 하기」. `/login`: 닫기(→ 앱 홈).
- 계정 충돌 창은 앱 전체 1개(로그인 창 쪽). 「아이디로 로그인」을 고르면 닫힌 창 상태만 바꾸던 결함(내정보 카드에서 생긴 충돌 → 화면에 아무것도 안 나옴)을 「아이디 로그인을 펼친 로그인 창 열기」로 고침.
- 불변: Session / Destination / Completion / Profile writer / Thin Handoff / Provider adapter · `finishClientAuthLogin`·`runCommonAuthClientCompletion` 경로 · NO_MEGA_FSM · PLAN_B4.

증거: `auth-completion-provider-ui-boundary-contract` · `ui-client-sync-handoff-contract` · `dead-completion-quarantine-contract` · `auth-state-boundary-contract`(새 처리부 파일을 검사 목록에 추가 — 검사 약화 없음) · `login-surface-separation-contract` · `lib/auth/__tests__/guest-access-contract.test.ts`.

---

## Amendment 2026-12-03 — 깨진 로그인 쿠키를 서버 Supabase 클라이언트에 넘기지 않음 (Reopen §4 trigger 3: Runtime 에서 증명된 Code First Break · trigger 4: 보안 · Owner 「구현 진행」 2026-12-03)

First Break / 근거 (PROD Vercel 기록 · CODE · 로컬 재현):
- 11-28 15:40 PHT `GET /api/exchange-rates` 1건, 12-03 01:04 PHT `POST /api/me/devices/register` 2건(한 요청) — `TypeError: Cannot create property 'user' on string '{"access_token":…'` 로 접근 토큰·이메일·이름이 서버 기록에 그대로 남음. 둘 다 Google 가입·약관 동의 1~2분 안, 새 토큰 발급 직후.
- 원인: 로그인 쿠키 조각을 합친 글자가 JSON 이 아니면 `@supabase/auth-js` 2.99.2 `getItemAsync` 가 문자열을 그대로 돌려주고, 서버 클라이언트 초기화 `_recoverAndRefresh` 가 `currentSession.user = …` 에서 TypeError → 라이브러리 `console.error(err)`. 같은 요청에서 세션 삭제(`[dibay-srv-refresh] write: clear`) → 0.2초 뒤 `session_lost_redirect`(가입 직후 로그아웃).
- 해당 두 세션은 운영 `auth.refresh_tokens` 0행(종료됨) — 기록의 토큰으로 지금 로그인 불가.
- 쿠키가 깨지는 원인 자체는 NOT_PROVEN(기록 표시가 잘려 깨진 위치 미확인).

Contract delta:
- `lib/supabase/sanitize-supabase-auth-cookies.ts` — 서버 `createServerClient` 의 `cookies.getAll` 에서 라이브러리와 같은 순서로 조각을 합쳐 `base64-` 를 풀고 JSON 객체가 아니면 그 묶음(본체·조각)의 **값만 비워** 넘긴다 — 읽기는 로그인 안 된 요청과 같고, 이름이 남아 새 세션을 쓸 때 라이브러리가 옛 조각을 지운다(이름까지 빼면 새 로그인 뒤 옛 `.2` 등이 남아 다시 깨짐 — 독립 재감사 지적). JSON 객체면 그대로(유효성·만료는 라이브러리 몫). PKCE `…-code-verifier`·다른 쿠키 무변경. 응답에서 쿠키를 지우지 않는다(요청 뒤 브라우저가 새 정상 쿠키를 썼을 수 있음).
- 깨진 경우 값 없는 한 줄 `[auth-cookie-corrupt]`(출처·경로·앱 여부·조각 수·길이·인코딩·실패 종류) — 원인 특정용. 같은 모양은 1분에 1번.
- 적용: 쿠키를 읽는 서버 클라이언트 11곳 전부 — `proxy.ts` · `lib/supabase/supabase-server-route.ts` · 글 읽기 `resolve-posts-read-clients` · 로그아웃 2 · 세션 · QR 상태 · 네이티브 교환 · OAuth 콜백 · 회원 쓰기 관문 · 소셜 로그인 시작. `member-token-claims` 는 쿠키를 넘기지 않음(빈 배열).
- 불변: Session / Destination / Completion / Profile 의미 · 정상 쿠키 경로 · 브라우저 클라이언트 · 라이브러리 버전.

증거: `lib/supabase/__tests__/sanitize-supabase-auth-cookies.test.ts` — 고치기 전 재현(가짜 토큰이 console.error 에 찍힘) · 고친 뒤 미기록 · 정상 조각/한 덩어리 무변경 · 섞여도 JSON 이면 무변경 · 깨진 3조각 위 새 세션 쓰기 때 옛 조각 3개 삭제(이름까지 빼던 첫 구현에서는 실패 확인) · 서버 클라이언트 목록 계약(새 곳이 생기면 실패).

---

## Amendment 2026-12-05 — 로그인 공개 키·필수 약관 버전을 서버 공유 기억으로 (Reopen §4 trigger 4: 보안·운영 요구 — 운영 Supabase 요청이 서버 기동 수에 비례 · Owner 「승인, 진행」 2026-12-04)

설계: `docs/audit/supabase-request-surge-2026-12-04/request-overhead-shared-cache-design-2026-12-04.md` §4-1·§4-2 (로컬 · 규정 2-1)

First Break / 근거 (PROD edge_logs 12-03 23:00 ~ 12-04 23:00 PHT · CODE):
- `GET /auth/v1/.well-known/jwks.json` 2,135/일 · `POST rpc/required_consent_versions` 2,294/일.
- 둘 다 서버 한 대 메모리에만 기억한다(라이브러리 10분 · `resolve-required-consent-versions` 30초). 기억 시간이 20배 다른데 하루 횟수가 같다 — 횟수를 정하는 것은 Vercel 서버 기동 수.

Contract delta:
- 로그인 공개 키: `getClaims` 를 부르는 서버 코드 5곳(`enforce-api-member-mutation-policy` · `member-token-claims` · `resolve-proxy-auth-from-supabase` · `resolve-route-handler-user-id` · `server-guards`)이 `withSharedSupabaseJwks`(`lib/auth/supabase-jwks-shared-cache.ts`) 로 공유 기억(Next Data Cache 300초, 값에 받은 시각 `fetchedAt`) 키를 `jwks` 로 넘긴다.
  - 토큰의 `kid` 가 넘긴 묶음에 없으면 라이브러리가 지금처럼 직접 받아 온다(`GoTrueClient.fetchJwk`) — 키 교체 때 실패 없음. 공유 기억은 만료 뒤에도 옛 값을 줄 수 있어(stale-while-revalidate) 받은 지 600초가 넘은 값은 쓰지 않는다 — 서버 메모리도 `fetchedAt` 기준 600초까지 → 폐기 키 잔류 상한 600초(라이브러리 10분과 같은 상한).
  - 공유 기억 실패·빈 값·대칭 키만 → 키 없이 지금 호출. 틀린 값은 기억하지 않는다. 실패는 서버 한 대에 60초 기억(요청마다 재시도 안 함). 공유 기억 키에 Supabase 주소 포함.
  - 불변: 서명 검증·만료 검사·HS 토큰 `getUser` 대체·`allowExpired` 규칙(Amendment 2026-11-08 (6)) · 토큰 클레임 판정(Amendment 2026-11-19 (2)).
- 필수 약관 버전: `resolveRequiredConsentVersionsStrict` 가 서버 메모리(30초) 다음에 공유 기억(600초, 태그 `legal-required-consent-versions`)을 본다. 실패하면 지금 경로(DB 함수 → 문서 읽기 → lastGood → strict 실패 시 닫힘).
  - DB 함수 `required_consent_versions` 결과에 `next_change_at`(아직 시행 전인 게시 문서의 가장 이른 시행 시각) 추가 — 마이그레이션 `20271205120000`, 운영 적용 2026-12-04 23:23 PHT (버전 20261204152316) · 적용 뒤 기존 키 7개 값이 적용 전 조회와 같음 · 실행 권한 service_role 만.
  - 공유 값은 `next_change_at` 이 지나면 쓰지 않고 다시 읽는다(태그 지우기는 라우트 핸들러에서만 실제로 됨 — 렌더·proxy 에서는 다시 읽는 비용만 남음) · 서버 메모리 기억도 그 시각에 끝난다 → 시행 시각 반영이 지금(30초)보다 늦어지지 않는다.
  - 결과에 `next_change_at` 키가 없으면(예전 DB 함수) 공유 기억을 쓰지 않는다.
  - 약관 저장 라우트 2곳(`app/api/admin/app-legal-documents` POST · `[id]` PATCH)은 `clearRequiredConsentVersionsCacheAfterCommit()` 로 서버 메모리를 바로, 공유 태그를 1.5초 뒤 지운다(저장 직전에 시작된 다시 읽기가 지운 뒤 옛 값을 써 넣는 경쟁 차단).
  - 불변: 단일 권위 함수(Amendment 2026-10-18) · 고르기 규칙·lastGood·strict(Amendment 2026-11-01) · 동의 판정 함수.
- 불변: 쓰기 확인 P0-R3(Amendment 2026-10-30 (3) — 매 쓰기 DB) · Route Handler 인증 · 갱신자(proxy 만) · Session / Destination / Completion / Profile 의미.

증거: `lib/auth/__tests__/supabase-jwks-shared-cache.test.ts`(공유 키 전달·실패 시 기존 옵션·틀린 값 미기억·실패 60초 기억·600초 넘은 옛 값 거절 · 실제 ES256 서명 토큰: 넘긴 키 검증 네트워크 0 · 모르는 kid 는 직접 받아 검증 · 위조 서명 거절 · 만료 거절 · 호출 5곳 계약) · `lib/legal/__tests__/required-consent-versions-shared-cache.test.ts`(공유 값으로 30초 뒤 DB 0 · 시행 시각 지남 → 새 판·태그 지움 · 30초 안 시행 시각에 서버 기억 끝 · 예전 함수·RPC 오류 미기억 · 공유 기억 실패 → 지금 경로 · 저장 라우트 2곳 = 쓰기 지점 전부·태그는 1.5초 뒤).

---

## Amendment 2026-12-05 (2) — proxy 로그인 공개 키를 빌드 때 묶음으로 (Reopen §4 trigger 4: 보안·운영 요구 — 바로 위 Amendment 의 공유 기억이 proxy 에서 동작하지 않음 · Owner 「1단계 진행」 2026-12-05)

재감사: `docs/audit/supabase-request-surge-2026-12-04/request-surge-reaudit-2026-12-05.md` D2 (로컬 · 규정 2-1)

First Break / 근거 (PROD edge_logs 12-05 01~19시 PHT · CODE):
- `GET /auth/v1/.well-known/jwks.json` 1,046건 — 778건은 라이브러리 직접 받기(`x-client-info: supabase-ssr`, 싱가포르·서울·일본 주소 = proxy 지역), 268건은 공유 기억 받기(인도 = 함수 지역 bom1).
- 원인: proxy 는 함수 지역이 아닌 사용자 가까운 지역에서 돌고 Next 공유 기억(`incrementalCache`)이 없어 `unstable_cache` 가 예외 → 바로 위 Amendment 의 실패 경로(키 없이 호출)로 새 proxy 서버마다 라이브러리가 받는다. 작업자(바로 위 Amendment 구현) 결함.

Contract delta:
- 운영 빌드(`next.config.js` 를 함수로 내보냄, `PHASE_PRODUCTION_BUILD` 때만)가 `scripts/build/supabase-jwks-build-pin.cjs` 로 공개 키를 1번 받아 `env.SUPABASE_JWKS_BUILD_PIN` 에 `{"pinnedAt":받은 시각,"keys":[비대칭 키]}` 로 넣는다(빌드 때 글자 그대로 바뀜). 받기 실패·5초 초과·빈 값 → "" (빌드는 멈추지 않음, 지금 경로).
- proxy 에서만 도는 호출부 3곳(`enforce-api-member-mutation-policy` · `member-token-claims` · `resolve-proxy-auth-from-supabase`)이 `withProxySupabaseJwks` 를 쓴다: 묶음이 있고 받은 지 72시간 미만(5분 넘는 미래 시각 거절)이면 그 키, 아니면 `withSharedSupabaseJwks` 그대로.
- 라우트 핸들러 2곳(`resolve-route-handler-user-id` · `server-guards`)은 바꾸지 않는다 — 공유 기억(600초 상한)만.
- 키 교체: 토큰의 `kid` 가 묶음에 없으면 라이브러리가 직접 받아 확인(`GoTrueClient.fetchJwk`) — 새 키 토큰 실패 없음.
- 폐기 키 잔류: proxy 에서만 최대 72시간(다음 배포까지). proxy 판정은 쿠키 갱신·쓰기 관문 앞 길 안내이고, 실제 데이터 읽기·쓰기는 라우트 핸들러가 새 키(600초 상한)로 다시 확인하며 쓰기 확인 P0-R3 는 매 쓰기 DB 를 본다 → proxy 만 통과해 데이터에 닿는 경로 없음.
- 긴급(서명 키 유출로 키 폐기): Owner 승인 후 Vercel 에서 운영 배포 1회 다시 빌드(Redeploy) → 새 키로 다시 묶임. 개발 프로세스 2번 Redeploy 예외에 해당.
- 불변: 서명 검증·만료 검사·HS 토큰 `getUser` 대체·`allowExpired` 규칙(Amendment 2026-11-08 (6)) · 토큰 클레임 판정(Amendment 2026-11-19 (2)) · 쓰기 확인 P0-R3(Amendment 2026-10-30 (3)) · Route Handler 인증 · 갱신자(proxy 만) · Session / Destination / Completion / Profile 의미.
- 포함 안 함: 바로 위 Amendment 의 필수 약관 버전 공유 기억도 proxy 에서 같은 이유로 동작하지 않는다. proxy 서버 기억을 늘리면 다른 지역 proxy 를 약관 저장 때 지울 수 없어 반영이 30초에서 최대 600초로 늦어지므로 이번에 바꾸지 않는다(근본 수정은 토큰 훅이 동의 판정을 싣는 것 — 별도 설계·승인).

증거: `lib/auth/__tests__/supabase-jwks-build-pin.test.ts`(묶음 해석: 72시간 경계·미래 시각·모양 틀림·대칭 키만 거절 · 묶음 있으면 네트워크 0·`allowExpired` 유지 · 없거나 오래되면 지금 경로 · 실제 ES256 서명: 묶음 키 통과 네트워크 0 · 새 kid 는 라이브러리가 받아 통과 · 위조·만료 거절 · 빌드 스크립트: 성공·HTTP 오류·예외·빈 키·대칭 키만·환경값 없음·5초 초과 → "") · `lib/auth/__tests__/supabase-jwks-shared-cache.test.ts`(호출부 계약: proxy 3곳 = 빌드 묶음, 라우트 2곳 = 공유 기억만, 인자 없는 `getClaims()` 0).

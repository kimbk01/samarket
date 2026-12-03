# dibay.app 에서 소셜 로그인 — 설계 (2026-12-04 PHT)

Owner 지시: 「dibay.app 로그인 시험 진행해」 → 결과 보고 → 「설계 진행」.
근거: 코드(origin/main df731ce44) · 운영 DB 읽기 전용 · 12-04 00:5x 시험(Owner 크롬·내장 브라우저) · Supabase 로그인 서버 직접 요청(curl).

## 1. 증거

| # | 사실 | 근거 |
|---|---|---|
| E1 | dibay.app 로그인 화면 정상(구글·카카오·Apple·아이디) | 화면 확인 |
| E2 | 이미 로그인된 브라우저는 dibay.app 에서 회원으로 동작 | Owner 크롬 `/api/auth/session` → `authenticated: true` (어떤 방법으로 로그인했는지는 모름) |
| E3 | dibay.app 에서 구글 로그인을 시작하면 **돌아올 주소 = samarket** | 내장 브라우저: 구글 로그인 화면 주소에 `redirect_to=https://samarket.vercel.app/auth/callback?provider=google` |
| E4 | 원인 = 코드에 웹 로그인 돌아올 주소 고정 | `lib/auth/oauth/native-oauth-redirect.ts:4` `WEB_OAUTH_CALLBACK_ORIGIN = "https://samarket.vercel.app"` → `supabase-oauth-start.server.ts:56-58` 웹·앱 모두 이 주소 |
| E5 | 로그인 시작 때 보안 확인 값(PKCE verifier)을 **시작한 주소**의 쿠키에 저장 | `app/api/auth/oauth/start/route.ts:46-60`(응답에 쿠키 복사) · `supabase-oauth-start.server.ts` `signInWithOAuth`(서버 쿠키 저장) |
| E6 | 로그인 마무리(`/auth/callback`)는 **열린 주소의 쿠키**로 확인 값을 읽고, 다음 이동도 **열린 주소** 기준 | `app/auth/callback/route.ts:48-49`(`new URL(next, req.url)`) · `:74-86`(요청 쿠키) · `:102` `exchangeCodeForSession` |
| E7 | 그래서 지금 dibay.app 에서 시작하면: 확인 값은 dibay.app 쿠키, 마무리는 samarket → 확인 값을 못 찾음 → **로그인 실패 가능성** | E4~E6 코드 조합. 실제 실패 여부는 비밀번호 단계라 **확인 못 함** |
| E8 | 구글·카카오·Apple = 모두 Supabase 경유, 제공자 콘솔 등록 주소 = Supabase 주소 | `start-oauth-login.ts:17` · 운영 DB `auth_providers`: google·kakao·apple `enabled=true`, `redirect_uri = …supabase.co/auth/v1/callback` · naver `enabled=false` |
| E9 | 앱(Android·iPhone·Windows)은 `samarket.vercel.app/auth/oauth/capacitor-return` → `dibay://` 로 받는 별도 경로 | `native-oauth-redirect.ts:10-19` · `start-oauth-login.ts:129-133·179` |
| E10 | Supabase 「돌아와도 되는 주소」 목록에 dibay.app 이 있는지 | **확인 못 함** — 바깥 요청으로는 Supabase 가 돌아갈 주소를 내부 id(`state`)로 숨김. 설정 화면에서만 확인 가능 |

## 2. 원인
웹 소셜 로그인의 돌아올 주소가 samarket 으로 고정(E4)되어, 로그인을 시작한 주소와 마무리하는 주소가 달라진다(E5·E6). 마무리 단계의 구조(E6)는 이미 「열린 주소 기준」이라, **시작한 주소로 돌아오게만 하면** 그 주소에서 끝난다.

## 3. 수정안

### L1 — 웹 로그인 돌아올 주소 = 로그인을 시작한 주소(허용 목록 안에서만)
- `lib/auth/oauth/native-oauth-redirect.ts`: `WEB_OAUTH_ALLOWED_ORIGINS = ["https://samarket.vercel.app", "https://dibay.app"]` + `resolveWebOAuthCallbackOrigin(requestOrigin)` — 목록 안이면 그 주소, 아니면 지금처럼 samarket(로컬 개발·미리보기 주소 동작 그대로).
- `supabase-oauth-start.server.ts` `buildOAuthRedirectTo`: **웹만** 이 값을 쓴다. 앱(native·Windows)은 지금 그대로 samarket `capacitor-return`(E9) — 앱 동작·검사(`isNativeOAuthSupabaseRedirectUrl`) 무변경.
- `app/api/auth/oauth/start/route.ts`: 요청 주소(`req.nextUrl.origin`)를 넘긴다.
- 영향: dibay.app 에서 시작 → dibay.app 으로 돌아와 dibay.app 쿠키로 마무리 → dibay.app 에 로그인. samarket 에서 시작 → 지금과 같음.

### L2 — Supabase 「돌아와도 되는 주소」에 dibay.app 추가 (설정 변경 · Owner 승인)
- Supabase 대시보드 › Authentication › URL Configuration › Redirect URLs 에 `https://dibay.app/**` 가 있는지 확인, 없으면 추가. Site URL 은 그대로(samarket).
- **순서: L2 먼저, L1 나중.** L1 만 먼저 나가면 Supabase 가 허용 안 된 dibay.app 대신 Site URL(samarket)로 돌려보내 지금과 같은 실패(E7)가 난다.
- Owner 가 직접 하거나, Owner 승인 뒤 작업자가 Owner 크롬의 Supabase 화면에서 추가(입력 전·후 화면 대조 보고).

### 바꾸지 않는 것
- 앱 로그인(Android·iPhone·Windows) 경로 · 카카오·Apple·구글 개발자 콘솔(E8 — Supabase 주소라 무관) · 아이디 로그인·PC QR 로그인(같은 주소 안에서 처리) · 공유 링크·앱 링크 주소.

## 4. 남는 사항
- 로그인 상태는 주소마다 따로다(쿠키). samarket 에서 로그인한 사람이 dibay.app 에 오면 다시 로그인해야 한다 — 이 설계 범위 밖(필요하면 별도 설계).
- 아이디 로그인이 dibay.app 에서 되는지는 비밀번호 단계라 확인 못 함 — 구조상 같은 주소 안 처리(`/api/auth/password-login`).

## 5. 검증
- V1 시험: `resolveWebOAuthCallbackOrigin` (samarket·dibay.app → 그대로, 그 밖 → samarket) · 웹 시작이 요청 주소를 쓰고 앱 시작은 samarket `capacitor-return` 그대로인지(동작 시험).
- V2 Supabase 설정 화면에서 dibay.app 허용 확인(화면 캡처).
- V3 운영 반영 뒤 **Owner 직접 로그인**(작업자는 비밀번호 입력 불가): dibay.app 에서 구글·카카오·Apple 각 1회 → 로그인 뒤 주소가 dibay.app 인지·회원 화면인지 / samarket 에서 구글 1회(회귀 없음).
- V4 휴대폰 앱 로그인 1회(Android) — 앱 경로 무변경 확인.

## 6. 단계·롤백
- L2(설정) → L1(PR 1개, 검증·독립 재감사 뒤 자동 병합).
- 롤백: L1 허용 목록에서 dibay.app 제거 1줄 → 지금 동작.

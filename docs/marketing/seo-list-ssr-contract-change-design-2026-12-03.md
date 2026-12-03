# 목록 화면 서버 첫 목록 — 화면 계약 변경 설계 (2026-12-03 PHT · v3)

Owner 지시: 「계약 변경 설계」 (S5 보고 뒤 — 라운지·마켓·매장 목록을 서버에서 채우려면 화면 계약을 바꿔야 한다는 보고에 대해)
선행: `docs/marketing/seo-ssr-fix-design-2026-12-03.md` §2 S5 실측 · `seo-full-audit-2026-12-03.md` §8.
근거: 코드(origin/main fb3155983, Next 16.1.7) 읽기 · 화면별 첫 렌더 조사 1회 · **독립 검토 1회(v1 의 틀린 근거 5건·빠진 위험 9건 반영 — §10)**. 운영 측정 없음(NOT_PROVEN 표기).

## 0. 결론 (권장)

| 화면 | 권장 | 이유 |
|---|---|---|
| 라운지 `/philife` | **계약 변경 — 로그인 쿠키 없는 문서 요청에만 서버 첫 목록** | 서버 함수·클라이언트 시드 통로가 이미 있다(연결만 끊김). 비회원 기본 목록 = 지역 무관 전체·최신 |
| 마켓 `/market` | **계약 변경 — 같은 조건, 기존 「위치 미정 미리 보기」 경로로** | 서버 함수·미리 보기 경로가 있다. 위치 미정이면 목록 요청을 막는 규칙(거래 위치 하드락)은 그대로 둔다 |
| 매장 `/stores` | **변경하지 않음** | 비회원에게 서버 API 가 매장 목록을 항상 빈 배열 + 「로그인 필요」로 준다(`app/api/stores/home-feed/route.ts:212-225`, `lib/stores/delivery-viewer-gate.ts:27`). 서버에서 그릴 목록이 정책상 없다. 공개 여부는 사업 결정 — 배달 검색은 키워드 화면이 맡는다 |

회원 요청·앱 안 이동(하단 탭·뒤로 가기·prefetch)은 **지금과 똑같다**. 바뀌는 것은 로그인 쿠키 없는 사람(검색 로봇·처음 온 손님)이 주소를 직접 열 때(새로 고침 포함)뿐이다.

## 1. 바뀌는 계약 (원문 → 변경)

| 위치 | 지금 원문 | 변경 |
|---|---|---|
| `app/(main)/philife/page.tsx:18` | 「Cold Boot: Suspense/RSC seed 로 첫 paint 를 막지 않는다.」 | 「로그인 쿠키 없는 **문서 요청**에만 시드를 기다린다. 앱 안 이동(`rsc` 요청)·회원은 시드 없음」 |
| `app/(main)/market/page.tsx:12-17` | 「RSC `await` 로 Suspense 를 걸면 탭 전환마다 fallback 이 끼어든다 … 클라 `peekCachedPostsForHome` 만」 | 같은 조건 문구. 탭 전환(`rsc` 요청)은 기다리지 않아 원래 이유 유지 |
| `docs/trade-lightweight-design.md` §9 | 9-1~9-5 | 그대로. 9-5 시드 출처에 「손님 문서 시드(미리 보기)」 추가. 클라이언트 목록 캐시에는 넣지 않는다(§4 M4) |
| 거래 위치 하드락 「unset blocks fetch until hydrate commits」 | — | **그대로** — 시드는 미리 보기로만 보이고 요청 막기는 유지(§4 M2) |
| `lib/layout/server-rendered-body-paths.ts` | 허용 = 주소만 | 주소 + 「이 문서가 손님 시드 대상」(§2 G2) |
| `app/(main)/stores/page.tsx:28-30` | 「DO NOT: legacy SSR initial shell / category seed」 | **유지** |

## 2. 공통 방식 (G)

### G1. 판정 함수 하나 — `lib/seo/guest-list-seed-request.ts` (새, `next` 의존 없음)
- `isGuestDocumentRequest({ rscHeader, cookieNames })` = `rsc` 헤더 없음 + `sb-…-auth-token` 쿠키 없음.
  - `rsc`: Next 앱 이동·prefetch·segment prefetch 는 모두 `rsc: 1`(`next/dist/client/components/app-router-headers.js:95`, `next/dist/server/base-server.js:146-176`). 시험이 이 파일 값을 읽어 고정 — Next 올릴 때 바뀌면 실패.
  - 쿠키: 기존 `requestHasSupabaseSessionCookie`(`lib/auth/api-auth-cookie-presence.ts:8`)는 `NextRequest` 인자라, 같은 규칙을 **쿠키 이름 목록**으로 받는 함수로 나눠 두 곳이 같이 쓴다. 만료 쿠키가 남은 손님 = 회원 취급(시드 없음, 안전한 쪽).
- `isGuestListSeedPath(pathname, searchParams)` = 경로가 정확히 `/philife`·`/market` 이고, **화면에 영향을 주는 쿼리**(`category`·`sort`·`nav`·`mode`·`location`·`q`·가격·필터 등 — 목록은 각 화면 URL 파서에서 가져와 하나로)가 없음. `utm_*`·`fbclid`·`gclid` 같은 유입 쿼리는 상관없음.

### G2. 서버 본문 허용 — 레이아웃은 boolean 만, 주소 판정은 셸
- `app/(main)/layout.tsx`(서버)가 `headers()`·`cookies()`로 `isGuestDocumentRequest` 만 판정(레이아웃은 주소를 모른다) → client context(`GuestDocumentRequestProvider`)로 내려 준다.
- `ConditionalAppShell.tsx:390` 조건: `shellHydrated || isServerRenderedBodyPath(pathname) || (guestDocument && isGuestListSeedPath(pathname, searchParams))` — `usePathname()`·`useSearchParams()` 는 서버 렌더에서도 값이 있다.
- `(main)` 레이아웃은 앱 안 이동 때 다시 그려지지 않는다 → 이 값은 **첫 문서에서만** 의미, hydration 뒤에는 `shellHydrated` 가 참.
- 회원 문서 = false → 지금처럼 회색 줄 → hydration 뒤 본문(기기 캐시 즉시 표시) — **회원 첫 실행 체감 불변**.
- 시작 화면(스플래시) 해제는 홈만 그대로(`isServerBodySplashReleasePath`).
- page 도 같은 두 함수를 `headers()`·`cookies()`·`searchParams` 로 불러 시드를 받을지 정한다(셸과 같은 결론).

### G3. 시드 데이터 — 새 바깥 캐시를 씌우지 않는다
- 라운지: 목록 행은 이미 20초 공유 캐시(`lib/neighborhood/community-feed-page-shared.server.ts:12`, `queries.ts:561-563`)와 단일 비행(`runSingleFlight`)을 쓴다. 그 설계는 「작성자 이름·차단·숨김은 매번」 → 시드 전체를 60초로 감싸면 닉네임 변경이 60초 남는다(`dibay-cache-cookie-storage-ssot-hard-lock.md:35`) → **바깥 감싸기 없음**.
- 마켓: 지금 서버 인스턴스 메모리 캐시(`home-posts-route-core.ts`) 그대로. 실패 시 `{posts:[], queryFailed:true}`(`:341-343`)는 시드로 쓰지 않는다(빈 목록 시드 금지 → 지금처럼 클라이언트가 받음).
- 요청 수: 손님 문서 1회당 라운지 = 행 캐시 적중 시 작성자·숨김 조회만, 마켓 = 메모리 캐시 적중 시 0. **실측 NOT_PROVEN** — 구현 때 요청 1회 DB 호출 계수기 시험, 반영 7일 뒤 요청 예산 감시로 확인.

### G4. 첫 렌더 = 서버 (hydration 불일치 0) — 손님 문서 시드일 때만 적용
시드가 있는 첫 렌더는 시드 그대로. 아래 브라우저 값은 **손님 문서 시드일 때만** hydration 뒤로 옮긴다(회원 첫 렌더 경로는 그대로 — 9-2 유지).

| 화면 | 렌더 중 브라우저 값 | 처리 |
|---|---|---|
| 라운지 | `CommunityCard.tsx:43` `formatTimeAgo`(「N분 전」) | hydration 뒤 (S2 글 상세와 같은 방식) |
| 라운지 | `CommunityFeed` 의 나머지 렌더 중 읽기(`useCommunityLocalFilter` 등) | **구현 첫 작업으로 전부 목록화**(독립 검토 「확인 못 함」) |
| 마켓 | `HomeProductList.tsx:274-284` `unsetPreview` — `clientInstantBoot` 면 렌더 중 기기 저장 목록 읽음(실제 불일치 원인) | 손님 문서 시드면 기기 목록 대신 시드(§4 M2) |
| 마켓 | `PostCard.tsx:197` `getAppSettings()`(localStorage 통화) · `:211` 「N분 전」 | hydration 뒤 (S3 `DEFAULT_APP_SETTINGS`·`omitTimeAgo` 와 같은 방식) |
| 라운지 | 피드 광고 | **변경 불필요** — 광고 목록이 null 로 시작해 첫 렌더에 광고 칸 없음(`use-feed-ad-pool.ts:46`, `FeedAdBannerCarousel.tsx:180`) |

### G5. 로그인 뒤 손님 시드가 남지 않게 (독립 검토 최대 위험)
- 라우터 캐시 `staleTimes.dynamic: 300`(`next.config.js:62-65`) — 손님 시드가 든 payload 가 5분 남고, 같은 탭 로그인 때 `HubRetentionStack` 이 보관 화면을 다시 만들며(`hub-retention-state.ts:59-63`) prop 시드가 **다시 적용**될 수 있다.
- 라운지: 지금 시드 사용 조건이 보는 사람을 보지 않는다(`CommunityFeed.tsx:350-355` 첫 렌더, `:1004-1009` 효과 — 항상 참). → **첫 렌더·효과 양쪽에 `viewerSig === seed.viewerKey`** 조건 추가. 회원이 되면 시드 무시 → 회원 기준 목록을 받는다.
- 마켓: 시드는 미리 보기로만 쓰고 클라이언트 목록 캐시(키에 보는 사람 없음, `getPostsForHome.ts:295`)에는 넣지 않는다 → 회원이 손님 시드를 읽을 길 없음. 미리 보기도 `guestDocument` 이고 보는 사람이 손님일 때만.
- 로그인 때 `router.refresh`·라우터 캐시 비우기가 있는지 구현 때 확인(지금 **확인 못 함**) — 없더라도 위 두 조건으로 막힌다.

## 3. 라운지 `/philife` (단계 L)

| # | 바꾸는 곳 | 내용 |
|---|---|---|
| L1 | `app/(main)/philife/page.tsx` | G1 대상이면 `resolvePhilifeGlobalFeedInitialForRsc(null)` 를 기다려 `CommunityHomeSurface` 에 넘김(함수는 정의만 있고 호출 0 — `lib/philife/resolve-philife-global-feed-initial-rsc.ts:42`) |
| L2 | `components/community/CommunityHomeSurface.tsx` | `initialGlobalFeed` → `PhilifeFeedClientEntry` → `CommunityFeed initialGlobalFeedRsc`(통로 있음, `CommunityFeed.tsx:303-307`·`:997-1030`) |
| L3 | `resolve-philife-global-feed-initial-rsc.ts:48-50` | 주제·정렬 없을 때 `"recommended"` → 클라이언트 기본 `"latest"`(`lib/community/community-nav.ts:47-49`)와 같은 함수에서 읽게. 지금은 `seededSort === feedSort`(`CommunityFeed.tsx:355`)가 실패해 시드가 버려진다. 호출처 0 이라 다른 화면 영향 없음 |
| L4 | `CommunityFeed.tsx:350-355`·`:1004-1009` | G5 보는 사람 조건 |
| L5 | `CommunityCard.tsx:43` 외 | G4 표 |

이어지는 동작(그대로): 이 기기에 마지막 탭이 저장돼 있으면 hydration 뒤 그 탭 주소로 바뀐다(`CommunityFeed.tsx:549-569`) — 다시 온 손님만 해당.

## 4. 마켓 `/market` (단계 M) — 거래 홈 핫패스

| # | 바꾸는 곳 | 내용 |
|---|---|---|
| M1 | `app/(main)/market/page.tsx` | G1 대상이면 `resolveDefaultTradeHomePostsSeedForServerComponent({ precomputedViewerUserId: null })` 를 기다려 `MarketContent` 에 `guestDocumentSeed` 로 넘김(`queryFailed` 면 넘기지 않음) |
| M2 | `HomeProductList.tsx` 미리 보기 경로(`unsetPreview`·`unsetPreviewVisible`, CUT LOC-PREVIEW) | 손님 문서 시드를 **미리 보기 원천**으로 추가(기기 저장 목록보다 먼저). 맨 `/market` 은 위치 미정이라 `showLoading`(`:1151-1154`)·요청 막기(`:430`·`:536`·`:590`·`:842`·`:875`·`:965`)·화면 식별이 그대로 — 미리 보기가 그 위에 목록을 보여 준다. 위치가 `?location=all` 로 정해질 때(`use-trade-marketplace-location-hydrate.ts:139`) 「목록 비우고 다시 읽기」로 깜빡이지 않게 기존 `browseIdentityPrevRef` 선입력(`:590-597`)과 같은 처리 |
| M3 | `PostCard.tsx:197`·`:211` | G4 표 |
| M4 | 클라이언트 목록 캐시 | 시드를 넣지 않는다(G5). 위치가 정해지면 지금처럼 1회 받는다(손님 API 호출 수 불변) |
| M5 | 시드 = 실제 응답 확인 | 시드의 「설정된 거래 카테고리 묶음」(`isConfiguredTradeUnionEnabledForHomeAll`)이 API `?location=all` 응답과 같은 목록인지 구현 때 시험으로 고정(지금 **확인 못 함**). 다르면 미리 보기 → 실제 목록 교체가 눈에 띈다 |
| M6 | §9 | 9-1·9-3 해당 없음 · 9-2 회원 경로 불변 · 9-4 클라이언트 캐시에 안 넣어 키 충돌 없음 · 9-5 시드는 전체 목록 — 나눠 그리지 않음 |

## 5. 바뀌지 않는 것
회원 요청 · 앱 안 이동 · 화면 쿼리 붙은 주소 · 홈·글 상세·매장 · 시작 화면 해제(홈만) · 위치 미정 요청 막기 · 통화·푸시·인증·DB·네이티브. 로봇 전용 분기 없음(손님과 로봇이 같은 HTML).

## 6. 위험과 대응

| 위험 | 대응 |
|---|---|
| 로그인 뒤 손님 시드 재적용 | G5(보는 사람 조건 · 마켓 캐시 미주입) + 검증 V3 |
| 탭 전환에 회색 틀 재등장(원래 계약 이유) | 앱 이동은 `rsc` 요청이라 기다리지 않음 + 실기기 V5 |
| 손님 첫 화면 순서 | 두 화면 모두 `loading.tsx`(`MainSegmentPendingLoading`) — 문서 요청에서 page 가 기다리면 첫 응답은 빈 화면/450ms 뒤 스피너, 목록은 같은 응답 안에서 이어서 들어온다(검색 HTML 에는 목록 포함). 지금(회색 줄 → hydration 뒤 클라이언트 요청)보다 목록이 늦지 않은지 V2 에서 시각 측정 |
| hydration 불일치 | G4 + 렌더 중 읽기 전수 목록(구현 첫 작업) |
| 미리 보기 → 실제 목록 교체 | M5 같은 목록 시험 · M2 화면 식별 선입력 |
| CDN 이 손님 HTML 을 회원에게 | 손님 문서 응답은 `private, no-store` + `Vary: Cookie`(`proxy.ts:68-71`) · 서비스워커 fetch 처리 없음(`public/sw.js`) — 위험 낮음. 운영 응답 헤더 V1 에서 확인 |
| `rsc` 헤더 이름 변경 | G1 시험 고정 |
| 요청 증가 | G3 · 계수기 시험 · 7일 뒤 예산 감시 |

## 7. 검증 (단계마다)
- V1 서버 HTML(로봇 요청 — 로컬, 운영 반영 뒤 1회): 목록 본문 · 회색 틀 없음 · 응답 헤더 `private, no-store`·`Vary: Cookie`.
- V2 손님: ko·en · 375·768 · 재방문(기기 캐시 있음) · `?utm_source=` 주소 · 시드 실패 주입 → hydration 불일치 0 · 첫 목록 표시 시각 전후.
- V3 **손님 문서로 열기 → 같은 탭에서 로그인 → 라운지·마켓 목록이 회원 기준**(차단 거름·찜 표시).
- V4 회원 불변: 회원 쿠키 문서 요청 → 지금과 같은 회색 줄 → 기기 캐시 즉시 표시.
- V5 실기기(Android 1대, 운영 반영 뒤, 앱 실행 상한 10회 안): 하단 탭 라운지↔마켓↔홈 전환 회색 틀 끼어듦 없음 · 앱 첫 실행 전후.
- V6 성능 검사(거래 홈 핫패스 — AGENTS.md 「performance-sensitive change」): 거래 계약 검사 · 시험으로 9-1~9-5·위치 하드락 고정.
- V7 구글 서치 콘솔 「실제 URL 테스트」로 `/philife`·`/market` 렌더.

## 8. 단계·PR
1. **L 라운지** (G1~G5 공통 포함) — PR 1개, 검증·독립 재감사 뒤 자동 병합.
2. **M 마켓** — PR 1개(핫패스라 따로 되돌릴 수 있게).
- 각 단계 끝 상태에서 화면이 깨지지 않는다(시드 없으면 지금 동작).
- 롤백: `isGuestDocumentRequest` 가 항상 false 를 돌려주게 1줄 → 지금 동작 그대로.

## 9. Owner 결정
- L·M 계약 변경 승인 여부.
- 매장: 비회원 매장 목록 비공개 정책 **유지(권장)**.

## 10. 변경 이력
- v1 → v2 (독립 검토): ① 루트 레이아웃은 주소를 모르고 셸까지 prop 경로 없음 → `(main)` 레이아웃 boolean + 셸 주소 판정 ② 마켓 「all 로 본다」 → 기존 미리 보기 경로(위치 하드락 유지) ③ 렌더 중 읽기 목록 정정(`unsetPreview`·`PostCard`·`CommunityCard` 추가, 광고 칸 제외) ④ 보는 사람 조건이 실제로 막지 않음 → G5 ⑤ 바깥 60초 캐시 폐기(닉네임 캐시·실패 캐시 문제) ⑥ 쿼리 규칙 = 화면 쿼리만 ⑦ loading.tsx 첫 화면 순서·로그인 뒤 재적용·CDN 헤더 위험 추가.
- v2 → v3 (단계 L 구현 중 실측): Next 16 은 `rsc` 헤더를 proxy·`headers()` 양쪽에서 지운다(`next/dist/server/web/adapter.js` 「Ensure users only see page requests, never data requests」, `async-storage/request-store.js` `getHeaders`) — 로컬에서 `rsc: 1` 요청에도 시드가 들어가는 것으로 확인. → 문서 판정을 **브라우저 표준 헤더**로: `Accept` 에 `text/html` + `Sec-Fetch-Dest` 없음/`document`(Next 앱 이동 fetch 는 `Accept` 를 정하지 않음 · 검색 로봇은 `text/html`·Sec-Fetch 없음). proxy 가 판정해 `x-dibay-guest-document: 1` 로 넘기고, 레이아웃·page 는 헤더 + 로그인 쿠키 없음으로 읽는다. 셸은 `useSearchParams` 를 쓸 수 없어(가게 사장님 화면 Suspense 계약) 주소만 보고, 화면 쿼리는 page 가 판정(쿼리 주소는 시드 없이 서버·클라이언트 모두 「불러오는 중」 첫 렌더). 시드 뒤에도 기존대로 화면 준비 후 첫 쪽을 다시 받는다(최신화) → 손님 문서 1회당 서버 시드 읽기만큼 요청이 는다(NOT_PROVEN, 7일 뒤 예산 감시).

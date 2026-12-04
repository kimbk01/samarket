# 홈 v2(어드민 선택) + 정보 공유 「뉴스」 유튜브 하루 1회 — 최종 설계서

- 작성: 2026-12-05 PHT
- 기준 코드: `origin/main` 0139f46a6 (2026-12-05 04:32 PHT)
- 확정 시안: `docs/design/home-v12-admin-design-select-mockup-2026-12-05.html` (Owner 「그래 이부분으로 진행」 12-05)
- 상태: **설계 승인 대기** — 승인 전 구현·운영 변경 없음

---

## 0. Owner 지시 원문

> 아이콘을 줄여 주고, 상단 부분의 모든 꾸미기 부분을 배경, 이이콘 에니메이션, 배경 에니메이션, 멘트, 내물건 팔기 이미지 모두 어드민에서 변경 가능 하게 해주고, 해당 부분을 v2 로 해주고, 자금의 기존 뱌경을 v1 어드민에서 건택 가능 하게

> 날씨 부분 환율 부분을 기존데로 뉴스 부분 상단으로 만들고, 아이콘을 줄이고, 아이콘 선택시, 해당 메뉴로 넘어 가게 해주고, 내물건 팔기는 부분도 해당 부분으로 넘어 가게 해줘, 아이콘 부분은 선택시 넘어 가면, 해당 부분의 뱃지도 동일 하게 보여 주는 형태 비로그인 회원은 선택이 안되고

> 지금 밀고 중점 적으로 하는 부분은 마트인 부분이다 무료 팔기를 강조 해야

> 정보 공유 뉴스 부분을 어떻게 하는지?? 명확히 설계안을 주고, 하루에 1회 유튜브 영상 받아오는 부분으로 구성

뉴스 관련 고정 조건 (12-05 Owner 확인): 언론사 허락을 받은 곳은 없다. 기사 수집·게시 재개는 하지 않는다(불법·호출량 증가). 유튜브는 **공식 퍼가기(embed)** 만 쓴다.

---

## 1. 전체 그림

| 구분 | 내용 | 바뀌는 곳 |
|---|---|---|
| 홈 디자인 선택 | 어드민에서 **v1(지금 홈)** / **v2(새 히어로 홈)** 중 하나 | `home_layout` 설정에 `design` 값 추가 |
| 홈 v2 | 초록 히어로 + 사람 그림 + 작은 아이콘 5개 + 겹친 흰 카드 + 「내 물건 무료로 팔기」 탭 + 날씨·환율 + 오늘 영상 뉴스 + 우리 동네 새 글 | 새 컴포넌트 `components/home-hub/v2/*` |
| 홈 v2 꾸미기 | 배경·배경 움직임·사람 그림·아이콘 그림·아이콘 움직임·마켓 강조·문구(한·영)·팔기 탭 — 모두 어드민 변경 | `AdminHomeLayoutPage` 에 「v2 꾸미기」 칸 |
| 유튜브 뉴스 | 하루 1회(05:00 PHT) 공식 채널 4곳의 최신 영상 목록을 받아 저장 | 예약 작업 1개 추가 |
| 정보 공유 「뉴스」 주제 | 맨 위에 영상 띠, 그 아래 회원 글은 지금 그대로 | `CommunityFeed` 뉴스 주제일 때만 띠 표시 |
| 기사 가져오기 예약 작업 | 15분·5분마다 도는 기사 수집·게시 작업 2개 제거 | `vercel.json` (Owner 승인 항목) |

v1 을 고르면 홈은 지금 운영과 한 글자도 달라지지 않는다. 기본값은 **v1** — 어드민에서 v2 로 바꿔 저장해야 v2 가 나온다.

---

## 2. 홈 디자인 선택 (v1 / v2)

### 2-1. 저장 위치 — 새 표를 만들지 않는다

홈 설정은 이미 `admin_settings` 의 `home_layout` 한 줄(JSON, schemaVersion 2)에 들어 있다.

- 수정 충돌 막기: 저장 시점의 `updated_at` 을 revision 으로 비교
- 서버 기억: `unstable_cache`, 태그 `home-layout`, 1시간

여기에 값을 더한다. **schemaVersion 3** 으로 올리고, 2 를 읽으면 `design: "v1"`, `v2Hero: 기본값` 으로 채운다. 그래서 운영 DB 를 미리 고치지 않아도 배포 직후 화면은 v1 그대로다.

```ts
// lib/home/home-layout-contract.ts (추가)
type HomeDesign = "v1" | "v2";

type HomeV2Hero = {
  activePreset: "base" | "xmas" | "lunar" | "summer";
  presets: Record<PresetId, HomeV2HeroLook>;
  schedule: { preset: PresetId; startsAt: string; endsAt: string }[]; // UTC 저장, 화면은 PHT
};

type HomeV2HeroLook = {
  background: { kind: "color"; value: "green" | "xmas" | "lunar" | "summer" } | { kind: "photo"; url: string };
  backgroundMotion: "icons" | "snow" | "sparkle" | "none";
  personImageUrl: string | null;           // 투명 PNG
  iconImages: Record<HeroIconSlot, string | null>; // null = 기본 그림
  iconMotion: "float" | "sway" | "pulse" | "none";
  marketHighlight: boolean;                // 마켓 아이콘 크게·노랑·「무료」 스티커
  copy: { title: HomeText; subtitle: HomeText }; // HomeText = { ko, en }, {…} 부분은 노랑 강조
  sellTab: { imageKind: "none" | "bag" | "gift" | "custom"; imageUrl: string | null; color: string; text: HomeText };
};

type HeroIconSlot = "trade" | "stores" | "chat" | "philife" | "moim"; // 5칸 고정
```

- **아이콘 5칸의 목적지·뱃지는 고정**이다. 그림만 바꿀 수 있다 (Owner 「아이콘 선택시 해당 메뉴로」). 목적지는 `HOME_MENU_CATALOG` 의 주소를 그대로 쓴다:

  | 칸 | 이름 | 이동 주소 |
  |---|---|---|
  | trade | 마켓 | `/market` |
  | stores | DIPICK | `/stores` |
  | chat | telRING | `/community-messenger?section=chats` |
  | philife | 라운지 | `/philife` |
  | moim | 모임 | `/moim` |

- **기간 예약:** `schedule` 에 든 기간(PHT)이면 그 꾸미기를 쓰고, 아니면 `activePreset` 을 쓴다. 판정은 서버에서 한다 — 기기 시계를 믿지 않는다.
- **그림 올리기:** 기존 어드민 그림 업로드 경로(홈 배너가 쓰는 storage 버킷)를 그대로 쓴다. 사람 그림은 PNG/WebP 투명만 받고 최대 600KB.

### 2-2. 어드민 화면 (`components/admin/home/AdminHomeLayoutPage.tsx`)

시안 2번 칸과 같다.

1. 맨 위 「홈 디자인」 라디오: **v1 지금 홈** / **v2 새 홈**. 옆에 미리보기가 뜬다 — v1 은 운영 화면 사진, v2 는 실제 컴포넌트.
2. v2 를 고르면 「v2 꾸미기」 칸이 열린다:
   - 꾸미기 묶음: 기본 / 크리스마스 / 설날 / 여름. 묶음마다 기간(시작·끝, PHT)을 정한다.
   - 배경: 색 4가지 또는 사진 올리기. 배경 움직임: 떨어지는 아이콘 / 눈 / 반짝이 / 없음.
   - 사람 그림 올리기·지우기.
   - 아이콘 그림 5칸: 칸마다 올리기·기본으로.
   - 아이콘 움직임: 둥실 / 흔들 / 커졌다 작아졌다 / 없음. 마켓 강조 켜기·끄기.
   - 문구 한국어·영어 각각. `{ }` 로 감싼 부분은 노랑 강조된다.
   - 팔기 탭: 그림(없음·가방·선물·올리기), 색, 문구 한·영.
3. 하단 저장·취소는 기존 셸 그대로. 저장은 기존 `PUT /api/admin/home-layout` 이 처리한다 — 같은 revision 비교, 저장 뒤 `revalidateTag("home-layout")`.

### 2-3. 홈 v2 화면

`app/(main)/page.tsx` (홈) 의 서버 쪽에서 `loadHomeLayoutServer()` 를 읽는다. `design === "v2"` 이면 `<HomeV2 />`, 아니면 지금 홈을 그린다. 분기는 이 한 곳뿐이다.

위에서 아래로:

| 순서 | 칸 | 데이터 | Supabase 추가 호출 |
|---|---|---|---|
| ① | 초록 히어로 (배경·움직임·사람 그림·문구) | `home_layout` (이미 읽는 값) | 0 |
| ② | 아이콘 5개 + 뱃지 | 뱃지 = `useOwnerHubBadgeTabUnreadCount(slot)` — 하단 메뉴와 같은 값 | 0 (하단 메뉴가 이미 받음) |
| ③ | 겹친 흰 카드 (3가지 상태) | 새 `GET /api/home/hero-card` (아래 2-4) | 회원만 1요청 |
| ④ | 「내 물건 무료로 팔기 ›」 탭 → `/write` | 설정값 | 0 |
| ⑤ | 날씨·환율 두 칸 | 기존 `HomeInfoStrip` 그대로 (`/api/weather` Open-Meteo, `/api/exchange-rates`) | 0 |
| ⑥ | 오늘 영상 뉴스 (가로 카드, 누르면 그 자리 재생) | 3장 유튜브 목록, 서버에서 같이 그림 | 0 (서버 기억) |
| ⑦ | 우리 동네 새 글 | 기존 `HomePostsSection` 그대로 | 변화 없음 |

**흰 카드 3가지 상태 (시안 1번 칸과 같음)**

| 상태 | 보이는 것 |
|---|---|
| 매장 있는 회원 | 포인트 · CREW REP `NN / 100` 막대와 등급 칩(`lib/trust/crew-rep.ts` 6단계 색 그대로) · 안 읽은 수(거래·telRING) · 「내 매장」 줄(매장 이름·영업 상태) + 「관리 ›」 → 매장 관리 |
| 매장 없는 회원 | 위와 같되 매장 줄 대신 「가게를 하세요? / 매장 등록 ›」 → `/mypage/business/apply` |
| 비회원 | 환영 문구 · 아이콘 4개 소개 · 「가입하기」 / 「둘러보기」 |

**비회원 규칙**

- 아이콘 5개는 눌러지지 않는다: `aria-disabled`, 눌러도 이동하지 않는다. 뱃지도 없다.
- 팔기 탭을 숨긴다.
- 「가입하기」는 기존 로그인 화면으로 이동한다 — `guestAuthAction` 과 같은 경로.

**움직임**

- CSS 애니메이션만 쓴다: transform·opacity, 화면 그림 비용이 적다.
- `prefers-reduced-motion` 이면 움직임을 멈춘다.
- 떨어지는 아이콘·눈은 최대 12개.

**모서리**

- 화면에 붙은 카드는 4px(`rounded-ui-rect`) 규정을 따른다.
- 히어로 위에 **떠 있는** 흰 카드만 12px 로 한다. 오버레이 계약(12~24px)과 같은 성격이라 예외로 정했다. 시안과 같은 모양이다.

**언어**

- 모든 글은 `t("home.v2.*")` 키로만 쓰고, 카탈로그 ko·en 을 동시에 넣는다.
- 어드민 문구는 `HomeText{ko,en}` 이고, 기기 언어(`app-language-authority`)로 고른다.

**넓은 화면**

- 태블릿·PC 는 시안 4번 칸과 같다.
- 700px 이상은 2칸, 980px 이상은 3칸 (컨테이너 쿼리).

### 2-4. 새 API `GET /api/home/hero-card`

`/api/me/mypage-summary` 는 쓰지 않는다. 이 API 는 내 글·찜·쿠폰·상품권·배너까지 읽어 무겁기 때문에, 홈 카드에 필요한 3가지만 읽는 가벼운 요청을 따로 만든다.

| 값 | 읽는 곳 | Supabase |
|---|---|---|
| 포인트 | `readUserPointBalanceResult` (마이페이지와 같은 함수) | 1 |
| CREW REP | `loadMypageSummaryTrustServer` (마이페이지와 같은 함수) | 1~2 |
| 내 매장 | `stores` where `owner_user_id = 나`, 첫 매장의 id·이름·영업 상태 | 1 |

- `private, no-store`. 화면 쪽은 기존 `useHubDataRevisitGate` 로 같은 세션 안에서 다시 열 때 다시 받지 않는다.
- 실패한 값은 `unavailable` 로 돌려준다. 화면은 그 칸에 숫자를 지어내지 않고 「—」로 둔다.
- 요청 예산: `lib/perf/request-budget.ts` 에 `"/api/home/hero-card": 4.0` 을 추가한다 (`docs/request-budget-ssot.md` 함께).

### 2-5. 홈에서 telRING 전화 버튼

v2 히어로에는 telRING **채팅 목록 아이콘만** 있다. 전화 버튼은 없다.

v1 의 기존 전화 진입점은 그대로 둔다. v2 에서 통화 코드는 한 줄도 바꾸지 않는다 — 통화 화면·통화 세션·푸시에 닿지 않는다. 그래서 통화 변경 규정의 대상이 아니다. 홈에서 전화 버튼을 **없애는** 일은 이 설계에 넣지 않았다.

### 2-6. 바뀌는 파일과 영향

| 파일 | 변경 | 영향받는 곳 | 같은 단계에서 처리 |
|---|---|---|---|
| `lib/home/home-layout-contract.ts` | `design`·`v2Hero` 타입, schemaVersion 3, 2→3 읽기 변환 | 어드민 저장, 홈 서버 읽기, 기존 테스트 | 변환 함수 시험 + 기존 시험 그대로 통과 |
| `lib/home/load-home-layout-server.ts` | 기간 예약 판정 추가 | 홈 첫 화면 | 시간 경계 시험 |
| `app/api/admin/home-layout/route.ts` | v2 값 검사(주소·색·길이) | 어드민 저장 | 잘못된 값 400 시험 |
| `components/admin/home/AdminHomeLayoutPage.tsx` | 디자인 라디오 + v2 꾸미기 칸 | 어드민 홈 설정 화면 | 미리보기 = 실제 `HomeV2Hero` 컴포넌트 |
| `app/(main)/page.tsx` | v1/v2 분기 한 줄 | 홈 | v1 일 때 지금 트리와 같다는 시험 |
| `components/home-hub/v2/*` (새) | 히어로·아이콘·카드·팔기 탭·영상 띠 | 홈 v2 만 | — |
| `app/api/home/hero-card/route.ts` (새) | 카드 3값 | 홈 v2 회원 | 예산 등록 |
| `lib/i18n/catalog/*` | `home.v2.*`·`news.youtube.*` 키 | 홈·라운지 | `check:i18n-quality` |
| `lib/perf/request-budget.ts` · `docs/request-budget-ssot.md` | 새 경로 2개 | 하루 감시 | — |

깨질 수 있는 것:

- 홈 첫 화면 같은 출처 시험 (`home-first-fold-same-source-2026-12-05.test.tsx`)
  - v2 에서도 「비회원은 내 진행 중 칸 없음」이 지켜지는지 시험을 추가한다.
- `/market` 목록 불변조건
  - 홈 v2 가 `getPostsForHome` 을 따로 부르지 않고, 기존 `HomePostsSection` 을 그대로 쓰게 해서 지킨다.

---

## 3. 정보 공유 「뉴스」 — 유튜브 하루 1회

### 3-1. 왜 유튜브인가 (법적 근거)

- 기사 본문·사진을 옮겨 싣는 것은 언론사 허락이 필요하다. 허락받은 곳이 0곳이므로 하지 않는다.
- 유튜브는 채널 주인이 「퍼가기 허용」을 켠 영상을 **유튜브 플레이어로** 다른 곳에 띄우는 것을 약관상 허용한다. 영상 파일을 받아 다시 올리지 않는다.
- 우리가 저장하는 것은 다음뿐이다:
  - 영상 id · 제목 · 채널 이름 · 올린 시각
  - 모두 채널의 공개 RSS 그대로이고, 썸네일은 `i.ytimg.com` 주소를 그대로 쓴다 (사본 저장 없음).
- 퍼가기를 막은 영상은 매일 확인(oEmbed)해서 뺀다.
- 개인정보: `youtube-nocookie.com` 플레이어를 쓴다. 재생 전에는 유튜브에 아무것도 요청하지 않는다 — 썸네일만 보인다.
  - 개인정보 처리방침에 「영상 재생 시 YouTube(Google)로 연결」 한 줄을 추가한다. 문안은 Owner 확인 항목이다.

### 3-2. 채널 (시작 값, 어드민에서 바꿀 수 있음)

| 채널 | channel_id | 언어 | 확인 |
|---|---|---|---|
| GMA Integrated News | UCqYw-CTd1dU2yGI71sEyqNw | en/tl | 12-05 RSS·퍼가기 확인 |
| ABS-CBN News | UCE2606prvXQc_noEqKxVJXA | en/tl | 12-05 RSS·퍼가기 확인 |
| PTV Philippines | UCJCUbMaY593_4SN1QPG7NFQ | en/tl | 12-05 RSS·퍼가기 확인 |
| YTN | UChlgI3UHCOnwUGzWzbJ3H5w | ko | 12-05 RSS·퍼가기 확인 |

표시 순서: 한국어 기기면 YTN 영상이 먼저 나오고, 영어 기기면 필리핀 3곳이 먼저 나온다. 나머지는 올린 시각 순서다.

### 3-3. 저장 위치 — 설정 2줄, 새 표 없음

설정과 결과를 **두 줄로 나눈다.** 어드민이 채널을 고치는 중에 예약 작업이 결과를 써도 서로의 revision 을 덮어쓰지 않게 하기 위해서다.

| `admin_settings` key | 쓰는 쪽 | 내용 |
|---|---|---|
| `youtube_news_config` | 어드민 | `{ enabled, channels: [{channelId, name, lang, enabled}], maxItems: 12, maxAgeDays: 3, newsTopicSlug }` |
| `youtube_news_items` | 예약 작업만 | `{ fetchedAt, items: [{videoId, title, channelId, channelName, lang, publishedAt}], lastRun: {okChannels, failedChannels, error} }` |

새 표를 만들지 않는 이유:

- 하루 1번, 많아야 12개 목록이다.
- 사용자는 이 줄을 직접 읽지 않고 서버 기억만 읽는다.
- 그래서 마이그레이션·RLS 가 필요 없다.

### 3-4. 하루 1회 예약 작업 `GET /api/cron/youtube-news-daily`

- 일정: `vercel.json` crons 에 `"0 21 * * *"` (UTC 21:00 = **매일 05:00 PHT**)
- 인증: 기존 예약 작업과 같다 — `CRON_SECRET` · `verifyCronRequestAuthorization` · `rejectCronIfSideEffectsBlocked`, 서비스 클라이언트

순서:

1. `youtube_news_config` 를 읽는다. `enabled=false` 이면 끝.
2. 켜진 채널마다 `https://www.youtube.com/feeds/videos.xml?channel_id=…` 를 받는다.
   - 키가 필요 없다. 채널당 최신 15개가 온다. 제한 시간 8초.
3. `maxAgeDays`(3일) 안에 올린 영상만 남긴다.
4. 남은 영상마다 `https://www.youtube.com/oembed?format=json&url=…` 로 퍼가기 가능 여부를 확인한다.
   - 실패(401·404)면 뺀다.
   - 세로 영상(높이 > 너비, 쇼츠)도 뺀다 — 가로 카드에 맞추기 위해서다.
   - 동시 4개까지, 전체 최대 40번.
5. 채널별로 번갈아 섞어 `maxItems`(12개)까지 자른다.
6. `youtube_news_items` 에 쓰고 `revalidateTag("youtube-news")`.

**실패 처리**

| 경우 | 처리 |
|---|---|
| 한 채널 실패 | 그 채널은 **전날 목록에서 그 채널 영상**을 유지한다 (3일 넘은 것은 빠짐). `lastRun.failedChannels` 에 남긴다. |
| 전부 실패 | `items` 를 바꾸지 않고 `lastRun.error` 만 기록한다. |
| 3일 넘게 못 받아 목록이 비면 | 홈·라운지의 영상 띠를 숨긴다. 빈 상자나 「불러오기 실패」 문구를 보여 주지 않는다. |
| 같은 날 다시 실행 | 같은 결과로 덮어쓴다. 해가 없다. |

외부 요청은 하루 최대 44번(RSS 4 + 확인 40)이다. Supabase 는 하루 읽기 1 + 쓰기 1이다.

### 3-5. 사용자 화면이 읽는 법 — Supabase 증가 거의 0

- 서버 함수 `loadYoutubeNewsServer()`: `unstable_cache`, 태그 `youtube-news`, 24시간.
  - 예약 작업이 태그를 비우면 다음 요청 1번만 DB 를 읽는다.
- 홈 v2: 서버에서 그릴 때 위 함수로 목록을 같이 넘긴다. 새 요청이 없다.
- 라운지: `CommunityFeed` 는 화면 쪽이라 새 공개 API `GET /api/public/youtube-news?lang=ko|en` 를 쓴다.
  - `s-maxage=3600, stale-while-revalidate=86400`, 위 서버 함수만 부른다.
  - 예산: `"/api/public/youtube-news": 0.1`.
  - 「뉴스」 주제를 열었을 때만 부르고, 같은 세션 안에서는 한 번만 부른다.

### 3-6. 정보 공유 「뉴스」 주제 화면

```
[ 주제 칩: 전체 · 동네 · 뉴스 · … ]
┌────────────────────────────────────┐
│ 오늘 영상 뉴스          05:00 업데이트 │
│ [썸네일][썸네일][썸네일] →  가로 넘김   │
│  제목 2줄 · 채널 이름 · 3시간 전        │
└────────────────────────────────────┘
──── 회원 글 (지금 그대로) ────
```

- 위치: `components/community/CommunityFeed.tsx` 에서 선택된 주제 slug 가 `youtube_news_config.newsTopicSlug` 와 같을 때만, 기존 광고 배너 아래·글 목록 위에 `<YoutubeNewsStrip />` 를 둔다.
- 다른 주제·전체·동네 탭에는 나오지 않는다.
- 카드를 누르면 그 자리에서 재생한다: 기존 `components/common/media/PostVideoEmbed.tsx` 방식 그대로 — 썸네일 먼저, 누르면 `youtube-nocookie.com/embed/<id>?autoplay=1&playsinline=1&rel=0`.
- 한 번에 1개만 재생한다. 다른 카드를 누르면 앞 영상을 닫는다.
- 「YouTube에서 보기」 작은 글자 → 유튜브 앱·사이트로 이동한다 (채널 표시 의무와 같은 역할).
- 회원 글: 목록·글쓰기·정렬을 바꾸지 않는다. 12-05 조회 기준으로 보이는 회원 글 21건이 그대로 나온다.
- 예전에 가져와 숨긴 기사 11건은 숨김 그대로 둔다. 지우거나 다시 보이게 하지 않는다.
- 홈 v2 ⑥칸은 같은 컴포넌트를 쓰고, 최대 6장이다.

### 3-7. 어드민 (`/admin` 정보 공유 메뉴 안 「유튜브 뉴스」)

- 켜기·끄기
- 채널 목록 추가·삭제·끄기
  - 추가할 때 channel_id 로 RSS 를 한 번 받아 채널 이름을 자동으로 채운다. 받지 못하면 저장을 막는다.
- 최대 개수(6~20), 며칠 안 영상(1~7일)
- 마지막 실행: 시각(PHT) · 성공 채널 · 실패 채널 · 들어간 영상 수
- 「지금 다시 받기」 버튼: 예약 작업과 같은 함수를 어드민 권한으로 1번 실행한다. 반복 실행 버튼이 아니다.
- 지금 들어간 영상 목록: 영상마다 「빼기」(다음 실행까지 숨김 목록에 둠)

### 3-8. 기사 가져오기 예약 작업 2개 제거 (Owner 승인 항목)

`vercel.json` 에 아직 다음 두 작업이 돌고 있다:

- `/api/cron/community-import-collect` — 15분마다
- `/api/cron/community-import-publish` — 5분마다

수집 원천은 10-16 이후 꺼져 있어 가져오는 것이 없는데도, 하루 384번 실행되며 매번 DB 를 읽는다.

**권장:** 이 두 줄을 같은 PR 에서 지운다.

- 라우트 파일과 어드민 원천 목록 화면은 남긴다. 기록 조회용이고, 지우는 것은 범위 밖이다.
- 원천 표의 허락 표시를 고치거나 게시물을 정리하는 일은 운영 DB 변경이라 이 설계에 넣지 않았다.

---

## 4. 승인이 필요한 것 (구현 전에 한 번에)

| 항목 | 이유 | 권장 |
|---|---|---|
| 이 설계 전체 | 설계 → 승인 → 구현 | 승인 |
| `vercel.json` 예약 작업: 유튜브 1개 추가 · 기사 2개 제거 | 설정 변경 | 같은 PR |
| 운영 `admin_settings` 새 key 2줄 첫 저장 | 운영 데이터 쓰기 | 배포 뒤 어드민 화면에서 저장 (스크립트 직접 쓰기 안 함) |
| 홈을 v2 로 켜는 시점 | 운영 화면 바뀜 | 배포 직후는 v1 유지. Owner 가 어드민에서 직접 v2 로 바꿈 |
| 떠 있는 흰 카드 12px | 4px 규정 예외 | 시안대로 12px |
| 개인정보 처리방침 한 줄 | 외부(YouTube) 연결 고지 | 문안은 Owner 확인 |

---

## 5. 작업 단위

PR 은 하나로 하고 병합도 1번이다 (같은 지시·같은 화면 묶음). 통화·메신저 코드는 건드리지 않는다.

1. 계약·서버: 홈 설정 v3, 기간 판정, 유튜브 설정·결과 읽기, 예약 작업, 공개 API, hero-card API, 예산
2. 화면: 홈 v2 컴포넌트, 라운지 영상 띠, 어드민 2곳, i18n 키
3. 시험:
   - 설정 2→3 변환, 기간 경계, RSS 해석(빈 피드·깨진 XML), 퍼가기 불가·세로 영상 빼기
   - 실패 시 전날 목록 유지, 비회원 아이콘 막힘·뱃지 없음
   - v1 일 때 기존 홈 그대로
4. 검증 (최종 HEAD 1회): `typecheck:build` · `typecheck:test` · 관련 vitest · 변경 파일 eslint · `check:i18n-quality` · `verify:routes`

`[배포 구분]` 예상: **웹** (네이티브 변경 없음 → 배포 후 앱 재시작).

---

## 6. 확인 계획 (배포 뒤)

| 확인 | 조건 | 증거 |
|---|---|---|
| 배포 직후 홈이 v1 그대로 | 운영 SHA, Owner 계정, Android 폰 | 화면 사진 |
| 어드민에서 v2 저장 → 홈 v2 | 같은 계정·폰, 저장 시각 PHT | 어드민 저장 응답 + 폰 화면 |
| 아이콘 5개 이동·뱃지 = 하단 메뉴 숫자 | 로그인 | 화면 사진 2장 대조 |
| 비회원: 아이콘 막힘·팔기 탭 없음 | 로그아웃 | 화면 사진 |
| 매장 줄·포인트·CREW REP = 마이페이지 값 | Owner 계정 | 두 화면 대조 |
| 크리스마스 묶음 기간 적용 | 기간 설정 후 | 화면 사진 |
| 05:00 PHT 실행 결과 | 다음 날 | `youtube_news_items.lastRun` 읽기 조회 |
| 라운지 「뉴스」 띠 + 회원 글 21건 그대로 | 로그인 | 화면 사진 + DB 건수 |
| 영상 재생 | Android·iPhone | 재생 화면 |
| 기사 예약 작업 2개 멈춤 | 다음 날 | Vercel cron 기록 |
| Supabase 호출 증가 | 하루 감시 | 예산 보고 |

운영 사이트를 자동 브라우저로 여는 확인은 앱 실행 상한 10회 안에서만 한다.

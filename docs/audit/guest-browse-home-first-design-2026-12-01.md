# 비회원 둘러보기 · 로그인 단일화(SSOT) — 감사·설계안 v3 (2026-12-01, 독립 감사 반영)

## 0. Owner 지시 원문

1. 「어플을 스토어에서 다운 받고, 로그인이 바로 나오는 부분이다, 원하는 부분은 비로그인지도 계약되어진 게시물을 보고 해당 부분사용시 로그인 되어야 하는 부분을 원하는 부분이다 … 어플설치후 나오는 부분이 로그인 화면이 아닌, 홈으로 위치하는 설계안이 필요한 부분이다」
2. 「비로그인 회원도 일정 계약된 부분을 볼수 있어야 하는 부분이다, 모두 막는 것을 원하지 않는 부분이고 글쓰기 댓글 텔링 등등의 정보가 필요한 부분은 회원가입, 로그인을 유도를 원하는 부분이다, 디바이가 뭔지도 모르는 사람에게 무조건 회원가입 로그인을 강제하면 안된다는 부분이다 … 정확한 계약과, ui ux cta ssot 되도록 구현 되어야 하는 부분이다」
3. 「정학히 로그인 부분을 통일화 하고, 배달 부분은 주소가 지정 이 안된 부분이라, 주소 설정이 필요 합니다의 내용과 로그인을 유도 하기 원하는 부분이다, 정확히 로그인이 동일 하게 ssot 되도록 해야 하는 부분이다, 설계안을 추측이나, 땜방으로 하지 말고 정확히 확인 후 설계안을 보고 해라」

- **상태:** 감사·설계만 했다. 코드는 바꾸지 않았다. 구현은 Owner 승인 뒤에 한다.
- **배포 구분(예정):** 웹만. 앱 재빌드·버전 변경 없음.
- **실기 캡처:** [guest-first-launch-device-2026-12-01/](./guest-first-launch-device-2026-12-01/)
- **시안:** [guest-browse-cta-mockup-2026-12-01.html](./guest-browse-cta-mockup-2026-12-01.html)

### 작업자 알림 (먼저)
- 시험을 위해 Xiaomi 시험폰(8b37179f7d94)의 DIBAY 앱 데이터를 지웠다(2026-12-01 15:23 PHT, Owner 승인). 이 폰은 지금 **zxzx11 로그아웃 상태**이고, 다시 로그인은 Owner 가 해야 한다. Samsung(q테스트1)은 손대지 않았다.
- v2 의 배달 권장안(「비회원에게 매장 보이게」)은 지시 3 과 다르다. v3 에서 철회했다(§4-3).

---

## 1. 실기 결과 — 새 설치 상태

- **조건:** Xiaomi, Android 1.2.9 (99) 직접 설치본, 앱 데이터를 지운 비로그인 상태, 2026-12-01 15:23~15:24 PHT. 운영 웹을 썼다.
- **실행 횟수:** 앱 실행 1회(MAIN+LAUNCHER). 운영 사이트 열기 1회와 합쳐 상한 10회 중 2회. 예상 운영 Supabase 요청 약 390건.

| # | 조작 | 결과 | 판정 | 캡처 |
|---|---|---|---|---|
| 1 | 앱 실행 | OS 화면 → **홈** | 첫 화면 홈: PASS | 01·02 |
| 2 | 홈 메뉴 「모임」 | 하단 탭·닫기 없는 **로그인 전체 화면** | FAIL | 04 |
| 3 | ◁ | 홈으로 돌아옴. 다른 팝업이 다시 뜸 | 범위 밖 기록 | 05 |
| 4 | 하단 DIPICK | 「로그인이 필요합니다 — 배달 매장을 보려면 로그인」 패널. 주소 설정 안내 없음 | FAIL(지시 3) | 06 |
| 5 | 하단 telRING | 이전 화면 위에 로그인 창. **이유 문구 없음** | FAIL | 07 |
| 6 | 하단 MY | 로그인 카드 + 「로그인 없이 이용」 | 계약 맞음 | 08 |
| 7 | LOUNGE → 마켓 | 거래 목록 보임 | PASS | 09 |
| 8 | 라운지 상단 「모임」 탭 | 로그인 전체 화면 | FAIL | 10 |

**확인하지 못한 것(NOT_PROVEN):** iPhone, 스토어 배포 바이너리 자체, Owner 계정과 폰, 이벤트, 알림 종, 글 상세·댓글 실기.

---

## 2. 감사 ① — 로그인 화면이 3벌로 따로 만들어져 있다

로그인 버튼(Google·카카오·Apple·아이디)을 그리는 곳은 `LoginProviderButtons` 를 렌더하는 3곳뿐이다. 세 곳이 각자 같은 로직을 따로 갖고 있다.

| # | 화면 | 파일 | 쓰는 곳 | 행동 이유 문구 | 자체 로직 |
|---|---|---|---|---|---|
| L1 | **로그인 창** | `components/auth/AuthModal.tsx` (232줄) | `LoginRequiredSheet` → 앱 전체 1개 (`MainAppProviderTree.tsx:216`) | **없음.** `detail.actionType` 을 받지만 그리지 않는다. 제목 「dibaY 시작하기」 고정(`:163`) | 로그인 방법 조회 `fetch /api/auth-providers`·`/api/auth/login-settings`(`:96-103`), OAuth, 아이디 로그인, 이메일 충돌 창(`AuthProviderEmailConflictHost`) |
| L2 | **MY 로그인 카드** | `components/auth/AuthLoginPanel.tsx` (223줄) | `MyPageGuestHomeDashboard.tsx:33` | 없음. 카드 아래 고정 문구 「로그인하고 거래·채팅·주문을 이용하세요」 | L1 과 같은 조회·OAuth·아이디 로그인을 **복사본으로** 가짐(`:110-114`). 이메일 충돌 창 없음 |
| L3 | **로그인 전체 화면** `/login` | `app/login/LoginPageClient.tsx` (533줄) | 서버 이동·직접 링크 | 주소 `?reason=` 의 4가지 안내만(세션 만료·로그인 필요·중단·로그아웃, `:147-164`) | L1 과 같은 조회·OAuth·아이디 로그인을 **또 따로** 가짐(`:234-240`). Windows PC QR 로그인. 하단 탭·닫기 없음(`app/login` 이 `(main)` 밖) |

**확인된 결과**
- 같은 로그인인데 이유 문구 유무, 하단 탭, 닫기, 안내가 화면마다 다르다(실기 #2 와 #5).
- 행동별 문구 키 `auth_login_required_body_*`(23개, `lib/i18n/catalog/auth-ui.ts:208-`)가 카탈로그에 있는데, 로그인 창(L1)은 쓰지 않는다. 쓰는 곳은 화면 안 패널(`GuestLoginRequiredPanel`)뿐이다.
- **결함(코드 확인, 독립 감사 「부분 맞음」, 실기는 NOT_PROVEN):** 앱 안 SNS 로그인에서, L2(MY 카드)에서 이메일 충돌이 생기면 충돌 창은 L1 소속 호스트가 띄운다. 그 창에서 「아이디로 로그인」을 고르면 L1 의 `setShowEmailLogin(true)` 만 실행된다(`AuthProviderEmailConflictHost.tsx:31-33`). 그런데 L1 은 닫혀 있으므로 화면에 아무것도 나오지 않는다.

## 3. 감사 ② — 비회원이 로그인으로 가는 입구 (전수)

`requireAuthAction`(→ L1)을 거치지 않고 로그인으로 보내는 곳 **전부**를 적었다. `requireAuthAction` 을 쓰는 곳은 1차 감사 표와 같다(라운지 좋아요·댓글·신고, 거래 찜·채팅, 홈 메뉴 채팅·주문·찜 등).

| # | 입구 | 지금 가는 곳 | 파일:줄 |
|---|---|---|---|
| E1 | 비회원 허용 목록 밖 주소 전부: `/moim`, `/events`, `/notifications`, `/orders/*`, `/write`, `/philife/write`, 채팅방·통화 등 | 서버가 L3 로 이동 | `proxy.ts:134-140` |
| E2 | `/mypage/*` 중 서버 차단 주소(주문·알림·거래 채팅·섹션 수정·사업자) | 서버가 `/mypage?next=` 로 이동 → L2 | `proxy.ts:129-132` |
| E2′ | `/mypage/*` 중 서버는 통과시키는 회원 화면(주소 관리 등) | 화면이 `/mypage?next=` 로 바꿈 → L2 | `MypageGuestGate.tsx:26-29` |
| E3 | 홈 상단 「로그인」 | L3 | `HomeScreen.tsx:225` |
| E4 | 홈 DIPICK 칸 「로그인」 | L3 | `HomeStoresSection.tsx:221` |
| E5 | DIPICK 화면 패널 「로그인 / 회원가입」 | L1 (이유 없이) | `DeliveryViewerGatePanel.tsx:29` → `GuestLoginRequiredPanel.tsx:45` |
| E6 | DIPICK 상단 「배달 주소 선택 / 주소 등록」 | `/mypage/addresses` → E2′ → L2 | `StoresHomeHeaderChrome.tsx:70` |
| E7 | DIPICK 상단 주문 내역 아이콘 | `/orders/activity` → E1 → L3 | `StoresConsumerHeaderActions.tsx:94`, `delivery-order-history-nav.ts:7` |
| E8 | 하단 telRING 탭 · 메신저 패널 | L1 (이유 없이) | `BottomNav.tsx:858`, `CommunityMessengerGuestGate.tsx:63` |
| E9 | 모임 소개·모임 글 화면 「로그인」 | L3 | `MoimPublicView.tsx:108`, `MoimPostDetailScreen.tsx:237` |
| E10 | 라운지 비공개·숨김 글 화면 | L3 | `CommunityPostAccessScreen.tsx:30` |
| E11 | 초대 카드(모임·그룹)·QR 친구 | L3 | `moim/i/[token]/page.tsx:33`, `group/[token]/page.tsx:41`, `f/[token]/page.tsx:30` |
| E12 | 고객지원 창 「로그인」·「가입」 | L3 · `/signup`(→ `/login`) | `SupportModalHost.tsx:294-295`, `app/signup/page.tsx:4` |
| E13 | 선물권 상세 「로그인」 | L3 | `BuyerGiftDetailView.tsx:243` (쿠폰 카드 `StoreCouponCustomerCard.tsx:139` 는 `loginHref` 를 넘기는 곳이 없어 그려지지 않는 죽은 코드) |
| E14 | 내 주문(서버가 L2 로 보냄)·사장님 주문·문의(서버가 L3 로 보냄) 화면 안 「로그인」 | L3 (`next` 없음) | `MyStoreOrdersView.tsx:1074`, `OwnerStoreOrdersView.tsx:1164`, `OwnerStoreInquiriesView.tsx:208` |
| E15 | 라운지 글 수정 주소 직접 진입 | 서버가 L3 로 이동 | `philife/write/page.tsx:43` |
| E16 | 세션 만료(API 401) | L1, 문구 종류 「메신저」 고정 | `client-access-flow.ts:107-110` (테스트 제외 14개 파일이 호출) |
| E18 | 글쓰기 화면 접근 확인 `ensureClientAccessOrRedirect` | L1, 문구 종류 「프로필 수정」 고정 | `client-access-flow.ts:132-138` (`TradeWriteForm`, `ProductTradeEditPageClient`, `write/[categoryId]/page.tsx`) |
| E19 | 비회원이 푸시 알림을 누름 | L1 직접 열기(대기 행동 없음), 「메신저」 문구 | `PushRouteListener.tsx:413`·`:752` |
| E20 | DIPICK 매장 찜 | L1 직접 열기(대기 행동 없음), 「거래 찜」 문구 | `StoreCardFavoriteIcon.tsx:41`, `use-store-favorite-toggle.ts:70` |
| E21 | 라운지 주소 관리 메뉴 | L1 직접 열기(대기 행동 없음) | `PhilifeAddressManageMenuItem.tsx:37` |
| E22 | 계정 화면에서 세션이 완전히 깨짐 | L3 `?reason=session_expired` | `SessionLostRedirect.tsx:68-69` |
| E23 | 라운지 알림 종 · 모임 만들기 · 모임 카드 | `/notifications`·`/moim/new`·`/moim/[id]` → E1 → L3 | `PhilifeHeaderNotificationInbox.tsx:509`·`:1289`, `MoimTabHome.tsx:68` |
| E24 | `/signup` 주소 | `next` 를 버리고 `/login` | `app/signup/page.tsx:4` |
| E17 | 회원 탈퇴 안내(비회원) · 관리자 거부 | L3 | `AccountDeletePublicPageClient.tsx:37`, `AdminAccessDeniedPanel.tsx:30` |

인증 흐름 내부의 L3 이동(`OAuthReturnListener.tsx:39`, `RegistrationPhoneStep.tsx:104`, `NativeOAuthLaunchClient.tsx:107·128·258`, `registration-step-page.server.ts:34`, `auth/onboarding/{dibay-id,terms}`)은 로그인 도중의 복귀라서 L3 를 그대로 둔다.

## 4. 감사 ③ — 배달(DIPICK)과 주소

- 배달 목록은 **좌표가 있는 대표 주소**로만 정한다(`store-list-delivery-origin.ts:153-196`).
  - 비회원 → `login_required`. 회원인데 주소·좌표가 없으면 → `address_required`. 대표 주소가 한국이면 → `not_service_area` (`delivery-viewer-gate.ts:26-36`).
  - 목록·업종·검색·배너 API 6곳과 메뉴 API 는 `ok` 가 아니면 매장을 비워서 보낸다.
- **가입 = 동의 → 전화 인증 → 대표 주소** 3단계다(`dibay-registration-steps.ts`, Owner 2026-11-20). 주소 단계는 기존 주소 등록 화면을 그대로 쓴다(`RegistrationAddressStep.tsx` → `buildAddressEditHref`). 단계를 마치면 `next` 로 돌아간다. `next` 가 없으면 홈으로 간다.
- **운영 DB 확인** (2026-12-01, 읽기 전용): 사용 중인 대표 주소 95건 중 **좌표 있음 95건**. 11-20 이후 만든 44건도 모두 좌표가 있다. 한국 주소는 5건이다.
  - 따라서 비회원이 로그인해 가입을 마치면 대표 주소가 생기고, 한국 주소가 아니면 배달 목록이 열린다.
- **화면 문구 (지금)**

| 상태 | 제목 | 본문 | 버튼 |
|---|---|---|---|
| 비회원 | 로그인이 필요합니다 | 배달 매장을 보려면 로그인이 필요합니다. | 로그인 / 회원가입 |
| 회원·주소 없음 | 주소가 없습니다 | 배달 주소를 설정하면 배달 가능한 매장을 볼 수 있어요. | 주소 설정 |

  - 비회원 문구에는 「주소를 설정해야 한다」는 내용이 없다.
  - 비회원과 회원이 같은 상황(배달 주소 없음)인데 다른 화면을 본다.

---

## 5. 설계 — 로그인 단일화 (SSOT)

### 5-1. 계약
1. **로그인 화면은 하나다.** 로그인 내용(로고·이유 한 줄·Google·카카오·Apple·아이디 로그인·「처음이면 자동으로 가입돼요」·오류·이메일 충돌 처리)은 **부품 1개 `AuthLoginBody`** 만 그린다. 세 곳(로그인 창·MY 카드·로그인 전체 화면)은 이 부품을 담는 틀일 뿐이다. 로그인 방법 조회·OAuth·아이디 로그인 로직은 이 부품에만 둔다.
2. **앱 안 입구는 하나다.** 앱 화면에서 비회원을 로그인으로 보내는 것은 모두 `requireAuthAction(행동, …)` 하나로 한다. 이 함수가 로그인 창(L1)을 연다. 화면 코드에서 `/login` 링크·`router.push("/login…")` 는 금지한다.
3. **이유를 반드시 말한다.** 모든 행동 종류에는 ko·en 이유 문구가 있다. 로그인 창 제목 아래 그 문구를 한 줄로 보여 준다. 홈 「로그인」 버튼처럼 이유가 따로 없으면 「dibaY 를 시작해 보세요」 공통 문구를 쓴다.
4. **닫으면 그대로, 로그인하면 원래 화면.** 「나중에 하기」·✕ 를 누르면 보던 화면에 그대로 머문다. 로그인·가입 단계를 마치면 `next`(누른 화면)로 돌아가고, 누르던 행동을 이어서 실행한다(기존 대기 행동 `pendingActions` 그대로).
   - **한계(코드 확인):** 대기 행동은 메모리에만 있다(`require-auth-action.ts:62-64`). 앱 안 SNS 로그인·아이디 로그인처럼 페이지가 그대로일 때만 이어서 실행된다. 웹 OAuth 처럼 페이지가 다시 열리면 `next`(화면 복귀)만 남는다. 이 동작은 바꾸지 않고 계약에 이렇게 적는다.
   - **복귀 주소 확인(코드):** `/stores`·`/moim`·`/events`·라운지·마켓 주소는 복귀 검사를 통과한다(`auth-route-classification.ts:8-22`·`:80-88`). 가입 단계 이동도 복귀 주소를 붙인다(`resolve-post-login-route.ts:79-80`). `/orders/*`·`/write` 는 계정 의존 경로라 복귀하지 않는다(기존 계약 그대로) → 이 경우 홈으로 간다.
5. **로그인 전체 화면(L3)은 앱 밖에서 들어온 경우만 쓴다.**
   - 쓰는 경우: 외부 링크·푸시로 회원 전용 주소에 직접 들어온 경우(서버 이동), 로그아웃 직후, OAuth 복귀 실패, Windows PC QR.
   - 내용은 같은 `AuthLoginBody` 다. 위에 ✕(→ 앱 홈)를 둔다.
6. **비회원이 앱 화면을 눌러 L3 로 넘어가는 경우는 0개.** 시험으로 고정한다(§7).

### 5-2. 입구별 바뀜 (§3 의 E1~E17 전부)

| # | 바뀜 |
|---|---|
| E1 | `/moim`·`/events` 는 비회원 공개로 바꾼다(§6). `/notifications`·`/orders/*` 는 하단 탭을 유지한 소개 패널로 바꾼다(§6). 앱 안에서 누를 수 있는 `/write`·`/philife/write` 는 누르기 전에 `requireAuthAction` 으로 막는다(라운지 글쓰기 버튼·거래 글쓰기 버튼). 서버 이동은 외부 직접 진입에만 남는다 |
| E2 | 비회원이 `/mypage/addresses` 로 가는 버튼(E6, 홈 주소 알약)은 누르기 전에 `requireAuthAction("address_save")` 로 막는다. 서버 이동은 그대로 둔다 |
| E3 | `requireAuthAction("sign_in")`(신규, 공통 문구) → L1 |
| E4·E5 | §5-3 배달 패널로 바꾼다 |
| E6 | `requireAuthAction("delivery_address")`(신규) → L1 |
| E7 | 비회원은 `requireAuthAction("delivery_order")` → L1 |
| E8 | 하단 telRING 탭은 화면으로 이동한다. 메신저 화면은 소개 패널(§6). 패널 버튼 → L1(이유: 친구와 채팅·통화) |
| E9·E10·E13 | `requireAuthAction`(모임 가입·글 보기 / 라운지 글 보기 / 쿠폰·선물권) → L1 |
| E11 | 초대 카드 버튼 → L1. 초대 화면은 외부에서 여는 화면이지만, 앱 안 화면이므로 L1 로 같게 한다 |
| E12 | 고객지원 「로그인」·「가입」 → 둘 다 L1(가입과 로그인은 같은 화면이다 — 「처음이면 자동으로 가입돼요」). 지원 문맥 저장(`SUPPORT_CONTEXT_SESSION_KEY`)은 그대로 둔다 |
| E14 | 비회원이 이 화면에 오는 길은 서버 이동뿐이다(E1·E2). 화면 안 `/login` 링크는 `requireAuthAction` 으로 바꾼다 |
| E2′ | 서버 이동과 같게 L2 를 유지한다. 비회원이 앱 안에서 누르는 주소 관리 버튼(E6·E21·홈 주소 알약)은 누르기 전에 막는다 |
| E18 | 문구 종류를 화면 행동(`trade_create_item`)으로 바꾼다 |
| E19 | `requireAuthAction("messenger_open")` 로 바꾼다 |
| E20·E21 | `requireAuthAction`(`store_favorite`·`address_save`)으로 바꾼다. 대기 행동이 생겨 로그인 뒤 찜·이동이 이어진다 |
| E22 | L3 유지(앱 밖 상황과 같다). 내용은 `AuthLoginBody` |
| E23 | 알림 종 → 소개 패널 화면, 모임 카드 → 공개(§6), 모임 만들기 → `requireAuthAction("moim_create")` |
| E24 | `/signup` 이동에 `next` 를 넘긴다 |
| E15·E17 | 외부·관리자 진입이므로 L3 를 유지한다 |
| E16 | 문구 종류를 `session_expired`(신규 「다시 로그인해 주세요」)로 바꾼다. 화면과 무관한 공통 문구다 |

### 5-3. 배달 — 「주소 설정이 필요합니다」 + 로그인 유도 (지시 3)

**비회원과 「회원·주소 없음」을 같은 화면 하나로 만든다.** 차이는 버튼뿐이다.

| 상태 | 제목 | 본문 | 버튼 → 결과 |
|---|---|---|---|
| 비회원 | **배달 주소 설정이 필요합니다** | 주소를 설정하면 우리 집으로 배달되는 매장을 볼 수 있어요. 로그인하고 주소를 설정해 주세요. | **로그인하고 주소 설정** → L1(이유: 「배달 주소를 설정하려면 로그인이 필요해요」) → 새 회원은 가입 3단계(마지막이 주소) → `/stores` 로 복귀. 기존 회원은 로그인 후 주소가 있으면 `/stores`, 없으면 아래 행 |
| 회원·주소 없음 | 배달 주소 설정이 필요합니다 | 주소를 설정하면 우리 집으로 배달되는 매장을 볼 수 있어요. | **주소 설정** → 기존 주소 관리(`buildDeliveryAddressesHrefFromPath`) |
| 한국 주소 | 지금과 같다 | 지금과 같다 | 지금과 같다 |

- **같은 패널을 쓰는 곳:** DIPICK 홈·업종·검색·매장 상세(`DeliveryViewerGatePanel`, 지금처럼). 홈 DIPICK 칸(`HomeStoresSection` — L3 이동을 없애고 같은 문구·버튼).
- **DIPICK 상단:** 주소 버튼은 E6, 주문 내역은 E7 대로 바꾼다. 장바구니는 지금처럼 열리고, 주문할 때 L1 이 뜬다.
- **API·데이터:** 바꾸지 않는다. 비회원은 지금처럼 빈 목록에 `login_required` 를 받는다. 매장 목록이 새로 비회원에게 나가지 않으므로 Supabase 요청은 늘지 않는다.
- **문구 키:** `auth_login_required_body_delivery_browse`, `store_delivery_address_required_*`, `home_stores_login_*` 를 위 문구로 맞추고, ko·en 을 동시에 바꾼다. 비회원 전용 버튼 키 1개를 새로 만든다.

## 6. 설계 — 비회원 둘러보기 범위 (지시 2)

| 화면 | 비회원 | 바뀜 |
|---|---|---|
| 홈 · 라운지 정보 공유(피드·글·댓글 목록) · 마켓(목록·상세) · 검색 | 본다 | 없음 |
| 모임: 목록·모임 소개 | 본다. 목록은 「전체 지역」 기본, 위치 선택 가능(저장 안 함) — 라운지·마켓 비회원 위치 계약(`dibay-marketplace-trade-guest-location-hard-lock.md`)과 같다. 모임 소개는 이미 비회원용 화면이 있다(`MoimDetailScreen.tsx:211-214` 비회원 → `MoimPublicView`, API `GET /api/moim/[id]` 는 로그인 없이 조회 — `guardMoimRead`) | 허용 목록에 `/moim`·`/moim/[id]` **정확히 두 경로만** 추가(글·일정·설정·관리 하위 경로는 회원 전용 유지). 목록 API: 비회원(`lguId` 없음)이면 지금은 빈 목록(`moim-queries.server.ts:192`) → 새 쿼리 값 `lgu`(위치 선택값, 없으면 「전체」 = 지역 조건 없이 정상 노출 모임 최근 활동순)를 비회원일 때만 받는다. `MoimTabHome` 의 초대 수 조회(`/api/moim/invites`, 로그인 필수)는 비회원이면 부르지 않는다 |
| 이벤트: 목록·상세 | 본다 | 허용 목록에 `/events`·`/events/[id]` 추가. API(`/api/platform-events`·`/[eventId]`)는 이미 인증 검사가 없다. 상세에 참여 기능이 없으므로 `event_join` 은 만들지 않는다 |
| DIPICK | 주소 설정 안내 패널 (§5-3) | 문구·버튼 |
| telRING · 주문 내역 · 알림 | 소개 패널: 기능 한 줄 설명 + 「로그인하고 시작하기」(L1). 하단 탭 유지 | 메신저는 기존 패널의 문구만 바꾼다. `/orders/activity`·`/notifications` 는 허용 목록에 넣는다. 단 지금 화면은 뜨자마자 회원 API 를 부른다(`MyNotificationsView` → `/api/me/notifications`, 주문 허브 → `/api/me/gift-certificates/wallet`·`/api/me/store-coupons`·`/api/me/stores`). 그래서 **page 최상단에서 비회원이면 패널만 그리고 회원 화면 부품은 아예 그리지 않는다** |
| MY | 로그인 카드(L2 → `AuthLoginBody`) + 로그인 없이 이용 메뉴 | 부품만 교체 |
| 행동(글쓰기·댓글·좋아요·저장·신고·차단·찜·채팅·모임 가입·이벤트 참여·담기·주문·주소 저장) | L1 + 행동별 이유 문구 | 문구가 틀린 곳 정정: 저장이 「좋아요」 문구(`CommunityDetail.tsx:310`), 매장 찜이 「거래 찜」 문구, 차단이 「신고」 문구 |

**신규 행동 종류(문구 ko·en):** `sign_in`, `session_expired`, `delivery_address`, `moim_join`, `moim_create`, `store_favorite`, `user_block`.

## 7. 단일 정의 파일 · 시험

- **`lib/auth/guest-access-contract.ts`** (신규) — 정의는 이 파일에만 둔다.
  - `GUEST_SURFACES`: 경로 → `public` | `intro_panel` | `login_page`. `isGuestPublicBrowsePath`(proxy)는 이 표에서 만든다.
  - `GUEST_ACTIONS`: 행동 종류 → 이유 문구 키. `RequireAuthActionType` 은 여기서 나온다.
  - 홈 메뉴 `guestAuthAction`, 하단 탭, DIPICK 상단 버튼이 이 표를 읽는다.
- **`components/auth/AuthLoginBody.tsx`** (신규) — L1·L2·L3 가 담는 유일한 로그인 내용.
  - 이메일 충돌 창은 부품 안에 두지 않는다. 앱 전체에 1개만 둔다. L1 은 닫혀 있어도 늘 떠 있어서, 부품마다 두면 MY 화면에서 두 번 뜬다(독립 감사 지적). 그 하나가 「아이디로 로그인」을 고르면 **L1 을 아이디 로그인이 펼쳐진 상태로 연다**. 이것으로 §2 의 MY 카드 결함도 고친다.
  - `AuthLoginPanel` 의 복사 로직은 삭제한다.
  - `AuthModal` 은 틀(덮개·✕·「나중에 하기」)만 남긴다.
  - `LoginPageClient` 는 틀 + `?reason=` 안내 + PC QR 만 남긴다.
- **CI 시험 (신규)**
  1. 홈 메뉴·하단 탭·라운지 상단 탭·DIPICK 상단 버튼의 모든 주소가 `public`·`intro_panel` 이거나 행동 종류가 붙어 있다. 아니면 실패한다.
  2. 모든 행동 종류에 ko·en 이유 문구가 있다.
  3. `components/`·`app/(main)/` 에서 `"/login"` 링크·이동을 쓰면 실패한다. `openLoginRequiredSheet` 를 `requireAuthAction` 밖에서 직접 불러도 실패한다. 예외는 허용 목록(L3 틀, E15·E17·E22, 인증 흐름 내부)뿐이다.
  4. `LoginProviderButtons` 를 렌더하는 곳은 `AuthLoginBody` 1곳뿐이다.

## 8. 구현 단계 (승인 후 · PR 1개 · 웹)

한 작업이므로 PR 1개, 병합 1회로 한다. 바꾼 뒤 화면이 깨진 채로 남는 단계는 없다.

| 순서 | 내용 | 영향 화면 |
|---|---|---|
| 1 | `AuthLoginBody` 추출 → L1·L2·L3 교체, 이유 한 줄·「나중에 하기」·L3 ✕ | 로그인 창, MY, /login |
| 2 | `guest-access-contract.ts` + proxy 허용 목록 교체(`/moim`·`/moim/[id]`·`/events`·`/events/[id]`·`/orders/activity`·`/notifications` 추가) | 서버 이동 전부 |
| 3 | 입구 E3~E24 를 §5-2 대로 | §3 의 파일들 |
| 4 | 배달 패널 단일화(§5-3), 홈 DIPICK 칸 | DIPICK, 홈 |
| 5 | 모임 비회원 목록(위치 기준), 소개 패널(telRING·주문·알림) | 모임, telRING, 주문, 알림 |
| 6 | 문구 정정 + 신규 키(ko·en), 죽은 코드 삭제(`isAuthRequiredPrivatePath`, `proxy.ts:243` 장바구니 헤더 분기, 쿠폰 카드 `loginHref`, 호출처 없는 행동 종류) | — |
| 7 | CI 시험 4개 | — |

- **로컬 검증:** `typecheck:build`, 관련 vitest, eslint, `check:i18n-quality`, `verify:routes`.
- **운영 실기:** Android 새 설치 상태 1대, 실행 2회 이내.
  - §1 의 8항목.
  - 입구 E3~E14 각각: 이유 문구, 「나중에 하기」 뒤 화면 유지.
  - 로그인 → 원래 화면 복귀.
  - 배달: 비회원 → 「로그인하고 주소 설정」 → 로그인 → 배달 목록.
  - 신규 가입 3단계는 새 계정이 필요하다 → Owner 확인 요청. iPhone 도 Owner 확인 요청.

## 9. 범위 밖 (기록만, 고치지 않음)
- 홈에서 다른 화면에 갔다 돌아오면 홈 팝업이 다시 뜬다(캡처 05).
- 한국어 화면인데 홈 팝업 문구가 영어다. 어드민 등록 이미지인지 확인이 필요하다.
- 매장 상세 API `/api/stores/[slug]` 는 비회원에게도 매장 정보를 준다(화면은 가림). 이 설계는 API 를 바꾸지 않는다.

## 10. 독립 감사 반영 기록 (2026-12-01)
설계서를 쓴 뒤 별도 감사 에이전트가 근거(파일:줄)를 코드와 하나씩 대조했다.
- **틀린 것 정정:** 문구 키 25→23개, 401 호출 파일 16→14개.
- **입구 정정:** E2 를 서버 이동(E2)과 화면 이동(E2′)으로 나눴다. E13 쿠폰 카드는 죽은 코드다. E14 내 주문은 L2 로 간다.
- **빠진 입구 E18~E24 추가.**
- **설계 위험 반영:** 알림·주문 화면은 비회원이면 패널만 그린다. 모임 목록 비회원 조회 값과 상세 공개 경로를 정했다. 초대 수 조회를 막는다. `event_join` 은 빼고 `moim_create` 를 넣는다. 대기 행동의 한계를 적었다. 시트 직접 열기를 금지한다. 충돌 창은 앱 전체 1개로 둔다.
- **작업자가 직접 다시 확인한 것:**
  - 복귀 주소 `/stores` 통과(`auth-route-classification.ts:8-22`·`:80-88`).
  - 가입 단계 이동에 복귀 주소가 붙음(`resolve-post-login-route.ts:79-80`).
  - 모임 상세의 비회원 화면·API(`MoimDetailScreen.tsx:211-214`, `api/moim/[moimId]/route.ts:16`).
- 배달 게이트 사용처 직접 확인: API 6개(`home-feed`·`browse`·`home-hero-banners`·`home-before-rest-banners`·`browse-top-banners`·`[slug]/menus`) + 검색(`search-delivery.ts`) + 매장 상세 계열 게이트(`store-detail-api-gate.ts`). 이 설계는 이 판정을 바꾸지 않는다.
- **확인하지 못한 것:** 새 계정 가입 3단계 뒤 `/stores` 복귀 실기(새 계정 필요).

## 11. 구현 기록 (Owner 「승인, 구현 진행」 2026-12-01)

설계와 같게 한 것은 다시 적지 않는다. **설계와 다르게 한 것·더 찾은 것만** 적는다.

| # | 내용 | 이유 |
|---|---|---|
| 1 | 로그인 처리부를 창 안 부품이 아니라 `useAuthLoginController`(로그인 창 본체·내정보 카드에서 부름)로 둠 | 로그인 창 내용은 닫히면 빠진다. 처리를 창 안에 두면 앱 안 SNS 로그인 도중 창이 닫힐 때 완료가 끊긴다. 화면 부품은 하나(`AuthLoginView`), 처리부는 하나(앱 안) + `/login` 고유 처리(PC QR·URL 안내·자동 복원 — 그대로) |
| 2 | 홈 telRING 칸 「로그인」 → 로그인 창(이유: 채팅) | 감사 표에 빠져 있었다(`HomeTelringRecent.tsx`, 로그인 전체 화면으로 감) |
| 3 | 라운지 글쓰기는 이미 「열기 전」 로그인 창이었다(`PhilifeWriteSheetContext.open`) — 고칠 것 없음 | 1차 조사 결과(「시트가 바로 열림」)가 틀렸다 |
| 4 | 거래 글쓰기: 비회원 확정이면 시트를 열기 전에 로그인 창(`TradeWriteSheetContext.open`) | 설계 §3-3 그대로. 회원·확인 중은 예전처럼 바로 연다 |
| 5 | DIPICK 주문 내역 아이콘은 그대로 `/orders/activity` 로 가고, 그 화면이 비회원에게 소개 패널 | §6 의 「주문 내역 = 소개 패널」과 같은 결과라 버튼 쪽 분기를 따로 두지 않음 |
| 6 | 서버가 401 을 준 뒤 여는 로그인 창(매장 찜)·비회원 푸시 누름은 `promptLoginAfterUnauthorized` | `requireAuthAction` 은 클라이언트 프로필로 판정하므로 서버 401(세션 끊김)을 못 잡는다. 화면 코드의 `openLoginRequiredSheet` 직접 호출은 0 (CI) |
| 7 | 행동 종류 추가: `order_history`·`notifications_open`·`points_open`·`post_view`·`support_inquiry` (§6 목록 외) | 각 입구의 이유 문구를 행동과 맞추기 위해(홈 포인트 메뉴·비공개 글·고객센터 문의·주문 내역·알림) |
| 8 | 호출처 없는 행동 종류는 `phone_verify` 만 삭제 | 나머지(`trade_buy`·`friend_chat`·`voice_call`·`video_call`·`order_chat`·`review_write`)는 프로필 조건표(`profile-requirements.ts`)가 쓰고 있어 지우면 그 표를 바꿔야 한다 — 범위 밖 |
| 9 | 비회원 모임 목록은 「전체 지역」만 (위치 고르기 화면 없음) | 위치 고르기는 시안에 없는 새 화면이라 넣지 않음. API 는 비회원이면 지역 조건 없이 조회 |
| 10 | 이유 문구는 기존 카탈로그 문장(「…로그인이 필요합니다.」)을 그대로 씀. 저장만 「글을 저장하려면 …」으로 고침 | 시안의 「…해요」 말투로 23개를 다시 쓰지 않음 |
| 11 | QR 친구 웹 화면(`/f/[token]`): 비회원도 메신저 화면으로 보냄(예전: 앱 안이면 자동으로 로그인 전체 화면) | 앱 안에서 QR 을 찍은 비회원에게 로그인 화면을 강제하던 경로. telRING 소개 패널 → 로그인 뒤 같은 주소 |
| 12 | 고객센터 「로그인」·「회원가입」 → 둘 다 로그인 창(이유: 문의), 로그인 뒤 같은 문의 창 복원은 그대로 | 가입과 로그인은 같은 화면(「처음이면 자동으로 가입됩니다」) |
| 13 | 화면이 비회원 기준으로 그려진 곳(초대 카드·비공개 글 안내·모임 소개·모임 글)의 로그인 버튼은 `requireLoginAndReload` — 로그인 뒤 같은 주소를 새로 연다 | 독립 재감사 「상」: 로그인 창으로 로그인해도 서버가 정한 비회원 화면이 그대로 남았다(예전엔 /login 갔다 돌아와 새로 그림) |
| 14 | 401 로 「로그인」 안내를 그린 화면(내 주문·사장님 주문·문의·선물권)은 `promptLoginAfterUnauthorized(…, { reloadAfterLogin: true })` | 독립 재감사 2차: 기기에 옛 프로필 캐시가 남으면 클라이언트 판정이 회원으로 보고 로그인 창 없이 같은 401 화면으로 돌아오는 경로. 서버 판정 우선으로 창을 열고, 로그인 뒤 같은 주소를 새로 연다 |
| 15 | 모임 받은 초대 조회는 회원 확인 뒤에만, 60초 재방문 규칙 유지 | 비회원 401 제거 · 회원 요청 수 불변 |

## 12. 운영 실기 (PR #762 운영 `5c9ab3f5e` · 배포 완료 16:29 PHT)

**작업자 잘못 (먼저):** §6 에 「모임 소개 API `GET /api/moim/[id]` 는 로그인 없이 조회(`guardMoimRead`)」라고 적었다. **틀렸다.** 최신 코드의 `guardMoimRead` 는 로그인 필수다(R5 B6 · Owner G-7 2026-11-14 「비로그인에게는 초대 화면만 공개」). 오래된 작업 폴더 코드를 보고 쓴 것이다. 그래서 #762 로 비회원이 모임을 누르면 「불러오지 못했어요」가 떴다(아래 #2).

조건: Xiaomi 8b37179f7d94, Android 1.2.9 (99), 앱 데이터 지운 비회원 새 설치 상태, 운영 SHA `5c9ab3f5e`, 16:32~16:35 PHT, 앱 실행 1회(오늘 합계 앱 2 + 운영 사이트 1 = 3/10, 예상 운영 Supabase 요청 ≈ 585건). 캡처 `guest-first-launch-device-2026-12-01/after-5c9ab3f5e/`.

| # | 항목 | 결과 | 판정 | 캡처 |
|---|---|---|---|---|
| 1 | 첫 화면 | OS 화면 → 홈 | PASS | 01·02 |
| 2 | 홈 「모임」 | 로그인 화면은 안 뜸. 모임 화면 「불러오지 못했어요」·카테고리 없음 (API 401 `auth_required` — 비회원 curl 확인) | **FAIL** | 05·12 |
| 3 | 홈 「이벤트」 | 이벤트 화면 열림(「진행 중인 이벤트가 없습니다」 — 운영 진행 중 이벤트 0, API 200 `items: []`) | PASS | 07 |
| 4 | DIPICK | 「배달 주소 설정이 필요합니다」 + 「로그인하고 주소 설정」 | PASS | 08 |
| 5 | 그 버튼 | 로그인 창 + 「배달 주소를 설정하려면 로그인이 필요합니다.」 + 「나중에 하기」 | PASS | 09 |
| 6 | 「나중에 하기」 | 같은 DIPICK 화면 그대로 | PASS | 10 |
| 7 | telRING 탭 | 소개 패널 「친구와 무료 통화·채팅」 + 「로그인하고 시작하기」, 하단 탭 유지 | PASS | 11 |
| 8 | 라운지 알림 종 | 알림 소개 패널, 설정 링크 없음 | PASS | 13 |
| 9 | 라운지 글쓰기 | 로그인 창 「글을 작성하려면 …」 | PASS | 15 |
| 10 | 글 상세 저장 · 댓글 · 공감 | 「글을 저장하려면 …」 · 「댓글을 작성하려면 …」 · 「좋아요를 누르려면 …」 | 저장·댓글 PASS · 공감 **문구 불일치**(버튼은 「공감」) | 18·19·20 |

NOT_PROVEN: 로그인 끝까지(비밀번호 입력 금지·새 계정 필요) · 로그인 뒤 원래 화면 복귀 · `/login` 닫기 · iPhone · 홈 「로그인」·telRING 칸·마켓 찜·채팅.

**정정 (이 문서 뒤 PR · Owner 「권장안으로 진행 … 끝까지 확인」 2026-12-01):**
- 권장안 = 설계 v3 그대로 **모임 목록·소개·공개 글 비회원 공개** (11-14 G-7·11-28 R5 B6 「초대 화면만」을 대체).
- 모임 읽기 API GET 6개 `allowGuest: true`: `/api/moim`(비회원 = 전체 지역) · `/api/moim/categories` · `/api/moim/[id]` · `/api/moim/[id]/posts` · `/api/moim/posts/[postId]` · `…/comments`. R5 B6 이전 상태로 되돌린 것이다.
- 보이는 범위(코드 확인): 로그인한 비멤버와 같다. 공개 글만 보이고(`getMoimPost` 827행 · `listMoimPosts` 779행 · `getMoimDetail` 고정·최근 글 `visibility = public`), 비멤버에게는 댓글을 주지 않으며(`found.access.role` 없으면 빈 목록), 게시판·초대·운영 메뉴도 주지 않는다. 그 밖 모임 API(초대·내 콘텐츠·멤버·일정·앨범·가입 신청·검색·일정 상세)는 계속 로그인 필수.
- 화면: `/moim` · `/moim/[id]` · `/moim/[id]/posts/[postId]` 공개. 모임 화면은 이미 로그아웃 방문자용 분기를 갖고 있다(R4 #15 — ⋮·검색·공유는 회원만, 하단 「로그인하고 가입」·댓글 자리 「로그인」 → 로그인 창 후 같은 주소 새로 열기). 만들기·받은 초대·내 콘텐츠는 회원만.
- 공감 이유 문구 = 「공감하려면 로그인이 필요합니다.」

## 13. 운영 실기 — 모임 정정 (PR #764 운영 `1be93cbe7` · 배포 완료 17:03 PHT)

조건: Xiaomi 8b37179f7d94, 1.2.9 (99), 앱 데이터 지운 비회원, 17:04~17:05 PHT, 앱 실행 1회(오늘 앱 3 + 운영 사이트 1 = 4/10, 예상 운영 Supabase ≈ 780건). 시험 중 화면 자동 회전으로 누름이 빗나가 회전을 잠시 세로 고정했다가 원래대로(자동 회전 켬) 되돌림. 캡처 `guest-first-launch-device-2026-12-01/after-1be93cbe7/`.

| # | 항목 | 결과 | 판정 |
|---|---|---|---|
| 1 | 라운지 「모임」 탭 | 「전체 지역 모임」 + 카테고리 탭 + 모임 카드(한록) | PASS |
| 2 | 모임 카드 → 모임 소개 | 사진·이름·멤버 수·소개·「공개된 글이 없어요」·「멤버 목록과 멤버 전용 글은 가입 후」·「로그인하고 가입하기」 | PASS |
| 3 | 「로그인하고 가입하기」 | 로그인 창 「모임에 가입하려면 로그인이 필요합니다.」 | PASS |
| 4 | 「모임 만들기」 | 로그인 창 「모임을 만들려면 로그인이 필요합니다.」 | PASS |
| 5 | 모임 찾기(⌕) | 「모임 찾기」 화면 열림(로그인 화면 아님). 비회원 검색 API `q=한록` 200 · 결과 1건 (curl) | PASS (기기 한글 입력은 adb 로 불가 — API 로 확인) |

NOT_PROVEN: 공개 글 상세(이 모임에 공개 글 0건) · 실제 로그인 뒤 같은 주소 복귀 · iPhone.

## 14. 모임 소개 가입 버튼 위치 (Owner 2026-12-01 「로그인후 가입 하기를 왜 공중에 띄우냐」 → 「소개 아래로 옮김」)

- 원인: 모임 소개(`MoimPublicView`)의 가입 버튼이 모임 화면 공용 하단 고정 줄(`MoimStickyFooter`, 2026-11-12 `41ecdba05`)에 있어 모임 사진 위에 떠 보였다. 이번 비회원 작업에서 만든 것은 아니지만 #764 실기 때 보고도 지적하지 않았다(작업자 잘못).
- 수정: 모임 소개 화면만 버튼을 하단 고정 줄에서 빼 이름·멤버 수·소개(`MoimHeadBlock`)·상태 안내 바로 아래 일반 칸으로. 「로그인하고 가입하기」·「가입하기」·「가입 신청 취소」 같은 자리. 로그인한 비멤버도 같은 화면.
- 바꾸지 않음: 글쓰기·댓글·일정·관리 등 다른 모임 화면의 하단 줄(입력 키보드 계약).

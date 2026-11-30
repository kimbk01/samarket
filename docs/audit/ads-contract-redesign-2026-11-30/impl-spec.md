# 광고 어드민 통합 — 구현 명세 (설계 v3 승인 2026-12-01)

승인된 설계: `docs/audit/ads-contract-redesign-2026-11-30/plan.html` (Owner 「권장안대로 승인」). 이 문서는 구현자용 요약이다. 설계와 다르면 설계가 우선한다.

## 0. 공통 규칙
- 브랜치 `feat/ads-admin-ssot` (작업 폴더 `/Users/bkkim/projects/samarket-lounge-ad`). 커밋·푸시·PR 은 통합 담당만 한다. 각 담당은 **자기 파일만** 고친다(아래 소유 표).
- AGENTS.md 전부 준수: 화면 문구는 i18n 키(ko·en 동시), 어드민 글자 크기 12/13/14/16/20 만, 날 `<button>` 금지(Admin 버튼 컴포넌트), 반경 `rounded-ui-rect`, `"use client"` 파일에서 서버 전용 모듈 import 금지, 운영 DB·운영 사이트·기기 사용 금지(코드만).
- 새 문구 파일: 어드민 화면 = `lib/i18n/catalog/ads-console-1201.ts`(C1·C2 공용, 키 접두 `ads_console_`), 제재 = `lib/i18n/catalog/ads-sanction-1201.ts`(D, 접두 `ads_sanction_`). 이미 messages.ts·message-key.ts 에 등록돼 있다. placeholder 키는 지워도 된다.
- 용어는 설계 3절 용어 사전만: 상태 = 초안·승인 대기·노출 예약·노출 중·일시중지·종료·반려·삭제됨 / 버튼 = 승인·반려·수정 요청·수정·노출 시작·일시중지·재개·종료·제재 종료·무료 연장·유료 연장·복사·삭제·되살리기 / 돈 = 차감·보류·보류 해제·환불·환급 / 광고주 구분 = 회원 광고·매장 광고·운영 광고 / 도메인 = 정보공유·마켓·DIPICK·앱 공통 / 종류 = 상위노출·피드 배너·DIPICK 배너·DIPICK 매장 홍보·팝업·당겨서 새로고침 광고·이벤트 배너·내정보 배너·인트로·홈 배너 / 종료 사유 = 운영 사유·광고주 사유·정책 위반·기간 만료.
- 돈 단위: 포인트(회원, `1,500P`) · Cash(매장, `₱1,500 Cash`) · Coin(매장, 광고 직접 결제 없음). 한국어 화면도 「Cash」「Coin」 (Owner D1). 표시는 `lib/currency/currency-display-contract.ts` 만.
- 검사는 각자 자기 파일에 대해 `npx tsc -p tsconfig.build.json --noEmit` 대신 `npm run typecheck:build` 1회, 관련 vitest, eslint. 전체 test:ci 는 통합 담당이 1회.

## 1. 광고 15종 (내부 키 → 저장 표)
| # | 종류 | 광고주 | 내부 | 표 |
|---|---|---|---|---|
| 1 | 상위노출(마켓) | 회원 | ledger kind `trade_promotion` | point_promotion_orders(domain trade) |
| 2 | 상위노출(정보공유) | 회원 | `community_promotion` | point_promotion_orders(domain community) |
| 3 | 피드 배너 회원 신청 | 회원 | `feed_member` | feed_ad_requests + feed_ad_campaigns |
| 4 | 피드 배너 운영 | 운영 | `feed_admin` | feed_ad_campaigns (source ADMIN_DIRECT) |
| 5 | 이벤트 배너(피드 자리) | 운영 | `feed_event` | feed_ad_campaigns + platform_promotion_distributions |
| 6 | DIPICK 배너 | 매장/운영 | `delivery_banner` | store_banner_ad_campaigns |
| 7 | DIPICK 매장 홍보 | 매장 | `delivery_sponsored` | store_paid_ad_campaigns |
| 8 | 팝업 운영 | 운영 | `popup_admin` | platform_popup_campaigns |
| 9 | 팝업 매장 신청 | 매장 | `popup_owner` | platform_popup_owner_requests |
| 10 | 당겨서 새로고침 광고 | 운영 | `ptr` | platform_popup_campaigns (presentation_type ptr_reveal) |
| 11 | 이벤트 배너(상단) | 운영 | `event_hero` | platform_promotion_distributions (banner/HERO) |
| 12 | 내정보 배너 | 운영 | `my_banner` | my_page_banners |
| 13 | 인트로 | 운영 | `intro` | launch_intro_creatives |
| 14 | 홈 배너 | 운영 | (원장 밖) | admin_settings key `home_layout` → banners[] |
| 15 | 옛 게시글 상단 고정 | — | post_ads (운영 0건) | 읽기 경로만 제거(노출 안 함) |

기존 원장: `lib/admin/ads-ledger/**`, SQL `admin_ads_ledger_page`(마이그레이션 20271130210000), 워크스페이스 `components/admin/advertising-workspace/**` / `AdminAdvertisingWorkspace.tsx`, 공통 조치 `app/api/admin/advertising-workspace/action/route.ts`, 삭제 `app/api/admin/ads/delete`·`undelete`.

## 2. 새 메뉴·주소 (C1 이 admin-menu.ts·route-access·ui-standard 등록을 모두 한다)
| 메뉴 | 주소 | 담당 |
|---|---|---|
| 광고 현황 | `/admin/advertising` | C1 |
| 전체 광고 | `/admin/advertising/ads` | C1 |
| 광고 상세 | `/admin/advertising/ads/[kind]/[id]` | C1 |
| 승인 대기 | `/admin/advertising/approvals` | C2 |
| 광고 등록 | `/admin/advertising/new` (+ `/admin/advertising/new/[kind]`) | C2 |
| 상품·가격 | `/admin/advertising/products` | C2 |
| 자리·순서 | `/admin/advertising/placements` | C2 |
| 제재 | `/admin/advertising/sanctions` | D |
| 결제·환불 내역 | `/admin/advertising/payments` | C2 |
| 충전 승인 | `/admin/advertising/charges` | C2 |
| 광고 이력 | `/admin/advertising/history` | C2 (기존 화면 정리) |

옛 주소(`/admin/advertising/boosts|applications|operations|banners|lounge-slots|direct/*`, `/admin/feed-ads`, `/admin/feed-ad-products`, `/admin/trade/promotions`, `/admin/community/promotions`, `/admin/platform-popup`(목록), `/admin/ptr-reveal-ads`(목록), `/admin/my/banners`(목록), `/admin/delivery-ads/manage`, `/admin/ad-applications`)는 새 화면으로 redirect(거름 쿼리 유지). 각 종류의 기존 **편집 상세** 화면은 남기되 광고 상세에서 「자세히 편집」으로 연다. 광고 아닌 메뉴(쿠폰 운영·상품권·기획 프로모션·OS 시작 화면·이벤트 알림·사장님 이벤트 신청)는 「플랫폼 운영」 메뉴로 옮긴다. 도메인 메뉴(LOUNGE·마켓·DIPICK)의 광고 항목은 새 화면 거른 링크 하나만.

## 3. 통합 읽기·조치 API (C1)
- `GET /api/admin/ads-console/list` — 15종 통합 행(원장 SQL 결과 + 홈 배너 TS 합침). 거름: advertiserClass(member/store/operator), domain, kind, status, currency, q.
- `GET /api/admin/ads-console/item?kind&id` — 상세 한 건: 광고주(구분·이름·결제 단위)·나오는 곳·그림·연결·기간·결제/환불 기록·노출 수·신고 수·이력·**가능한 버튼 목록(DB 상태 값으로 판정)**과 흐린 버튼 이유.
- `POST /api/admin/ads-console/action` — {kind,id,action,payload}. action ∈ approve·reject·request_changes·start·pause·resume·end·sanction_end·extend_free·extend_paid·copy·delete·undelete·preview_end. **기존 처리 함수만 부른다**(새 돈 계산 금지): 상위노출 `runTradePromotionAction`/`applyBoostLifecycle`, 피드 `runFeedAdAdminAction`·`approveFeedAdRequest`, 배달 `admin_delivery_ad_*`·`adminExtendDeliveryAdCampaign`, 팝업·PTR `transitionPlatformPopupCampaign`·`adminActOnPlatformPopupOwnerRequest`, 삭제 `admin_ad_delete`/`admin_ad_undelete`, 인트로·내정보·이벤트·홈 배너는 각 기존 API 함수. sanction_end 는 D 의 서버 함수를 부른다(`lib/ads/sanctions/sanction-end.ts` export `sanctionEndAd`).
- 버튼 판정 표는 `lib/admin/ads-console/action-matrix.ts` 하나(설계 5-1·5-2 표 그대로) + 시험.
- 운영 피드 배너 초안 → `start`(노출 시작) 지원: feed_ad_campaigns status draft → active/scheduled (상한 트리거 통과).
- 종료 사유 화면 값 4개 → 내부 fault: 운영 사유=`operator`, 광고주 사유=`member`(회원)/`owner`(매장), 정책 위반=`sanction_end`, 기간 만료=자동.

## 4. 노출 규칙 (A)
1. 피드 배너(정보공유·마켓 공통): 자리 수 = 올림(광고 수 ÷ 3), 한 자리 최대 3개, 같은 광고는 한 화면 한 자리에만, 남는 자리 그리지 않음, 0개면 자리 없음. 무작위 = `lib/ads/feed-ad-random-slots.ts`(이미 수정됨, 시험 포함). 마켓(`rotateFeedAdCampaignsForSlot` 경로, `components/home/HomeProductList.tsx`, `components/post/PostListByCategory.tsx`, `/api/feed-ads/active` 비풀 경로)도 같은 함수로.
2. 공개 후보 조회 `lib/ads/feed-ad-campaigns-db.ts:157-158` 의 priority 정렬·50개 자르기 제거(상한 합계만큼 전부).
3. 이벤트 피드 배너(`feed_event` — 배포 연결이 있는 캠페인)는 유료 피드 후보·상한에서 제외.
4. DIPICK 홈 중간(`StoresHomeBeforeRestBanner.tsx:73`)·업종 상단(`StoresBrowseTopBanner.tsx:68`): 판 개수(최대 3) 넘김(기존 배너 캐러셀 재사용).
5. 제 변경 되돌림(마켓만): `FeedAdBannerCarousel.tsx:208` headline 비면 광고주 이름(`s.headline || advertiserName`) 복원; 어드민 등록·수정 기간 검사(`app/api/admin/feed-ads/route.ts:85-90`, `lib/ads/update-feed-ad-campaign.ts:76-80`)는 **라운지(community)에만** 적용, 거래는 예전 동작.
6. 추천 탭 = 전체 탭과 같음(현행 유지).
7. 옛 post_ads 를 `/api/ads/active`(route.ts:62) 라운지 상단 고정에 합치는 경로 제거(운영 0건).
8. 어드민 피드 수정 화면의 우선순위 칸 제거(고객 화면 효과 없음).

## 5. 용어·통화 (B)
- `lib/currency/currency-display-contract.ts` cash ko 「캐시」→「Cash」, coin ko 「Coin」 유지, point 「포인트」. `scripts/verify-three-currency-product.mjs`·`verify-currency-ssot-hard-lock.mjs` 기대값 맞춤.
- 카탈로그 ko/en 값에서 금지 표기 교체(키 이름은 그대로): 비즈니스 캐시·비즈 캐시·매장 캐시·매장 Cash·Owner Cash·Business Cash(ko)·Store Cash→ 「Cash」(문맥상 「매장 Cash」가 꼭 필요하면 「Cash」로), 코인·판매 Coin·쿠폰 Coin·매장 Coin → 「Coin」, 회원 Point·커뮤니티 D-Point → 「포인트」, 한국어 화면의 「Point」 → 「포인트」. 광고 용어: 일시정지/일시 중지/정지/중지/노출 중지 → 「일시중지」, 거절(광고 맥락) → 「반려」, 강제 종료/노출 종료/광고 종료/상위노출 종료/팝업 종료 → 「종료」, 보상 연장 → 「무료 연장」, PTR 띠 → 「당겨서 새로고침 광고」, 마이 배너 → 「내정보 배너」, 게시물 상위 노출·포인트 상위노출·포인트 노출 신청 → 「상위노출」(고객 배지 `community_top_fix_badge` 「포인트 노출」은 유지), 피드 광고·배너 광고(피드 의미)·Feed Ads → 「피드 배너」, 히어로·인라인 배너·프로모션 배너(이벤트 의미) → 「이벤트 배너」 또는 DIPICK 맥락이면 「DIPICK 배너」, 검토 대기·심사중·승인대기 → 「승인 대기」.
- 「끌어올리기」「프리미엄 부스트」(광고 아님)는 그대로.
- 새 검사 `scripts/verify-ads-terms.mjs` + package.json `verify:ads-terms`: 카탈로그 ko 값에 금지 표기 0건(허용 목록 명시). `npm run check:i18n-quality` 통과 유지.
- 소유: `lib/i18n/catalog/*.ts`(단 ads-console-1201.ts·ads-sanction-1201.ts 제외), `lib/currency/**`, `scripts/verify-*currency*`, 새 스크립트, package.json scripts 한 줄. 카탈로그 키를 지우거나 이름 바꾸지 않는다(값만).

## 6. 제재·DB (D)
- 마이그레이션 `supabase/migrations/20271201120000_ads_sanctions_restrictions.sql` + 롤백 SQL(docs/audit/ads-contract-redesign-2026-11-30/rollback-ads-sanctions.sql). 함수 본문 ASCII 만.
  - 표 `ad_advertiser_restrictions`(id, subject_type member|store, subject_id uuid, starts_at, ends_at null=영구, reason_code, memo, created_by, created_at, lifted_at, lifted_by) RLS on, anon/authenticated 권한 없음.
  - 표 `ad_sanction_events`(광고 kind·id, reason_code, memo, admin, created_at, report_id null) — 제재 종료 기록.
  - 함수 `ad_advertiser_is_restricted(p_subject_type, p_subject_id) returns boolean`(service_role).
  - 사유 코드 5개: false_ad(허위 광고)·banned_category(금지 업종)·copyright(저작권)·report_accumulated(신고 누적)·other(기타). 기간 7·30일·영구.
- 서버 `lib/ads/sanctions/**`: restrict/lift/list, `sanctionEndAd({kind,id,admin,reasonCode,memo})` = 기존 종료 함수를 **환급 0 귀책**으로 부르고(상위노출 fault member, 피드 fault member, 배달 fault owner, 팝업 상태 ended) ad_sanction_events 기록 + 광고주 알림(기존 알림 함수 있으면 사용, 없으면 확인 못 함 보고).
- 구매 차단: `app/api/me/points/promotion-orders/route.ts`, `app/api/me/feed-ad-requests/route.ts`, 사장님 광고 제출(배너·매장 홍보·팝업 제출 writer) 진입에서 제한이면 403 `ad_restricted`(i18n 키).
- 매장 팝업 중간 종료 환급: 다른 Cash 광고와 같은 규칙(운영 사유만 남은 기간 비례 Cash 환급, 키 1회) RPC + 종료 경로 연결. 판매 게이트는 계속 false.
- 계정 정지 연동: 회원 정지(로그인 차단 상태) 또는 매장 비노출이 되면 그 광고주 노출 중 광고를 일시중지 — 가능한 가장 안전한 방법(정지 처리 서버 함수에서 호출)으로, 불가하면 이유 보고.
- 어드민 제재 화면 `app/admin/advertising/sanctions/page.tsx` + `components/admin/ads-console/sanctions/**` + API `app/api/admin/ads-console/sanctions/**`: 광고 제한 목록·등록·해제, 신고된 광고(reports target_type feed_ad → 광고 상세 링크), 제재 종료 기록.
- 소유: 위 파일 + 구매 API 3~4곳의 진입 검사 몇 줄 + ads-sanction-1201.ts.

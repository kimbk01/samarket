# 광고 정리·결함 설계안 (2026-11-30)

> Owner 지시(11-30): 「정리와 결함을 정확히 확인 하고, 끝까지 확인 해서 광고 부분을 정확한 결함의 설계안 이 필요한 부분이다, 다시 끝까지 확인 해서 설계안을 보고 해라」
> 짝 문서(감사): `ads-dashboard-live12-reaudit-2026-11-30.md`
>
> **확인 조건**
> - 코드: 운영 main `6c8a358a5` (11-30 17:56 PHT)
> - 운영 DB: 읽기 전용 조회, 11-30 18:30~19:30 PHT
> - 운영 화면·휴대폰: 보지 않음 → 화면 판정은 전부 확인 못 함
> - 작업 범위: 정리·코드 수정 **둘 다 하지 않음** (이 문서는 설계만)
> - 증거 표시: ✔ = 작업자가 이번에 코드 줄 또는 운영 DB 를 직접 다시 확인함

## 0. 지난 보고(같은 날) 정정 — 작업자 잘못

| # | 지난 보고 | 바로잡음 | 증거 |
|---|---|---|---|
| E1 | 12건은 「시스템 계정」이 등록 | 11111111… 은 **메인관리자 계정**이다 | ✔ 인트로 등록자·이벤트 등록자와 같은 id |
| E2 | 인트로 「디픽 배달 오픈 쿠폰」은 「진짜 **광고**」 | 앱 인트로이고 종류는 **이벤트**(`kind='event'`)다. 광고 원장은 인트로를 13종 중 하나로 센다(11-07 설계) → 원장에 나와야 하는 행인 것은 맞다 | ✔ `launch_intro_creatives` 행 `93009617…` status active · kind event · 11-30 16:16 ~ 02-28 PHT |
| E3 | 결함 15 「사장님 배너 화면 서버 원문 노출」 | **결함 아님.** 오류 코드는 `ownerAdErrorKey` 로 문구 키가 돼 표시된다. 언어 검사 기준선 1건은 검사기의 오탐으로 보인다 | ✔ `OwnerBannerCreateView.tsx:403,439,510,633` · `client-image-upload-prepare.ts:21` (코드 `file_too_large` 만) |

---

## 1. 정리 (운영 데이터 · Owner 승인 후 실행)

### 1-1. 대상 — ✔ 운영 원장 `admin_ads_ledger_page` 로 다시 조회 (전체 165행)

| 묶음 | 건수 | 원장 칸 | 내용 | 삭제 함수가 하는 일 (✔ `20271107210001_ads_admin_delete_soft_delete.sql:8-20`) |
|---|---|---|---|---|
| A. 샘플 매장 배너 | 12 | 노출 중 | 「샘플 광고 · ○○」, 메인관리자 10-28 등록, 결제 0 | **end_and_soft**: 기존 종료 함수(`admin_delivery_ad_end_with_refund`, 환급 0) + 삭제 표시 |
| B. 빈 「새 팝업 캠페인」 | 20 | 미완성 | 초안, 소재 0~1·기간 없음, 노출 이벤트 0. AdminNick 17건(09-03~09-21) · 메인관리자 3건(11-04·11-17) | 운영자 초안 + 이력 0 → **완전 삭제(hard)**. 소재가 있는 3건(`c3174e4e`·`32c9195e`·`f3231949`)도 이력 0 |
| C. QA 팝업 (이미 종료) | 8 | 미완성(분류 결함 D4) | QA-PROMO-FINAL/RERUN A~D, 09-20 | **soft** (삭제 표시) |
| D. QA 이벤트 배포 | 1 | 정지 | 「QA-ADS-1107V6-S-E」 `a2b4e0b0`, 기간·그림 없음 | **end_and_soft** (`enabled=false`·`disabled` + 삭제 표시) |
| 제외 | — | — | 인트로 「디픽 배달 오픈 쿠폰」(실제 운영 중) · 숨김 QA 마이 배너 2건(원장이 이미 삭제로 셈) · QA 이벤트 「QA-PROMOTION-FINAL」(광고가 아닌 이벤트 본문 → 범위 밖, 보고만) | 건드리지 않음 |

id 전체 목록은 실행 직전 같은 조회로 다시 뽑는다(그 사이 바뀐 행이 있으면 중단).

### 1-2. 실행 절차 (운영 시험 저장 규칙 8번)

1. 실행 시각을 먼저 알린다.
2. 대상 41행의 원천 표 행을 JSON 으로 백업한다(`docs/audit/ads-cleanup-backup-2026-11-30.json`).
   - 원천 표: `store_banner_ad_campaigns`, `platform_popup_campaigns`, 소재·표시 위치 표, `platform_promotion_distributions`
3. 건마다 `admin_ad_delete(p_kind, p_id, p_admin=<Owner 관리자 id>, p_reason='샘플·시험 광고 정리 (Owner 11-30)', p_fault=null, p_preview=true)` 로 미리보기를 돌린다.
   - 결과가 `mode`·`refund_amount=0` 이 아니면 그 건에서 멈춘다.
4. 미리보기와 같은 인자로 `p_preview=false` 를 실행한다.
   - 한 건씩 실행하고, 실패하면 즉시 중단한다.
   - 함수가 감사 기록 `ad.delete` 를 1행씩 남긴다.
5. 원장을 다시 조회한다. 기대값: 노출 중 0 · 미완성 0 · 정지 0 · 인트로 행은 그대로.
6. 백업과 열 단위로 대조해 보고한다.

**되돌리기**
- A·C·D 의 삭제 표시는 `admin_ad_undelete` 로 되돌릴 수 있다. 다만 **종료는 되돌릴 수 없다**.
- B 는 완전 삭제라 JSON 백업으로만 복구할 수 있다.

**고객 화면 영향** ✔
- 배너가 0개가 되면 그 칸은 숨겨진다. 대체 그림은 없다.
  - 근거: `StoresHomeHeroBanner.tsx:192-200` · `StoresBrowseTopBanner.tsx:68-71` · `StoresHomeBeforeRestBanner.tsx:73-80`
- 모집 모드에서는 홈이 이미 흐리게 막혀 있다. 그래서 실제로 바뀌는 곳은 업종 상단 8곳뿐이다.

---

## 2. 결함 설계 (코드 · DB)

### D1. 샘플 매장 광고가 「노출 중 광고」로 셈 — **FAIL**

- **증거** ✔
  - 운영 `admin_ads_ledger_rows` 정의에 `store_kind` 가 0회 나온다.
  - Owner 10-28 원문(「실제 광고와 샘플 광고 구분」·「통계 분리」)이 `delivery-handoff-2026-10-29.md:112,368-386` 에 있다.
- **설계**
  - 원장 함수의 배달 부분(`delivery` CTE)에서 `stores.store_kind` 를 읽어 `is_sample` 칸을 낸다.
  - `summary_counts`·`kind_counts`·`location_counts` 는 `is_sample=false` 인 행만 센다.
  - 목록에는 행을 그대로 두고 「샘플」 칩을 붙인다. 칩 문구 키는 기존 `store_insertion_sample_ad` 를 쓴다.
- **바뀌는 파일**
  - 새 마이그레이션(`admin_ads_ledger_rows`·`admin_ads_ledger_page` 교체)
  - `lib/admin/ads-ledger/ad-ledger-presentation.ts` (`parseAdsLedgerRow` 에 `isSample`)
  - `components/admin/ads/AdminAdsLedgerParts.tsx` (칩)
- **영향받는 호출처**
  - 대시보드 `ads.*` 6개 지표(`load-admin-dashboard-sources.ts:451-461`)
  - `/admin/advertising` 요약 카드·탭 개수
  - 자리 점유 카드(`computeAdsWorkspaceHeroOccupancy`)는 따로 계산하므로 바뀌지 않는다. 샘플이 실제 칸을 차지하는 것은 사실이라 점유에는 그대로 센다.
- **깨질 수 있는 것과 대책**
  - 원장 응답의 칸이 하나 늘어난다. 옛 클라이언트는 이 칸을 무시하므로 안전하다.
  - 개수와 목록 수가 달라진다. 목록 머리에 「샘플 n건 제외」를 표시해 둘을 맞춘다.

### D2. 지금 나가는 앱 인트로를 원장이 안 셈 — **FAIL**

- **증거** ✔
  - 운영 원장 `intro` CTE 는 옛 표 `launch_intro_publications` + `launch_intro_live` 만 읽는다.
  - 앱은 `launch_intro_creatives` 를 쓴다(`pool-server.ts:249-269`, 규칙 `pool.ts:215-227`).
  - 옛 표는 발행 안 됨 상태다(revision 34).
- **설계**
  - 원장 `intro` 를 `launch_intro_creatives` 로 바꾼다. 앱과 같은 규칙을 쓴다.
    - 정책 `launch_intro_pool_policy_v1.enabled`(행이 없으면 기본 켜짐 ✔ `pool.ts:66`) ∧ `status='active'` ∧ (끝 없음 또는 끝 > 지금) → 시작 ≤ 지금이면 노출 중, 시작 > 지금이면 예약
    - `paused` → 정지 · `ended` → 종료
  - 옛 게시본 행은 이력으로만 남긴다(`ended`).
  - 행 이동은 기존 `/admin/platform-promotion/intro` 로 한다(`ad-ledger-presentation.ts:197`).
  - 원장에서 인트로 「삭제」 버튼은 숨긴다. 이유: `admin_ad_delete('intro')` 는 옛 게시 해제(`launch_intro_set_state('unpublish')`)라 새 소재에 쓰면 엉뚱하게 동작한다.
- **바뀌는 파일**
  - 같은 마이그레이션
  - `project-family-rows.ts:925-940` (인트로 제목 = 소재 이름)
  - `AdminAdDeleteAction` 노출 조건
- **영향**
  - 대시보드 「노출 중」이 0 → 1이 된다(정리 후 기준).
  - 인트로 관리 화면과 숫자가 같아진다.

### D3. 대시보드 칸 이름이 「광고」뿐 — 뜻이 안 보임

- **증거** ✔
  - `registry.ts:807-816` (labelKo·shortKo 둘 다 「광고」)
  - `AdminDashboardPage.tsx:188-203`: 「노출 중」은 `title` 툴팁에만 있다.
- **설계**
  - 띠 칸 이름을 주 지표 이름과 같게 한다: 「노출 중 광고」, 좁은 화면은 「광고 노출」.
  - 보조 줄은 지금처럼 「승인 대기 n건」으로 둔다.
  - 문구는 카탈로그 키로 만든다(D5 와 같은 표).
- **영향**
  - 띠 칸은 이 1개만 바꾼다.
  - 다른 칸(MARKET·결제 등)도 같은 방식이지만 범위 밖이라 보고만 한다.

### D4. 같은 상태가 화면마다 다른 이름 — SSOT 위반

- **증거** ✔
  - 대시보드: 「노출 중 광고·광고 승인 대기·불완전·임시 광고」 (`registry.ts:573-635`)
  - 광고 화면 카드: 「노출 중·승인 대기·불완전/임시」 (`copy-admin-b4-ads.ts:144-146`)
  - 탭: 「현재 노출·확인중·보류」, 운영 모드는 「비노출」, 상위노출 모드 정지는 「제재 중」 (`AdminAdvertisingWorkspace.tsx:117-160`)
- **설계**
  - 상태 탭 → 문구 키 표를 `lib/admin/ads-exposure/ads-status-tab-copy.ts` 하나로 만든다. 이름은 카드 기준으로 통일한다.
    - pending=승인 대기 · live=노출 중 · waiting=노출 대기 · incomplete=미완성 · scheduled=예약 · paused=일시중지 · ended=종료 · rejected=반려 · deleted=삭제됨
  - 대시보드 지표 이름·카드·탭이 모두 이 키를 쓴다.
  - 예외: 상위노출 「제재 중」은 의미가 다른 상태(회원 제재)라 키를 따로 둔다.
  - 인라인 `{ko,en}`·언어 삼항을 없앤다. 그만큼 언어 검사 기준선 수치를 낮춘다.
- **바뀌는 파일**: `AdminAdvertisingWorkspace.tsx`, `registry.ts`(ads 6개), `lib/i18n/catalog/copy-admin-b4-ads.ts`, 새 파일 1개
- **영향**
  - 탭 id·주소 `?status=` 값은 그대로라 링크는 깨지지 않는다.
  - 문구 대조 시험(`admin-aro-ops-ux-002-b5-ads-control-plane.test.ts` 등)의 기대 문자열을 고친다.

### D5. 「홈 배너 3/5」 카드가 눌러도 반응 없음 — CTA

- **증거** ✔ `AdminAdvertisingWorkspace.tsx:1150-1176`: 버튼인데 `onClick` 이 상태 키 5개만 처리한다. 값도 제목·숫자에 3/5 가 두 번 나온다.
- **설계**
  - 누르면 기존 `/admin/advertising/placements`(광고 위치 관리)로 간다. 화면 링크는 `admin_ads_ad_placements` 키로 이미 있다.
  - 제목은 「홈 배너 자리」, 값은 「3/5」로 한 번만 쓴다.
- **영향**: 카드 1개만 바뀐다.

### D6. 종료된 팝업을 「미완성」으로 분류 — 원장 분류 결함

- **증거** ✔ 운영 `popup_cls`: 완성도 검사가 상태보다 먼저라서 `status='ended'` 인 QA 8건이 미완성이 된다. 목록 삭제 조건 `isPopupDraftDeletable`(`AdminPlatformPopupListPage.tsx:86-92`)은 draft·pending_review 만 허용한다.
- **설계**: `popup_cls` 맨 앞에 `p.st IN ('ended','archived')` → 완성도 'operating', ops 'ended' 를 둔다. D1·D2 와 같은 마이그레이션에 넣는다.
- **영향**: 미완성 개수에서 빠지고 종료로 옮겨진다. 정리(C)를 먼저 하면 지금 데이터에서 바뀌는 건 0건이다. 재발 방지용이다.

### D7. 「새 팝업」을 누를 때마다 빈 초안이 DB 에 쌓임

- **증거** ✔
  - `AdminPlatformPopupListPage.tsx:156-178`: 누르는 즉시 `POST /api/admin/platform-popup-campaigns` 로 행을 만든다.
  - 운영에 빈 초안 20건이 있다(마지막 11-17).
  - 같은 방식이 `AdminPtrRevealListPage.tsx:107-128` 에도 있다(지금 당김 광고 미완성은 0건).
  - 광고 화면 「팝업 등록」(`/admin/advertising/direct/popup` → `createAdminDirectPopupComplete`)은 저장할 때만 만든다. 만드는 길이 둘이다.
- **설계 (최소 변경)**
  - `POST /api/admin/platform-popup-campaigns` 에 `reuseBlankDraft: true` 를 받는다.
  - 같은 관리자가 만든 「빈 초안」이 있으면 새로 만들지 않고 그 id 를 돌려준다. 빈 초안 = draft · not_submitted · 소재 0 · 시작·끝 없음 · 노출 이벤트 0 · 이름이 기본값.
  - 목록 「새 팝업」과 당김 광고 「새로 만들기」가 이 값을 보낸다.
  - 결과적으로 관리자당 빈 초안은 최대 1건이 된다. 새 정기 작업은 만들지 않는다(요청 예산 영향 0).
- **바뀌는 파일**: `app/api/admin/platform-popup-campaigns/route.ts`, 위 화면 2곳
- **영향**: 편집 화면(`?new=1` 형태 고르기)은 그대로다. 이미 쓰던 빈 초안을 다시 열어도 형태 고르기부터 시작한다.

### D8. 모집 모드인데 홈 광고 자리를 판매 — **FAIL (11-26 SA-01 과 같은 종류)**

- **증거** ✔
  - 운영 `delivery_launch_settings.mode='recruiting'` (11-29 04:31 UTC)
  - 판매 중: 홈 상단 배너 7·15·30일 ₱350·650·1,100, 홈 매장 홍보 ₱120·220·390
  - 모집 중 홈 상단은 그리지 않는다(`StoresHomeHub.tsx:606-610`).
  - 홈 나머지(홈 중간 배너·매장 홍보 포함)는 흐림 · `inert` · `aria-hidden` 으로 눌리지 않는다(`:590,679-690`).
  - 판매 판정 `isOwnerSellableDeliveryAdPlacement`(`delivery-ad-owner-sellable.ts:16-29`)와 `evaluateStoresHomeFeedSellable` 에 모집 조건이 없다.
- **설계 (이미 승인된 11-26 X-6 「판매 = 노출 자리」 그대로)**
  - `delivery-ad-home-feed-sell-gate.ts` 에 `evaluateDeliveryHomeSurfacesSellable(sb)` 를 추가한다. 규칙: `readDeliveryLaunchSettings` 의 mode 가 recruiting 이면 false.
  - 홈 3자리(`STORES_HOME_HERO`·`STORES_HOME_INLINE_1`·`STORES_HOME_FEED`)의 판매 판정에 AND 로 넣는다. 조회 실패면 팔지 않는다(fail-closed, 기존 R-39 와 같음).
  - 같은 판정을 쓰는 곳 4곳을 함께 바꾼다:
    - 사장님 판매 목록 `app/api/me/delivery-ads/commercial/route.ts:179`
    - 제출 `…/[campaignId]/actions/route.ts`
    - 요금 안내 `lib/ads/ad-pricing-guide.ts:175`
    - 관리자 판매 설정 화면 `AdminDeliveryAdCommercialSettingsView.tsx` (「모집 중이라 판매 안 함」 표시)
  - 업종 상단·업종 홍보는 모집 판정이 없는 화면이다. 고객이 모집 중에 그 화면에 갈 수 있는지 확인하지 못했으므로 그대로 둔다(보고만).
- **영향**
  - 지금 사장님 배너는 0건이라 이미 산 광고는 없다.
  - 모집에서 영업으로 바뀌면 판정이 바로 다시 열린다. 모드 캐시 시간(`loadDeliveryLaunchSettingsCached`)만큼 늦을 수 있다.

### D9. 관리자 회원 배너 API 가 한국어 문장을 응답 — 다국어

- **증거** ✔
  - 서버가 `message: feedAdErrorMessageKo(...)` 를 보낸다: `app/api/admin/feed-ads/route.ts:94,103,145` · `[campaignId]/route.ts:52,61`
  - 화면이 그 `j.message` 를 먼저 쓴다(`AdminFeedAdEditPage.tsx:125,174`). 그래서 영어 관리자에게도 한국어가 나온다.
- **설계**
  - 서버는 `error` 코드만 보낸다(`message` 삭제).
  - 화면은 기존 `lib/ads/feed-ad-member-error-key.ts` 처럼 코드 → 문구 키 함수 `feedAdAdminErrorKey` 를 새로 만들어 쓴다.
  - `admin-feed-ad-lifecycle.ts:137-149` 의 `LIFECYCLE_KO` 도 같은 키 표로 옮긴다.
- **영향**
  - 이 API 를 부르는 곳은 관리자 회원 배너 화면 2곳뿐이다(✔ grep).
  - 언어 검사 기준선 수치를 낮춘다.

### 고치지 않고 보고만 하는 것

| # | 내용 | 이유 |
|---|---|---|
| R1 | 대시보드 「광고·운영」 탭의 「승인 대기」(원장)와 처리 대기 목록(운영 건·피드·팝업·파트너 4종)은 세는 기준이 다르다 (`registry.ts:1168-1179`) | 다른 개념(승인 대기 vs 처리할 일)이라 이름만 다르면 된다. D4 이름 통일 뒤 운영 값으로 다시 본다. 지금은 둘 다 0 |
| R2 | 쓰이지 않는 `AdminActionCenter.tsx` 가 또 다른 광고 숫자 정의를 갖고 있다 | 화면 영향 없음. 정리 작업은 범위 밖 |
| R3 | 샘플 노출을 버려도 노출 API 는 `ok:true` | 고객·운영 영향 없음 |
| R4 | 미완성 광고를 한 번에 지우는 기능이 없다 | 정리(1장)와 D7 뒤에는 쌓이지 않는다 |
| R5 | 사장님 배너 구매→심사→노출→종료가 운영에서 한 번도 끝까지 돈 적이 없다 | 코드 판정만 있음. 실기 지시 때 확인 |
| R6 | QA 이벤트 「QA-PROMOTION-FINAL-4c9d20e2」가 발행 상태로 남아 있다(기간 09-27 끝남) | 광고가 아닌 이벤트 본문. 앱 이벤트 목록에 보이는지는 확인 못 함 |
| R7 | 상위노출 코드 기본 가격(커뮤니티 10,000P)이 운영(250P)과 다르다 | 지금은 DB 값만 써서 영향 없음 |

---

## 3. 작업 묶음·순서

| 순서 | 묶음 | 내용 | 승인 |
|---|---|---|---|
| 1 | 데이터 정리 | 1장 41행 | 운영 DB 변경 → Owner 승인 |
| 2 | PR-1 (DB+원장) | D1·D2·D6 마이그레이션 + 원장 표시(샘플 칩·인트로 행·삭제 버튼 숨김) | 운영 DB 적용 → Owner 승인. PR 은 DB 적용 뒤 병합(자동 병합 예외) |
| 3 | PR-2 (어드민 화면) | D3·D4·D5·D7·D9 | 구현 승인 범위. 검증 후 자동 병합 |
| 4 | PR-3 (배달 판매) | D8 | 구현 승인 범위. 도메인이 달라 PR 분리 |

[배포 구분] 3개 PR 모두 **웹만** → 앱 재시작만 하면 된다. 네이티브 파일 변경 없음.

요청 예산
- D2 는 원장 조회 안에서 표 1개를 바꿔 읽는다. 호출 수 변화 0.
- D8 은 판매 목록·제출 때 설정 1행 조회가 늘어난다. 캐시 함수를 쓰면 0.

## 4. 검증 항목 (구현 후)

| 항목 | 방법 | 판정 기준 |
|---|---|---|
| 정리 결과 | 원장 다시 조회 + 백업 열 대조 | 노출 중(샘플 제외) 0 · 미완성 0 · 정지 0 · 인트로 1 |
| D1 | 시험: 샘플 매장 배너 1행 → summary 에 안 셈 | 실패 재현 시험(고치기 전 FAIL·고친 뒤 PASS) |
| D2 | 시험: creatives active 1행 → 원장 live 1 · 정책 꺼짐 → 0 | 앱 `selectLiveLaunchIntroPoolRows` 와 같은 결과 |
| D3·D4·D5 | 운영 어드민 화면을 Owner 계정·데스크톱으로 직접 보기 | 대시보드 칸·카드·탭 이름이 같음 · 카드 누르면 이동 |
| D6 | 시험: ended + not_submitted 팝업 → 종료 칸 | — |
| D7 | 시험: 빈 초안이 있을 때 새 팝업 → 같은 id | 운영에서 「새 팝업」 2번 → 행 1개 |
| D8 | 시험: 모집 모드 → 홈 3자리 판매 목록 제외·제출 거부 `home_ads_disabled` | 사장님 판매 목록 API 응답 직접 확인 |
| D9 | 영어 관리자로 잘못된 목적지 저장 → 영어 문구 | 화면 확인 |

실기 시험이 필요하면 운영 사이트를 여는 횟수를 시험 상한(10회)에 넣어 센다.

---

## 5. 구현 결과 (Owner 「설계안대로 진행」 2026-11-30)

| 항목 | 결과 | 증거 |
|---|---|---|
| 정리 1-2 ① 백업 | 완료 — 41행 + 소재 7 · 표시 위치 28 · 이벤트 배포 1 | `docs/audit/ads-cleanup-backup-2026-11-30.json` (taken_at 2026-11-30 10:12 UTC = 18:12 PHT) |
| 정리 1-2 ③④ 미리보기·실행 | 완료 — Owner 「너가 디비까지 모두 지워」 지시 후 18:38 PHT 실행 | 백업 41건 id 로만 실행(건마다 미리보기 → 환급 0 확인 → 실행, 실패 시 전체 되돌림). 결과: 샘플 배너 12건 종료+삭제 표시 · 빈 팝업 초안 20건 완전 삭제 · 종료 QA 팝업 8건 삭제 표시 · QA 이벤트 배포 1건 삭제 표시 · 감사 기록 `ad.delete` 41행. 원장 다시 조회: 노출 중 1(인트로) · 미완성 0 · 정지 0 · 종료 112 · 반려 5 |
| D1·D2·D6 운영 DB 적용 | 완료 (마이그레이션 `20271130210000`) | 적용 후 운영 원장 조회: 전체 탭 개수 = 노출 중 1(인트로) · 미완성 20(종료 QA 팝업 8건이 종료로 이동) · 정지 1 · 종료 120 · 반려 5 · 샘플 제외 19 |
| D1~D9 코드 | 구현 · 시험 26건(새 시험 17건) 통과 | `lib/ads/__tests__/ads-dashboard-live12-fix-2026-11-30.test.ts` |

설계와 다르게 한 것
- **PR 3개 → 1개**: 같은 지시·같은 광고 작업이라 운영 배포 1번으로 묶었다(작업 단위 병합 규정 · 「한 작업 = 배포 1번」).
- **D7 당김 광고(PTR)에는 적용 안 함**: 당김 광고는 만들 때 관리자가 이름을 직접 넣어 「손대지 않은 빈 초안」을 이름으로 가를 수 없다. 다시 쓰면 작업 중인 초안을 덮을 위험이 있다. 지금 당김 광고 미완성은 0건.
- **D9 범위**: 첫 커밋은 관리자 배너 API 2개와 화면 3곳. 남은 부분은 아래 §6 에서 마저 고침.
- **D8 제출 차단 위치**: 홈 상단 배너 제출은 배너 가지(요금 기록 직전)에서, 홈 매장 홍보는 기존 판정 함수(`evaluateStoresHomeFeedSellable`)에 모집 조건을 넣어 판매 목록·제출·요금 안내가 함께 따라간다.

## 6. 남은 결함 마저 고침 (Owner 「남은 결함 확인 못함은 없는 부분이다」 2026-11-30)

| # | 결함 (증거) | 수정 |
|---|---|---|
| R-1 | 피드 배너 정지·재개·종료 실패 코드(`not_active`·`not_paused`·`public_reason_too_long` 등)가 공용 오류표에 없어 「처리하지 못했습니다」만 보임 (`operator-labels.ts` 끝 일반 문구) | 광고 화면이 이 코드들을 `feedAdAdminErrorKey` 문구로 (`FEED_AD_ADMIN_LIFECYCLE_ERROR_CODES`) |
| R-2 | 승인 중 자리를 놓치면 「신청은 검토 중·보류 포인트 그대로」 안내(FB-P09)가 응답에서 빠져 안 보임 (`feed-ad-admin-actions.ts` 가 코드만 보냄) | 응답에 `holdKept` · 화면이 `admin_feed_err_capacity_hold_kept` 안내 |
| R-3 | 서버의 한국어 오류 문장(`LIFECYCLE_KO`·`FEED_AD_*_MESSAGE_KO`·`feedAdErrorMessageKo`) — 응답에 안 실리는 죽은 코드 | 삭제 (코드만 돌려줌) |
| R-4 | 배너 그림 업로드 거부 문구 2곳이 영어 관리자에게도 한국어 (`upload/route.ts:91,99` 언어 인자 없음) | `adminServerLanguage()` 로 |
| R-5 | 관리자 배너 API 3곳·업로드 1곳이 DB·저장소 원문 오류를 응답에 실음 | `load_failed`·`save_failed`·`upload_failed` 코드 (원문은 서버 기록만) |
| R-6 | 빈 팝업 초안 판정이 이름만 보고, 위치·우선순위를 저장한 초안도 다시 열 수 있음 | 한 번도 저장 안 한 초안(`updated_at` = `created_at`)만 |
| R-7 | 요금 안내가 배달 모집 설정을 두 번 읽음(Supabase 14회) | 한 번 읽어 두 판정에 넘김(12회) · 관리자 가격 화면도 한 번 |
| R-8 | 시험(QA) 이벤트 13건이 보관 안 됨 — 그중 「QA-PROMOTION-FINAL-4c9d20e2」는 발행 상태 | 관리자 「보관」과 같은 처리(비공개·보관 시각·감사 `platform_event.update` 13행) · 백업 `ads-qa-events-archive-backup-2026-11-30.json` |

| R-9 | 운영 광고 화면 확인 중 발견: 종료된 시험(QA) 샘플 배너 7건(11-03 「QA-ADS-1103-S5*」)이 남아 「샘플 광고 7건은 개수에서 뺐습니다」 안내 | 삭제 표시 7건(미리보기 환급 0 확인 · 백업 `ads-qa-sample-banners-backup-2026-11-30.json`) → 안내 사라짐 |
| R-10 | 재검토 발견: 새 오류 문구 분기가 광고 종류를 가리지 않아 매장 홍보·커뮤니티 홍보 실패에도 「배너」 문구 | 피드 배너일 때만 (`fam === "feed_banner"`) |
| R-11 | 재검토 발견(예전부터): 회원 배너 신청 상세가 오류 코드 원문(`not_found` 등)을 그대로 보임 | 표시 언어 문구 (`adminOperatorErrorMessage`) |

운영 화면 확인 (19:00~19:10 PHT · 운영 SHA 260554e(#739) · 메인관리자 계정 · 데스크톱 브라우저 창 폭 800px · 운영 사이트 열기 3회)
- `/admin` 상단 띠: 「노출 중 광고 (현재): 1건 · 승인 대기 광고 (현재): 0건」 — PASS
- `/admin/advertising` 요약 카드: 승인 대기 0 · 노출 중 1 · 노출 대기 0 · 미완성 0 · 예약 0 · 홈 배너 자리 0/5 · 샘플 제외 안내 없음(R-9 뒤) — PASS
- 상태 탭 이름: 전체·승인 대기·미완성·예약·노출 중·노출 대기·일시중지·종료·반려 = 요약 카드 이름과 같음 — PASS

결함 아님으로 닫은 것: 당김 광고 빈 초안(만들 때 이름을 직접 넣어 「빈 초안」이 없음 · 운영 미완성 0건).

# DIBAY GLOBAL POPUP AD — PRODUCT CONTRACT LOCK

> **대체됨 (2026-11-03 · 광고 감사 3단계 · Owner 「권장안대로 진행」)** — 현재 정본은 `docs/dibay-promotion-program-ssot-lock.md`(2026-09-20 Owner FINAL)와 아래 정정이다.
> - §4·§9 숨김: 하단 「오늘 하루 보지 않기」 줄 기본 없음, × 하나. 닫기·CTA 뒤 숨김 = 캠페인 「노출 빈도」(frequency_mode) 하나(하루 1회 = 캠페인 시간대 그날 끝). 어드민 「닫은 뒤 다시 안 보기」(suppression_mode) 입력은 제거(G-5, 저장값은 보존).
> - §6 연속 노출: × 로 닫았거나 CTA 로 이동한 캠페인은 같은 앱 실행(sessionStorage 수명) 동안 다시 띄우지 않는다. DB 숨김 행은 쓰지 않아 `close_only` 는 앱을 새로 켜면 다시 뜬다(G-6). 확인창·바텀시트가 열려 있으면 보류(G-8).
> - §6 우선순위: 영역 지정 > 전체 → **덜 본 팝업 → 우선순위** → 시작 시각 → id (2026-11-17 진입 감사 PO-5 · 예전 G-4 「우선순위 → 덜 본 것」 대체 — 숫자 높은 1개만 매번 나오던 문제).
> - 가로 화면: 표시(폭 480 제한) — 2026-11-17 진입 감사 PO-4 (예전 FD9 보류 대체). 휴대폰 가로(짧은 변 600px 미만)는 보류(2026-11-26 PP-C1).
> - **진입 대기열 (2026-11-17 진입 감사 4단계 PO-2 · Owner 「설계안대로 진행」)** — §6 「한 번에 1개」 대체: 조회가 **진입당 최대 N개**(어드민 「팝업 전체 설정」 1~3, 기본 2 · 배민 실측 중앙 → 하단 2개)를 순서대로 준다. 순서 = **필수(먼저 보이기) > 보통** → 위 우선순위. × 또는 자동 닫힘 뒤 같은 화면이면 다음 칸을 보이고, 마지막 칸이 닫힌 뒤에만 연속 노출 잠금. CTA 로 이동하면 남은 칸은 버린다. 전체 설정 끄기 = 조회 결과 0. 가로 화면 허용도 전체 설정.
> - **자동 닫힘 (PO-2)** — 캠페인별 3~60초(어드민 선택 5·10·15·30 · 기본 없음). 손대지 않으면 × 와 같은 닫기(세션 숨김 + 빈도 숨김), 분석 기록 suppress `meta.reason = "auto"`. 배민 중앙 팝업이 0터치로 약 10초 뒤 사라진 실측(3회)을 따름 — 배민 쪽 방식은 NOT_PROVEN.
> - **형태 추가 (PO-3)** — `coupon_card`(이 회원의 7일 안 만료 쿠폰 최대 3개 · 쿠폰함) · `artwork_full`(투명 PNG 그림 전체 + 어드민 색 버튼) · `list_sheet`(어드민이 고른 승인·노출 매장 최대 20 + 종료 24시간 안 남은 시간) · `tooltip`(홈 주소·알림 옆 말풍선, 배경·스크롤 잠금 없음, 자리가 없으면 그 실행 건너뜀). 목록·쿠폰 데이터가 비면 그 칸은 대기열에서 빠진다(빈 팝업 금지). 어드민 미리보기의 목록·쿠폰·말풍선은 **「예시」 표시를 단 예시 데이터**로 그린다(그 화면 안에서만, 저장·앱 전송 없음 · 코드 `AdminPlatformPopupPreview.tsx` v3 ④ — 2026-11-26 광고 감사 PP-C2 에서 문서를 코드에 맞춤).
> - **인트로 중 준비 (PO-6)** — 인트로가 도는 동안 조회·소재 내려받기를 미리 한다(노출 판정·기록은 인트로가 끝난 뒤 그대로). 미리 받은 결과는 30초 안 첫 조회 1회만.
> - §3 「전체」 = 홈·커뮤니티·거래·배달·내정보. 배달 오너·어드민은 직접 선택했을 때만(G-3). **홈(HOME `/`·`/home`) 추가 2026-11-09** — 홈 신설 전 `/`·`/home` 은 커뮤니티로 판정되어 「전체」에 들어 있었으므로 같은 동작을 유지한다(Owner 「구현 시작」, 홈 설계안 v11 · DB 허용값 마이그레이션 `20271109120100`).
> - §7 CTA: 거래 글·커뮤니티 글·매장·이벤트 대상의 존재·공개를 노출 전에 확인(G-7).
> - 광고 표기: 소재 위에 화면에 보이는 「광고」 표기(Apple 2.5.18) (G-12).
> - 「Implementation: BLOCKED」 표시는 과거 단계 표기이며 현재 구현이 위 정정대로 운영된다.

Document status: PRODUCT CONTRACT LOCKED  
Phase: CUT 0-C  
Implementation: BLOCKED  
Pixel contract: NOT LOCKED  
Date: 2026-09-02

## 0. Authority Status

| Field | Value |
|---|---|
| PRODUCT_CONTRACT_LOCKED | YES |
| SURFACE_CONTRACT_LOCKED | YES |
| SUPPRESSION_CONTRACT_LOCKED | YES |
| CTA_CONTRACT_LOCKED | YES |
| PRIORITY_CONTRACT_LOCKED | YES |
| COMMERCIAL_FLOW_LOCKED | YES |
| PIXEL_CONTRACT_LOCKED | NO |
| IMPLEMENTATION | BLOCKED |

This document is the product-authority lock for DIBAY Global Popup Advertising.

This CUT does not authorize implementation.

Hard out of scope:

- DB migrations
- API implementation
- React components
- CSS tokens
- geometry/pixel/ratio locks
- arbitrary Baemin 10-second runtime copying
- absorption of the cross-domain popup authority into Delivery-specific ad tables

## 1. Evidence Boundary

### CUT 0 / CUT 0-B preserved conclusions

#### E1 — Consumer runtime

BAEMIN CONSUMER RUNTIME = NOT_PROVEN

The connected Android device did not have Baemin installed during CUT 0. Exact current-app geometry, frequency, re-exposure, responsive behavior, safe-area behavior, and suppression behavior therefore remain unproven.

#### Public evidence

BAEMIN PUBLIC PRODUCT EVIDENCE = FOUND

Public Baemin advertising/product materials support the existence of a foreground/main-home promotional placement commonly described as 중문배너 / 메인 팝업 배너.

Public evidence supports, at graded levels:

- image-based creative
- landing URL / destination
- main-home foreground exposure
- dedicated close behavior
- promotional creative-first presentation
- a historical public claim of approximately 10-second exposure when not closed

The following remain NOT_PROVEN as current E1 runtime facts:

- exact CSS/runtime geometry
- exact width / max-width
- creative-to-popup ratio
- radius
- horizontal gutter
- backdrop opacity
- exact animation
- exact display delay
- Android back behavior
- dim-tap behavior
- swipe behavior
- TODAY suppression
- DURATION suppression
- CAMPAIGN suppression
- same-session re-exposure
- tab-return behavior
- restart/resume behavior
- tablet contract
- landscape contract
- safe-area exact behavior
- current 2026 behavior equivalence to older public descriptions

Therefore:

VISUAL_DIRECTION_READY = YES  
PIXEL_CONTRACT_READY = NO

No measured or guessed pixel values are authorized by this document.

## 2. Presentation Contract — LOCK

DIBAY Popup Advertising uses a:

**creative-first promotional surface**

The popup advertisement is not a generic application dialog.

### Required presentation rules

- Creative is the visual primary element.
- System chrome is minimal.
- Dismissal controls occupy a separate region below the creative.
- Popup advertising has its own presentation contract.
- DibayOverlayRoot or equivalent global overlay infrastructure may later be reused for portal/backdrop/accessibility behavior.
- Reusing generic overlay infrastructure does not make the popup ad a generic dialog.
- DIBAY green is an action/accent color only.
- The advertisement must not become a large green application card surrounding the creative.
- One production renderer must serve iOS, Android APK, and Tablet.
- Device parity means the same responsive contract, not identical raw pixels.

### Forbidden presentation patterns

The following are explicitly rejected:

- generic centered dialog
- title + body + oversized green CTA card
- feature-local popup
- route-local popup
- separate iOS / Android / Tablet ad renderers
- arbitrary BottomSheet classification without evidence
- visual duplication of Baemin logo, brand color, copy, or creative assets

Presentation class direction:

**lower/home-entry promotional interstitial class**

This does not assert that the implementation is a BottomSheet.

## 3. Surface Contract — LOCK

### Selectable campaign surfaces

Canonical surface values:

- GLOBAL
- HOME (2026-11-09 — 앱 홈 `/`·`/home`)
- COMMUNITY (어드민 이름 「정보 공유」 `/philife`·`/community`)
- MOIM (2026-12-01 — 모임 `/moim`, 정보 공유와 따로 고름)
- TRADE (어드민 이름 「마켓」)
- DELIVERY (어드민 이름 「DIPICK」)
- TELRING (2026-12-01 — telRING 목록 `/community-messenger` 만. 대화방·통화 화면은 MESSENGER·CALL 로 계속 제외)
- MYPAGE
- DELIVERY_OWNER (어드민 이름 「매장 어드민」) · ADMIN — 직접 골랐을 때만

### GLOBAL semantic

GLOBAL expands to the default consumer surfaces:

- HOME (2026-11-09)
- COMMUNITY
- MOIM (2026-12-01 — 예전에 COMMUNITY 로 판정되던 경로라 같은 동작 유지)
- TRADE
- DELIVERY
- MYPAGE

TELRING 은 GLOBAL 에 넣지 않는다(직접 골랐을 때만).

### 진입 (2026-12-01 Owner 「1회 1팝업」·「각각의 도메인 진입 시 해당 팝업」)

- 진입 = **이 앱 실행에서 그 영역에 처음 들어감**. 영역마다 진입당 최대 N개(어드민 진입 정책, 지금 1).
- 그 영역의 대기열이 끝나면(× · 버튼 이동 · 마지막 칸) 같은 앱 실행 동안 그 영역은 다시 조회하지 않는다. 다른 영역 첫 진입은 그 영역 팝업을 띄운다.
- × 뒤 다시 안 뜨는 기간 = 팝업별 노출 빈도(이번 실행 · 하루 · 한 번만).

Admin may also target non-GLOBAL combinations through explicit multi-select surfaces.

### Default excluded surfaces

The following are not advertising surfaces unless a future Owner-approved contract explicitly reopens them:

- MESSENGER (대화방·채팅 — telRING 목록은 2026-12-01 TELRING 으로 열림)
- CALL
- ADMIN
- OWNER_OPS
- PAYMENT
- ORDER_CRITICAL

### Future authority requirement

A central surface resolver is required later:

```text
resolveDibaySurface(path, context)
  → GLOBAL-compatible consumer surface
  → COMMUNITY
  → TRADE
  → DELIVERY
  → MYPAGE
  → excluded/unknown
```

Raw pathname strings must not become Admin campaign SSOT.

This document locks the product semantics only. It does not implement resolveDibaySurface.

## 4. Suppression Contract — LOCK

Popup dismissal and suppression are distinct product behaviors.

| Mode | Availability | Contract |
|---|---|---|
| CLOSE | Always | Ends only the current exposure |
| SESSION | Always | Prevents re-display during the current app session |
| TODAY | Default offered | Hides until the end of the campaign timezone's local calendar day |
| DURATION | Admin-selectable | Hides until canonical suppress_until |
| CAMPAIGN | Admin-selectable | Hides for the applicable campaign revision/lifetime |

### TODAY semantic

TODAY is not equal to 24 hours.

It is defined by the end of the campaign timezone's local calendar day.

### Timezone

Default product timezone:

**Asia/Manila**

A future schema may allow a per-campaign override.

### Authority model

Future implementation must preserve:

- Logged-in users: user-level suppression is canonical.
- Anonymous users: device/local fallback.
- Local cache may accelerate startup.
- Local cache must not become the sole canonical authority for logged-in suppression.

### Important classification

TODAY / DURATION / CAMPAIGN suppression is a DIBAY product requirement.

It must not be described as proven Baemin parity.

## 5. Auto-Dismiss Contract — LOCK

DIBAY Popup Ad v1 default:

**NO AUTO DISMISS**

Do not copy historical public Baemin claims of approximately 10-second exposure into DIBAY runtime.

The advertisement remains until the user:

- closes it,
- chooses a permitted suppression action, or
- activates its CTA.

Future autoDismissSeconds support requires a separate Owner-approved contract reopen and is outside v1.

No automatic countdown is authorized by this document.

## 6. Priority / Collision Contract — LOCK

Popup advertising is a low-priority commercial UI layer.

Critical app interactions always take precedence.

### Deferral precedence

Higher layers:

1. CALL
   - incoming call
   - active call
   - native call transition
2. PAYMENT / ORDER critical operations
   - payment
   - order submit
   - order confirmation
   - gift transfer
3. Application gates / critical UI
   - auth restore
   - permission onboarding
   - address gate
   - critical dialog
4. Eligible popup advertisement

A popup must not cover or compete with the higher-precedence states.

Future implementation must solve this through all relevant layers:

- resolver eligibility
- host deferral
- overlay priority

A z-index-only patch is insufficient.

### Popup-vs-popup resolution

When multiple popup campaigns are eligible:

1. Domain-targeted campaign wins over GLOBAL.
2. Higher campaign priority wins.
3. Earlier start_at wins.
4. Stable campaign identifier provides the final deterministic tie-break.

Resolver result:

- Exactly 0 or 1 winner

Immediate popup chaining after user dismissal is forbidden.

A session cooldown/storm guard is required in the future resolver contract.

## 7. CTA / Landing Contract — LOCK

### Supported interaction

- Whole creative tap is supported.
- Optional native CTA is supported.
- Native CTA must not break creative-first visual hierarchy.
- A large mandatory brand-green system CTA is forbidden.

### Landing preference

Preferred order:

1. Valid DIBAY internal deep link / canonical internal destination.
2. Approved external URL under explicit allow policy.

### Fail-closed requirement

If a landing target is:

- invalid
- deleted
- hidden
- expired
- unauthorized
- otherwise unavailable

the campaign must not create broken navigation.

Future resolver/CTA implementation must fail closed, for example by:

- excluding the campaign from eligibility, or
- rendering a deliberately non-navigating creative only where product policy explicitly allows it.

The implementation must not silently navigate to an unrelated fallback destination.

### Analytics contract

Future event contract:

- popup impression — only after actual on-screen render completion
- popup click
- popup dismiss
- popup suppress
- popup landing success
- popup landing failure

API eligibility response is not an impression.

## 8. Commercial / Approval Contract — LOCK

Commercial popup activation flow:

```text
OWNER REQUEST
  → ADMIN REVIEW
  → ADMIN APPROVAL
  → PLATFORM POPUP CAMPAIGN
  → SCHEDULED / ACTIVE
```

### Authority

- Admin is the final activation authority.
- Payment alone must never activate a popup campaign.
- An Owner cannot self-activate GLOBAL, COMMUNITY, TRADE, or MYPAGE popup exposure.

### Cross-domain ownership

The global popup authority must be a:

**Platform Popup Campaign SSOT**

It must not make the following Delivery-specific structures the global owner:

- store_banner_ad_campaigns
- delivery_ad_inventories

Existing Delivery advertising may later integrate with the Platform Popup Campaign through an approved commercial bridge/request flow, but Delivery tables must not become cross-domain popup SSOT.

## 9. Admin Product Contract — LOCK

The future Admin control center must own:

- campaign identity
- lifecycle/status
- Admin approval
- creative
- surface selection
- schedule
- priority
- suppression options
- CTA / landing
- preview
- reporting

### Preview authority

Admin preview must use the same production renderer as runtime.

A fake preview implementation with unrelated CSS/markup is forbidden.

Preview viewport classes may simulate supported device sizes, but must render the same production component and responsive contract.

## 10. Product Authority Diagram

```mermaid
flowchart TD
  Admin[AdminAuthority]
  Campaign[PlatformPopupCampaign]
  Creative[Creative]
  Surface[SurfacePolicy]
  Policy[SuppressionAndPriority]
  Resolver[PopupResolver]
  Host[GlobalPopupHost]
  Renderer[DibayPopupAd]
  Cta[CtaResolver]

  Admin --> Campaign
  Campaign --> Creative
  Campaign --> Surface
  Campaign --> Policy
  Surface --> Resolver
  Policy --> Resolver
  Resolver --> Host
  Host --> Renderer
  Renderer --> Cta
```

This is a product authority diagram, not an implementation declaration.

None of the future components/resolvers shown here are claimed to exist unless separately proven in implementation CUTs.

## 11. Geometry Contract — EXPLICITLY NOT LOCKED

The following values are intentionally not locked:

- popup width
- popup max-width
- popup height
- creative source aspect
- creative display aspect
- outer popup aspect
- horizontal gutter
- vertical offset
- lower-anchor offset
- radius
- backdrop opacity
- close-region height
- CTA hit dimensions
- phone max width
- tablet max width
- landscape behavior
- breakpoint thresholds
- safe-area numeric offsets

No developer is authorized to invent these values during implementation.

No arbitrary Tailwind width/radius/gap values may be promoted to SSOT before CUT 0-D.

## 12. Device Contract — PRODUCT ONLY

Future production implementation must use:

**ONE renderer / ONE responsive contract**

for:

- iOS phone
- Android APK
- Tablet

Required outcome:

- same creative hierarchy
- same presentation semantics
- same dismissal semantics
- same CTA semantics
- same safe-area intent
- no clipping
- no overflow
- no tablet over-scaling
- no fixed-phone-pixel assumption

This does not authorize any numeric device token.

**Orientation (D-3 · Owner 2026-11-04):** 가로 화면 처리는 기기 SSOT 를 따른다 —
`docs/dibay-device-fd3-orientation-enforcement-hard-lock.md` 의 `GlobalPopupHost` landscape deny 행(**FD9**).
휴대폰은 세로 고정이라 해당 없고, 태블릿(TABLET_ANDROID)이 가로일 때 팝업을 보류했다가 세로로 돌아오면 다시 판단한다. 이 문서는 그 규칙을 따로 정하지 않는다.

## 13. Current Architecture Facts Preserved

The previous architecture audit remains accepted.

Preserved facts:

- DIBAY currently has no Global Popup Ad authority.
- Delivery Ads and Feed Ads are separate authorities.
- Generic DibayOverlayRoot infrastructure exists.
- Popup suppression SSOT does not currently exist.
- GlobalPopupHost does not currently exist.
- resolveDibaySurface does not currently exist.
- resolvePopupAd does not currently exist.
- Incoming-call and generic dialog stacking have an identified collision risk.
- Route-local popup implementations are not acceptable.
- Delivery-specific tables must not be promoted into global popup ownership merely for implementation convenience.

These facts must not trigger a broad re-audit unless new contradictory evidence appears.

## 14. Implementation Gate

Implementation remains blocked.

Before implementation, CUT 0-D must provide enough measured evidence to lock the geometry contract.

Required next-phase evidence includes, where obtainable:

- recent Baemin/public or actual-runtime popup visual evidence
- popup/creative/dismiss-region proportional measurements
- phone geometry evidence
- creative aspect verification
- responsive behavior evidence
- Tablet evidence where possible
- landscape behavior where possible
- safe-area behavior where possible

Evidence may be graded.

Public mockup measurements must be labelled:

**PUBLIC_MOCKUP_MEASURED**

They must not be presented as runtime CSS measurements.

Actual installed-app measurements must be labelled separately as runtime evidence.

## 15. Hard Prohibitions Until CUT 0-D

Until Pixel Contract is explicitly locked:

```text
NO MIGRATION
NO API
NO POPUP COMPONENT
NO CSS TOKEN
NO RANDOM MAX-WIDTH
NO RANDOM ASPECT
NO RANDOM RADIUS
NO HARDCODED 24H
NO BAEMIN 10S COPY
NO ROUTE-LOCAL POPUP
NO DEVICE-SPECIFIC DUPLICATE RENDERER
NO DELIVERY TABLE ABSORPTION
NO FAKE TABLET PARITY
NO FAKE PASS
```

## 16. Final Lock Matrix

| Field | Value |
|---|---|
| PRODUCT_CONTRACT_LOCKED | YES |
| SURFACE_CONTRACT_LOCKED | YES |
| SUPPRESSION_CONTRACT_LOCKED | YES |
| CTA_CONTRACT_LOCKED | YES |
| PRIORITY_CONTRACT_LOCKED | YES |
| COMMERCIAL_FLOW_LOCKED | YES |
| PRESENTATION_CONTRACT_LOCKED | YES |
| AUTO_DISMISS_CONTRACT_LOCKED | YES — NO AUTO DISMISS v1 |
| ADMIN_AUTHORITY_LOCKED | YES |
| PIXEL_CONTRACT_LOCKED | NO |
| IMPLEMENTATION | BLOCKED |

### Next authorized CUT

**CUT 0-D — MEASURED GEOMETRY LOCK**

Only after CUT 0-D is accepted may implementation CUTs begin.

### Owner Principle

The success condition is not:

“A popup appears.”

The success condition is:

A DIBAY-native, creative-first promotional popup system whose campaign, surface, approval, suppression, priority, landing, preview, analytics, device behavior, and critical-UI deferral are governed by one coherent authority — without inventing geometry before evidence exists.

Until measured geometry is locked:

**PRODUCT LOCKED. PIXELS UNLOCKED. IMPLEMENTATION BLOCKED.**

## 매장(사장님) 유료 팝업 판매 — 꺼짐 유지 메모 (광고 감사 D-17·PP-04 · 2026-11-27)

- 매장 유료 팝업은 **신규 판매 꺼짐**(`lib/platform-popup/owner-popup-new-sales-gate.ts` `OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED = false`) — 광고 요금 안내에도 넣지 않는다.
- 꺼짐 동안: 신청·초안 수정·소재 업로드·제출은 서버가 거절(취소만 허용), 어드민 「수정 요청」은 409 — 결제된 신청은 반려(환불)로만 끝낸다.
- **다시 팔려면 먼저**: 매장 팝업 가격·기간을 어드민에서 정하는 가격 화면(다른 매장 광고와 같은 상품·패키지 표·동시 저장 보호)을 만든다. 가격 화면 없이 판매를 켜지 않는다.

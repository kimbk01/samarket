# DIBAY Feed Banner Product HARD LOCK

**Status:** FEED BANNER PRODUCT HARD LOCK  
**Locked at:** 2026-08-10 (product contract reopen close)  
**Prior LOCK:** 2026-08-09 (`e04be170d`) — superseded by this document for slot/selection/surface/creative  
**Product verdict:** `PRODUCT CONTRACT CHANGE RUNTIME: PASS` / `FIRST BREAK: NONE`  
**Companion rule:** `.cursor/rules/dibay-feed-banner-product-hard-lock.mdc`  
**Master contract:** `docs/dibay-paid-exposure-feed-ad-master-contract.md`  
**Runtime evidence:** `.qa-logs/feed-banner-runtime-evidence-20260810/REPORT.json` · `R6-FINAL.json`

This document freezes Feed Banner **product decisions / surface / cadence / selector / member limit / creatives / financial authority / sanitation / native boundary**.  
It does **not** claim Analytics, Notification, Legacy cleanup, or Native Cap changes.

---

## 0. Program status at LOCK

| Stage | Status |
|---|---|
| Phase 1 financial (HOLD/CAPTURE/RELEASE/idempotency) | **CLOSED / PASS** — unchanged |
| Phase 2 member hub + admin detail/replace + cancel | **CLOSED / PASS** — unchanged |
| Phase 3 eligibility + renewal + geometry card-rhythm | **KEEP** |
| Product contract reopen (surface / 6–10 cadence / multi-advertiser / 1–3 creatives / anti-repeat) | **RUNTIME PASS** |
| HARD LOCK | **THIS DOCUMENT** |

### Product PASS scope (what YES means)

Verified (unit + local runtime evidence 2026-08-10; **surface/cadence/slot-items reopen 2026-08-10 SSOT connect**):

- **Community surface:** ALL (latest|popular) → `COMMUNITY_HOME`; TOPIC → `COMMUNITY_TOPIC:<slug>`; LOCAL → no Feed Banner
- **ALL candidate pool:** (2026-11-30) 라운지 전체 배너(`COMMUNITY_HOME`)만 → 공정한 무작위 배분
- **TOPIC candidate pool:** (2026-11-30) matching `COMMUNITY_TOPIC` + 라운지 전체 배너 (no cross-topic)
- Surface SSOT: `resolveCommunityFeedSurface` shared by chips / URL / posts / banner / `/api/feed-ads/active`
- Cadence: gaps ∈ **[4,6]** deterministic (`FeedAdSlotPolicy`); rerender/pagination stable; DB pagination has no ad rows
- Slot items: up to **3 distinct campaigns** per slot (`selectCampaignsForPlacement`); creative 1–3 remains per-campaign metadata
- Multi-advertiser: stable hash selector + anti-repeat when `eligible.length > 1`
- One member = one current banner: pending/active → second POST **409** / HOLD **0**; terminal → new create + HOLD **1**
- Empty pool → component **null** (no reserved blank height)
- Financial SSOT unchanged: HOLD / CAPTURE / RELEASE / renew spend
- Creative URL sanitation KEEP; Native **ZERO**

### Intentional residual (NOT product FAIL / not this LOCK)

| Residual | Status |
|---|---|
| Legacy cleanup | Deferred |
| Analytics / Notification | Owner 결정 O-4 (2026-11-03) **구현**: 노출(화면 50% 이상 1초)·클릭 → `POST /api/feed-ads/events` → DB 함수 `record_feed_ad_event` (표 `feed_ad_events`, 중복 방지 키 = 캠페인+소재+**보는 사람(회원 id · 비로그인은 IP 해시)+자리 0**+1시간, 서버가 만든다(2026-11-04 정정 FB-X03 · RA F-01 구현이 정본 — 앱이 보낸 세션·자리 값은 믿지 않는다) · 새 행일 때만 `impression_count`·`click_count` +1 · 노출 중 캠페인·소속 소재만) · 어드민 피드 배너 목록·회원 신청 상세에 숫자 · 선택 방식(공정 회전) 그대로 · 알림은 Deferred |
| Native / Capacitor / Auth / Push | **ZERO CHANGE** |
| Local nav banner | **No** — Local does not sell / does not inherit HOME banner |

---

## 1. Locked product decisions (KEEP)

| Concern | Decision |
|---|---|
| Community surface | **2026-11-30 잠금 재개 (Owner 「권장안대로 승인」)**: 전체(latest\|popular)·**추천** → `COMMUNITY_HOME` = **라운지 전체 배너만**. TOPIC → `COMMUNITY_TOPIC:<slug>` = **그 주제 배너 + 라운지 전체 배너**(한 줄로 함께 무작위). **LOCAL → no Feed Banner**. 설계 `docs/audit/lounge-pawn-banner-2026-11-30/slot-contract-design.html` §3 |
| ALL candidate pool | 라운지 전체 배너(COMMUNITY_HOME)만 (2026-11-30 — 예전 「HOME + 모든 TOPIC」 대체) |
| TOPIC candidate pool | 같은 주제 TOPIC + 라운지 전체 배너(COMMUNITY_HOME) (2026-11-30) |
| Surface authority | `lib/community/resolve-community-feed-surface.ts` |
| Cadence | Gaps **4–6** content between ad slots — `lib/ads/feed-ad-slot-policy.ts`. No `Math.random()`. **거래 격자(2026-11-04 정정 · D-23 · FB-C07):** 광고는 2칸 전체 한 줄이라 「앞 광고 뒤 글 **4~6개 이후, 줄이 끝나는 첫 자리**」에 넣는다(`lib/trade/marketplace/plan-trade-grid-feed-ads.ts` · 글이 줄을 끝낸 자리만 — 끼운 샘플 카드(1칸)가 홀짝을 바꾸면 광고 사이 글이 gap 보다 많아질 수 있다. 시험 `plan-trade-grid-feed-ads-sample-table.test.ts`). 커뮤니티 1열 피드는 4~6 그대로. |
| Session seed | `feedSessionId` via `lib/ads/feed-ad-session.ts` (sessionStorage per surfaceKey; not remount-minted) |
| Selector | **정보공유·마켓 공통 (v4 · 2026-12-01 코드 기준)**: 화면 세션 무작위 섞기 `feedAdRandomSlotAt`(`selectCampaignsForPlacement` 비풀 경로도 같은 함수) — **시간 단위(hour bucket) 섞기 없음**. 옛 기록: 거래 Stable hash + hour bucket + anti-repeat (대체됨). **라운지 (2026-11-30)**: 공정한 무작위 — 화면 세션 씨앗(앱 열기·당겨 새로고침마다 새로)으로 그 화면 광고 전부를 고르게 섞고 3개씩 자리 1·2·3…에 배분, 한 바퀴 겹침 없음, 순서·우선순위 저장 없음 — `lib/ads/feed-ad-random-slots.ts`. 공정성 = 어드민 「라운지 배너 자리」 노출 몫 ±30% 경고. |
| Multi-advertiser | Slot may show up to **3 distinct campaigns** L→R |
| Member limit | One **current** campaign per member — `findCurrentFeedAdBanner` / `isFeedAdDisplayStatusBlockingNewCreate` |
| Creatives | 1 request → 1 campaign. **마켓**: 그림 1~3장(광고가 1개뿐이면 그 광고 그림을 넘김). **정보공유**: 광고 1개 = 그림 1장(2:1 필수) + 넓은 화면용 1장(선택) — 여러 장을 보내면 「1장만」으로 막는다(v4 7-12). Slot items ≠ creative slides. |
| Empty pool | `null` / height 0 |
| Destination | **목적지 필수**(2026-11-04 계약 변경 C-1 · DS-3): 「목적지 없음」은 저장·승인에서 거부하고, 노출 단계에서도 뺀다. 매장 목적지는 slug 로 저장한다(DS-2). 노출 때 대상(삭제·숨김 글 · 비공개 매장 · 끝난 이벤트)을 확인해, **배너는 그대로 내보내고 연결만 끊는다(그림만 · 누름 없음)** — 배너는 연결된 글 상태와 상관없다(Owner 2026-12-01, 옛 DS-4 「뺀다」 폐기). 글 숨김에 따라 빠지는 것은 상위노출 규칙이다. **DS-3 예외: 라운지 피드 배너는 연결 없음 허용 (Owner 2026-12-01)** — 라운지(`domain = community`)만 「연결 없음 (그림만)」(`destination_type = none`, id·주소 빈 값)을 저장·승인·노출한다. 링크·누름 기록 없음 · 「광고」 표시·노출 기록은 그대로. 마켓은 목적지 필수 그대로. DB 검사식 `20271201140000_ads_console_gaps.sql`. |
| Advertiser name | 「광고」 옆 광고주 이름 = 표시 함수 `feedAdAdvertiserDisplayName` 하나(거래·커뮤니티 같음 · D-24). 이름이 비었거나 「Untitled」면 「광고」만. 회원 광고는 보는 시점의 닉네임(FB-C17). |
| Geometry | **v4 (2026-12-01)**: 정보공유 그림 = **2:1 1장 필수**(1200×600 이상) + 넓은 화면용 3.6:1 **선택**. 넓은 칸(폭÷높이 > 2.75)은 따로 올린 그림이 없으면 2:1 그림의 「넓은 화면 안전 띠」(3.6:1 · 높이 약 55% · 위/가운데/아래, 저장 칸 `image_wide_anchor` · 기본 가운데)를 화면에서 잘라 쓴다(`lib/ads/feed-ad-community-card.ts` `feedAdSafeBandBox`) — 아래 「그림 2종」 문장은 이 줄로 대체. **거래(마켓)**: 3:1 가로 띠, 콘텐츠 열 폭(max 768px), cover (`lib/ads/feed-ad-geometry.ts`) — 2칸 전체 한 줄(v5). **라운지(커뮤니티) — 2026-11-30 잠금 재개(Owner 「설계대로 구현」)**: 배너 = **글 카드 1칸**(같은 격자 칸 · 겉 크기 165/173/181 · 모서리·테두리 같음), 그림 **2종**(모바일형 2:1 1200×600 · 와이드형 3.6:1 2000×556, 최소 1600×444) — 칸 폭÷높이 2.75 초과면 와이드형. 단일 정의 `lib/ads/feed-ad-community-card.ts` · 설계 `docs/audit/lounge-pawn-banner-2026-11-30/report.html`. **라운지 광고 1개 = 그림 1장**(2026-11-30 Owner) · 한 자리 = 서로 다른 광고 최대 3개 넘김(그대로) · 라운지 카드에는 신고 버튼 없음(Owner 「신고 부분은 빼줘」). 옛 「Card-rhythm 72~88/100 고정」은 대체됨. |
| Financial | HOLD → CAPTURE on approve; RELEASE on reject/cancel; renew = ledger spend |
| Carousel (2026-11-04 · CX-14) | 자동 넘김 4초(`FEED_AD_SLIDE_INTERVAL_MS`) 유지 + **손으로 넘기기** — 가로 40px 이상 밀면 다음/이전(배달 히어로 `StoresHomeHeroBanner` 와 같은 방식 · `FEED_AD_SWIPE_THRESHOLD_PX`). 자동 넘김은 화면 안(35%)·앱 앞·동작 줄이기 꺼짐일 때만. 노출 기록 규칙(O-4: 지금 슬라이드 50% · 1초)은 그대로. |
| Refetch (2026-11-04 · FA-6) | 공개 응답 `validUntil` = 지금 노출 중 캠페인의 가장 빠른 종료 시각 **과** 아직 시작 전인 active 캠페인의 가장 빠른 시작 시각 중 이른 것(`feedAdPublicValidUntil` · `loadNextFeedAdCampaignStartAt`, 같은 도메인 기준). 열린 화면은 그 시각에 다시 부른다 — 예약 캠페인이 시작 시각에 바로 나온다. |
| Upload geometry (2026-11-04 · FA-3) | 관리자·회원 업로드 모두 **3:1(허용 오차 8%) · 최소 1200×400** 서버 검사(`lib/ads/feed-ad-upload-geometry.ts` · 배달 배너와 같은 판정·문구 함수). 회원 화면 사전 검사도 같은 함수 — 「권장보다 작음」 경고는 거부로 바뀜. **2026-11-30**: 라운지 배너는 업로드 form `creativeKind`(mobile 2:1 · wide 3.6:1)로 종류별 검사, 2종 모두 필수(등록·수정·회원 신청·승인·이벤트 배포 같은 함수 `feedAdCommunitySlidesPairError`). |
| Sanitation | Production-reachable HTTPS creatives only |
| Native | **ZERO CHANGE** |

### Product boundary (do not merge)

- **A** Post promotion (`point_promotion_orders`) — not banner work  
- **B** Feed Banner (`feed_ad_requests` / creatives / campaigns / holds) — this LOCK  
- **C** Admin Direct (`source=ADMIN_DIRECT`) — keep separate from member paid requests  

---

## 2. Authority LOCK (SSOT)

| Concern | Owner (final) | Forbidden without reopen |
|---|---|---|
| Community surface | `resolveCommunityFeedSurface` + feed `category` state | Banner from URL-only while posts use divergent category; HOME↔TOPIC campaign fallback |
| Cadence | `planFeedAdSlots` / `shouldInjectFeedAdAtContentIndex` | Fixed N=4; `Math.random()` gaps; ads in DB page rows |
| feedSessionId | `getOrCreateFeedAdSessionId(surfaceKey)` | New id every mount; new global session platform |
| Campaign select | `selectCampaignsForPlacement` (+ anti-repeat, max 3) | Day-bucket-only permanent winner; auction/weighting engine; `Math.random()` |
| Member create + HOLD | `POST /api/me/feed-ad-requests` + point-hold writers | Second current without 409; inventing prices outside `feed_ad_products` |
| Approve CAPTURE | `lib/ads/approve-feed-ad-request.ts` | Leaving ACTIVE without capture |
| Reject / cancel RELEASE | approve reject · `cancel-feed-ad-request.ts` | Double-release / silent skip of hold row |
| Renewal | `lib/ads/renew-feed-ad-campaign.ts` | Treating renew as new request without re-review when creative/destination change |
| Price / period | DB `feed_ad_products` | Dual CODE+DB runtime prices |
| Eligibility read | resolver (`active` + window + reachable creative) | Cron status flip solely for expiry |
| Admin queue filter/count | `projectFeedAdOpsProductStatus` (campaign status + window) | Raw `feed_ad_requests.status=active` as “광고중” |
| Campaign end → request | `endFeedAdCampaign` + `syncFeedAdRequestEndedWithCampaign` | Ending campaign without syncing linked request |
| Feed active API | `GET /api/feed-ads/active` + slot/session seeds | Mixing advertiser creatives in one carousel |
| Admin creative replace | Admin detail PATCH path | Queue-only approve without persisted creative |

### Required migration (runtime)

- `supabase/migrations/20261024160000_feed_ad_request_idempotency.sql` (prior)
- `supabase/migrations/20261026120000_purchase_member_community_promotion.sql` — Community Top-Pin atomic TX

---

## 3. DO NOT (without explicit reopen)

- Flip `showAllFeedTab` solely for ads tests unrelated to ALL→COMMUNITY_HOME contract
- Restore gaps **6–10** or day-bucket-only selection as product defaults
- Bypass 409 / invent second current HOLD
- Revert creative to unbounded aspect-3:1 + object-contain hero strip
- Turn the lounge banner back into a full-row strip (2026-11-30: lounge banner = one post-card cell)
- Dual CODE+DB runtime prices
- Mix Legacy cleanup / Analytics into this product commit stream
- Touch Native Cap / Auth / Push / Badge as part of Feed Banner
- Hollow product PASS by deleting runtime evidence references
- Raw `point_ledger` INSERT / balance patch bypassing `adjustAdminUserPoints` (DB `admin_adjust_user_points`) / hold writers
- Put ads into DB pagination rows
- Topic feed showing other-topic or inventing multi-topic schema
- 라운지 배너 순서를 사람이 정하거나(우선순위·결제 금액) 자리를 고정하는 것 (2026-11-30: 공정한 무작위)

---

## 4. Close-out evidence (ops)

| Step | Result |
|---|---|
| Runtime evidence | `.qa-logs/feed-banner-runtime-evidence-20260810/` (R1–R7 / R6-FINAL) |
| Ads commit | `b0359b90b` — `feat(ads): reopen feed banner cadence, surface SSOT, multi-advertiser` |
| Push | `origin/main` @ `b0359b90bd0e50a351aa6b485257017dfaf7fe7d` |
| Production deploy | `dpl_EG56Virz2MPdgJXtXLpg4E5qvw6D` (clean worktree @ `b0359b90b`) |
| Alias | `https://samarket.vercel.app` → same deployment |
| SHA align | `HEAD == origin/main == deploy SHA` (`b0359b90b`) |
| Production smoke | **PASS** — `.qa-logs/feed-banner-prod-smoke-20260810/REPORT.json` · `SMOKE.json` · `FIRST BREAK: NONE` |

---

## 5. Reopen criteria

Only with explicit user approval naming this LOCK:

1. Financial writer / hold semantics change  
2. Cadence / selector / surface / creative-count product redesign  
3. Forcing Community All-tab / HOME as default user IA for ads  
4. Eligibility cron writer  
5. Native surface for banner ads  
6. Merging Product A/C into B or deleting deferred tracks as “same PASS”

---

## 6. 광고 설계 v4 반영 (2026-12-01 · Owner 「권장안대로 승인」 · `docs/audit/ads-contract-redesign-2026-11-30/plan-v4.html`)

| 항목 | 정본 (이 줄이 위 표의 옛 문장보다 우선) |
|---|---|
| 연결 | 정보공유 = 「연결 없음(그림만)」 허용 · 마켓 = 연결 필수 (§1 Destination 의 DS-3 예외와 같음) |
| 그림 | 정보공유 2:1 1장 필수 + 3.6:1 선택(안전 띠 자동 자르기) · 마켓 3:1 1~3장 |
| 넓은 칸 기준 | 폭÷높이 2.75 초과 (코드 그대로) |
| 섞기 | 정보공유·마켓 모두 앱 열기·당겨서 새로고침·30분 넘게 나갔다 돌아올 때 새로 섞음 · 시간 단위 섞기 없음 |
| 어드민 | 순서를 정하지 않는다(무작위 자리) · 자리·순서 화면은 화면 기준 합계(주제 + 전체)와 「다시 섞어 보기」만 |

### 변경 이력
- 2026-12-01 광고 설계 v4 7-22 — 계약을 코드와 맞춤: 「목적지 필수·3:1·소재 1~3장·시간 단위 섞기」는 마켓 기준이고 정보공유는 위 표대로 (작업자 F).

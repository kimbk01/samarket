# 광고 설계 v4 구현 — 공통 작업 규칙 (Owner 「권장안대로 승인」 2026-12-01)

설계 정본: `docs/audit/ads-contract-redesign-2026-11-30/plan-v4.html` (5절 공통 규칙 · 6절 시안 · 7절 결함 번호).
작업 폴더: `/Users/bkkim/projects/samarket-lounge-ad` (브랜치 `fix/ads-console-delete`). 여러 작업자가 **같은 폴더에서 동시에** 일한다.

## 반드시 지킬 것
- **내 담당 파일만 고친다.** 다른 작업자 파일은 읽기만. 필요한 변경이 남의 파일이면 고치지 말고 최종 보고에 「요청」으로 적는다.
- git 명령은 `git diff`·`git status`·`git log`·`git show` 만. **commit·stash·checkout·reset·restore 금지.**
- 운영 DB·운영 사이트·앱 실행·dev 서버 금지. DB 변경은 마이그레이션 파일로만(적용은 메인 작업자가 Owner 승인 후). 함수 본문은 ASCII 만.
- `AGENTS.md` 규칙: 화면 문구는 i18n 키만(ko·en 동시, 내 카탈로그 파일에만 추가: `lib/i18n/catalog/ads-v4-<내 글자>.ts`, placeholder 키는 지워도 됨). 개발자 용어 없는 짧은 한국어, 용어는 plan-v4 / plan.html v3 §3 사전만(「라운지」「캠페인」「노출 관리」「관리자 직접 광고」 금지).
- 어드민 UI: 글자 12/13/14/16/20 만, 날것 `<button>` 금지(기존 어드민 버튼 컴포넌트), 모서리 `rounded-ui-rect`/`rounded-full` 만, 확인창은 `confirmAdminAction` 만.
- 버튼 규칙(설계 5-2): 주 버튼(초록 채움) 화면당 1개 · 보조(흰 테두리) · 위험(빨간 글씨, 오른쪽 끝) · 못 누르면 흐림 + 바로 아래 이유 한 줄. 상세 버튼 순서: 주 → 수정 → 일시중지/재개 → 무료 연장 → 복사 … 종료 → 삭제. 못 하는 버튼은 빼지 않고 흐림.
- 순서 규칙: 어드민에서 순서는 **「위가 먼저」** 하나로 보이게 한다. 각 표의 숫자 방향(팝업·당김 = 큰 숫자 먼저, 내정보 배너 = 작은 숫자 먼저, DIPICK sort_order = 작은 것 먼저)은 **저장할 때 어드민 쪽에서 변환**하고 고객 화면 정렬 코드는 바꾸지 않는다.
- 검증: 내 파일에 대한 `npx vitest run <관련 테스트>` 와 `npx eslint <내 파일>`. 전체 `tsc` 는 다른 작업자 때문에 오류가 섞일 수 있으니 `npx tsc -p tsconfig.test.json --noEmit 2>&1 | grep <내 파일 경로>` 로 내 파일 오류만 0 으로. 시험은 실패를 재현하는 동작 시험 위주(문자열 포함 검사만으로 끝내지 않음).
- 최종 보고(한국어, 짧게): 바꾼 파일 목록 · 한 일(설계 번호) · 시험 결과 · 남의 파일에 필요한 요청 · 못 한 것.

## 담당 (파일 소유)
| 글자 | 담당 | 소유 파일 |
|---|---|---|
| A | 목록·삭제·원장·버튼 판정 | `lib/admin/ads-console/action-matrix.ts`, `lib/admin/ads-console/server/**`(단 `update-*` 는 B), `lib/admin/ads-console/list-model.ts`, `types.ts`, `kinds.ts`, `delete-flow.ts`, `use-ads-console-*.ts*`, `components/admin/ads-console/AdsConsoleListPage.tsx`, `AdsConsoleActionPanel.tsx`, `app/api/admin/ads-console/{list,action,item}/**`, `supabase/migrations/20271201140000_ads_console_gaps.sql` + 롤백, 새 마이그레이션 `20271201150000_ads_ledger_v4.sql` |
| B | 등록·수정·복사 폼 | `components/admin/ads-console/form/**`(새로), `components/admin/ads-console/new/**`, `app/admin/advertising/new/**`, `components/admin/ads-console/AdsConsoleDetailPage.tsx`, `lib/admin/ads-console/server/update-*.ts`(새로), `app/api/admin/ads-console/update/**`(새로), `lib/admin/ads-console/new-kinds.ts` |
| C | 자리·순서·광고 현황·이벤트 배너 | `components/admin/ads-console/placements/**`, `AdsConsoleOverviewPage.tsx`, `app/admin/advertising/placements/**`, `app/admin/advertising/page.tsx`, `lib/admin/ads-console/placements/**`(새로), `app/api/admin/ads-console/placements/**`(새로), `lib/ads/feed-ad-lounge-slots.ts`, `components/platform-events/EventPromotionHeroBanner.tsx`, `lib/platform-promotion-distribution/load-active-event-hero-banners.ts` |
| D | 그림 1장 업로드(+넓은 화면 안전 띠) | `components/ads/creative-upload/**`(새로), `lib/ads/feed-ad-community-card.ts`, `components/ads/FeedAdCommunityCard.tsx`, `app/api/me/feed-ad-requests/**`, 회원 피드 배너 신청 화면, `lib/platform-popup/ptr-reveal-contract.ts` 및 당김 그림 고객 렌더 |
| E | 상품·가격 | `components/admin/ads-console/products/**`, `lib/admin/ads-console/c2/products-model.ts`, `lib/admin/ads-console/extend-limits.ts`, `app/api/admin/ads-console/popup-packages/**`, `app/api/admin/feed-ad-products/**`, `lib/ads/feed-ad-products.ts`, DIPICK 규격·매장 홍보 기본값 파일(`lib/stores/advertising/delivery-ad-stage2-surface-contract.ts`, `lib/stores/advertising/store-sponsored-capacity.ts`), 새 마이그레이션 `20271201160000_ads_products_v4.sql`(필요 시) |
| F | 용어·옛 화면 넘김·충전 승인·광고 이력·메뉴·문서 | `components/admin/admin-menu.ts`, `lib/admin/ads-console/legacy-redirects.ts`, 옛 화면 `app/admin/**/page.tsx` 의 넘김(광고 콘솔 밖), `components/admin/ads-console/charges/**`, `components/admin/ads-console/history/**`, `lib/admin/ads-history/**`, 계약 문서 `docs/dibay-*.md` |

## 작업자 사이 약속 (인터페이스)
- **수정 모드**: 상세 주소에 `?edit=1` 이면 B 의 수정 폼이 같은 화면에서 열린다. A 의 판정 표는 「수정」 버튼을 모든 종류에서 `?edit=1` 링크로 낸다(옛 화면 링크 금지).
- **복사**: A 는 「복사」를 운영 광고 전 종류에서 `/admin/advertising/new?copyFrom=<kind>:<id>` 링크로 낸다. B 는 그 주소에서 원본을 읽어 폼을 채우고 「초안」 저장을 기본으로 한다.
- **그림 부품**: D 가 `components/ads/creative-upload/SingleImageWithSafeBand.tsx` 를 만든다. props: `{ spec: { ratio: [number, number]; minWidth: number; minHeight: number; safeBand?: { ratio: [number, number] } }, value: { mainUrl: string | null; wideUrl?: string | null; wideAnchor?: "top" | "center" | "bottom" }, onChange(v), uploadPath: "feed-ad" | "ptr" | "generic" }`. 업로드 자체는 기존 업로드 API 를 쓴다. B 는 이 경로·props 로 import 하고, 파일이 아직 없으면 같은 props 로 기다린다(직접 만들지 않음).
- **상품 연장 최대 일수**: E 가 `feed_ad_products.extend_max_days` 와 읽기 함수를 정본으로 만든다. A 의 무료 연장 판정은 E 의 함수만 부른다(`lib/admin/ads-console/extend-limits.ts`).
- **자리 정의**: C 가 `lib/admin/ads-console/placements/placement-registry.ts` 에 자리 목록(도메인·자리 키·이름 키·비율·한 번에·최대·순서 방식 random|admin|policy·누가)을 만든다. B 의 등록 1단계 「자리 고르기」는 이 목록을 import 한다(없으면 같은 이름으로 기다림).

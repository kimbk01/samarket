# 진입 팝업 — 앱 실행 1회 1팝업 · 영역별 진입 팝업 · × 숨김 기간 (설계 v4)

2026-12-01 PHT. Owner 지시 원문:
- 「팝업 선택시 팝업이 하나가 아니라 다음 팝업이 또 뜨는 결함 … 1회 1팝업만 뜨는 부분이다」
- 「첫 진입시 홈에서 팝업이 뜨지만, 각각의 도메인 정보공유, 마켓, 모임, 배달, 텔링, 매장 어드민 등 해당 부분을 지정할 수 있어야 … 어드민에서 선택할 수 있도록 라디오 버튼으로 넣고 뺄 수 있는 부분」
- 「1개 팝업을 x 했으면 해당 부분은 일정 기간 동안 다시 뜨면 안 되는 부분이다」

## 1. 확인한 사실 (운영 main 4998f16 · 운영 DB 12-01)

| 항목 | 지금 | 근거 |
|---|---|---|
| 진입당 개수 | 기본 2 → **12-01 14:44 PHT 1 로 저장**(어드민 저장 경로, 판 확인) | `admin_settings.platform_popup_entry_policy_v1` |
| 「진입」 판정 | **결함** — 화면을 떠났다 돌아오면 새 진입으로 보고 다음 팝업을 또 조회 | `GlobalPopupHost.tsx` 연속 잠금이 화면 이동 시 풀림(363-376행) · Samsung 실기 14:46 재현 |
| 영역 선택 UI | 옛 상세·새 콘솔 둘 다 있음: 전체(라디오) + 홈·커뮤니티·거래·배달·배달 오너·어드민·내정보(체크) | `admin-surface-target-mode.ts` · `ads-form-ui.ts:77` |
| 모임 | 정보 공유와 묶여 「커뮤니티」 하나 — 따로 고를 수 없음 | `resolve-main-surface.ts:35` (`/moim` = community) |
| 텔링 | 고를 수 없음 — 계약이 「MESSENGER 는 광고 자리 아님」으로 막음 | 계약 §3 Default excluded surfaces · DB 체크 제약 |
| 이름 | 어드민 「커뮤니티·거래·배달·배달 오너」 ↔ 앱 메뉴 「정보 공유·마켓·DIPICK·매장 어드민」 | 어드민 옵션 문구 |
| × 숨김 | 빈도별: 앱 실행당 1회=이번 실행 · 하루 1번=그날 · 한 번만=영구 · 숨김 없음 | `dismiss-ssot.ts` |
| 마켓 팝업 4종 빈도 | 앱 실행당 1회 → **12-01 14:48 PHT 하루 1번으로 변경**(× 하면 그날 다시 안 뜸) | 운영 DB |

## 2. 고치는 것

### 2-1. 앱 실행 1회 = 진입 1회 (화면별) — 코드 완료, 이 PR
- 한 화면의 진입 대기열이 끝나면(× · 버튼 이동 · 마지막 칸) **이 앱 실행 동안 그 화면은 다시 조회하지 않는다.** 화면별 기록이라 홈에서 끝나도 마켓·모임 등 **다른 영역에 처음 들어가면 그 영역 팝업은 뜬다** (Owner 「각각의 도메인 진입 시 해당 팝업」).
- 파일: `lib/platform-popup/popup-app-session.ts`(화면별 기록, sessionStorage = 앱 실행 수명) · `components/platform-popup/GlobalPopupHost.tsx`(잠금 2곳에서 기록, 조회 전 확인, 계정 변경 시 지움).
- 시험: `global-popup-host-one-entry-per-launch.test.tsx` — main 에서 2건 실패(결함 재현) → 수정 후 4건 통과.

### 2-2. 영역 나누기 — DB 승인 필요
| 어드민 선택(새 이름) | 값 | 앱 경로 |
|---|---|---|
| 홈 | HOME | `/` `/home` |
| 정보 공유 | COMMUNITY | `/philife` `/community` |
| **모임 (새로 분리)** | **MOIM** | `/moim` |
| 마켓 | TRADE | `/market` … (글쓰기 제외) |
| DIPICK(배달) | DELIVERY | `/stores` `/delivery` `/shop` |
| **telRING (새로)** | **TELRING** | `/community-messenger` 목록 화면만 (통화 화면·대화방·통화 중은 지금처럼 가림) |
| 매장 어드민 | DELIVERY_OWNER | `/stores/owner` `/my/business` |
| 내정보 | MYPAGE | `/mypage` `/my` |
| 어드민 | ADMIN | `/admin` |
- 전체(GLOBAL)는 지금 묶음 그대로(홈·정보 공유·마켓·DIPICK·내정보) + 모임. telRING 은 전체에 넣지 않고 직접 골랐을 때만.
- 바꾸는 곳: `types.ts`(영역 목록) · `resolve-dibay-surface.ts`(`/moim` → MOIM, `/community-messenger` 목록 → TELRING) · `admin-surface-target-mode.ts`·`ads-form-ui.ts`(옵션·이름) · i18n 카탈로그 · DB `platform_popup_campaign_surfaces_surface_check` 에 MOIM·TELRING 추가(마이그레이션).
- **계약 충돌(보고)**: 계약 §3 은 MESSENGER(텔링)를 광고 자리에서 뺐다. Owner 지시 「텔링」은 이를 여는 것 — 통화 화면·대화방은 계속 가린다.
- 통화 규정: 통화 코드·푸시는 바꾸지 않는다. 팝업 판정에서 통화 중(CALL)은 지금처럼 먼저 가린다.

### 2-3. × 숨김 기간
- 계약에 있는 빈도 그대로 쓴다(새 값 없음). 어드민에서 팝업마다 「하루 1번(그날)」·「한 번만(영구)」 중 고른다. 마켓 팝업 4종은 하루 1번으로 바꿨다.

## 3. 순서
1. 이 PR(2-1 코드 + 2-2 코드 + 이 문서) 로컬 검사.
2. **Owner 승인 → 운영 DB 마이그레이션(MOIM·TELRING 허용값) 적용** → PR 자동 병합(운영 배포 1번).
3. 실기: Samsung — 홈 1개만 · 다녀와도 다시 안 뜸 · × 뒤 재실행해도 그날 안 뜸 · 모임/마켓 첫 진입 팝업.

# `/admin` 통합 대시보드 — UI·UX·CTA SSOT 설계안

**상태:** Owner 승인 · Phase A·B 구현 (D4-C 보류 · Q3 비범위)  
**범위:** `https://samarket.vercel.app/admin` (= `app/admin/page.tsx` → `AdminDashboardPage`)만  
**배포 구분:** 웹만 (네이티브 재빌드 없음)  
**근거 시각:** 2026-11-29 (코드·계약·테스트 대조; Production 로그인 화면 실측 = NOT_PROVEN)  
**더블체크:** D1 주석≠`AUTO_REFRESH_PARTS` · D2 `t(admin_dash_v4_refresh)`≠`adminCta` · D3 screens에 `/admin` 없음 · D5 AC import 0·pending=`listHref` — 땜빵 리마운트 없음

---

## 0. Owner가 승인할 질문

이 설계안은 **「대시보드 안에서 디바이 운영 상황을 정확히 보고, CTA·수치가 SSOT로 연동」** 하기 위한 수정 범위·순서·비범위를 고정한다.

승인 시 동시 확정할 항목:

| ID | 결정 | 기본안 (설계 권고) |
|---|---|---|
| Q1 | Phase A(정합)·B(테스트 F4 정렬) 승인? | **승인** |
| Q2 | 회원 탭 처리대기 구멍(D4) 처리 | **C-보류** → 아래 §4 중 택1 후 별도 단계 |
| Q3 | Action Center 카드 리마운트 / 벨 `/admin` 잔류 / 본문 사운드 | **비범위** (F4·CUT J 재오픈 전제) |

Q3를 원하면 이 문서가 아니라 **별도 재오픈 설계**가 필요하다.

---

## 1. 목표 (제품)

1. `/admin` 한 화면에서 **요약 띠 · 탭 지표 · 처리 대기 · 새로고침 · (셸) 벨/알림함/음소거**가 서로 모순 없이 디바이 상황을 보여 준다.
2. 같은 동작은 같은 CTA 단어·같은 부품(`adminCta` · `AdminActionButton`)을 쓴다.
3. 숫자 타일·대기 행을 누르면 **같은 필터의 처리 화면**으로 가고, 그 화면 값과 대시보드 값이 같다 (기존 destination contract 유지).
4. F4·CUT J·CUT E hard-lock을 **깨지 않는다** (재오픈 없는 한).

---

## 2. 현재 연동 SSOT (변경하지 않는 골격)

```
[셸 헤더]
  벨 badge ← /api/admin/admin-bell (workload)
       CTA → /admin/customer-platform#action-queue     … CUT J
  알림함   → /admin/inbox
  음소거   → AdminShellToolbar (alarmMuted)            … 본문 패널 없음

[본문 AdminDashboardPage]                              … F4
  요약 띠 8 ← parts=band
  탭 지표   ← parts=metrics  → Link(필터 화면)
  #action-center 처리대기 ← parts=pending
       ← ADMIN_ACTION_QUEUE_REGISTRY (탭 카테고리 필터)
  최근활동 / 공지 / 바로가기
  상태줄: 갱신시각 · 자동60초(쉼이면 「자동 갱신 쉼」) · [새로고침] · 기간(PHT)

[갱신]
  수동 새로고침 → ALL_PARTS = band,metrics,trend,pending,recent,notices
  자동 60초     → AUTO_REFRESH_PARTS = band,metrics,pending 만
  입력 없음 10분 → 자동 갱신 쉼 · 상태줄 「자동 갱신 쉼 — 화면을 누르면 다시 시작」
                  입력·창 다시 보임 → 바로 1번 + 60초 주기 재개                  … 규칙 C (2026-11-29)

[서버 집계 캐시 — 지표·처리 대기만]                       … 규칙 B (2026-11-29)
  ① 서버 메모리 20초 (같은 서버 동시 요청 1번)
  ② 서버 공유 1분 — 키 = 권한 범위 + 기간 + 출처 + 분(UTC)
     값 하나라도 빔(지표 null · 처리 대기 unavailable) → 공유 안 함
     수동 새로고침(fresh=1) → 두 층 건너뜀 + 그 분 태그 만료
  알림 지표 3개 = 목록 화면과 같은 질의의 건수만(HEAD 1번)   … 규칙 A (2026-11-29)
```

**자동 갱신 호출 비용 규칙 (2026-11-29 · Owner 「구현 승인」 · 설계 `docs/audit/supabase-request-surge-2026-11-18/admin-dashboard-autorefresh-cost-design-2026-11-29.md`)**

- A: 알림 지표(`notifications.*`)는 `countAdminNotificationCampaigns` — 알림 발송 화면 목록과 같은 거르기(`applyListFilters`)의 건수만. 목록 함수(분류·탭 숫자·회차까지 읽음)를 대시보드에서 부르지 않는다. 시험 `campaign-count-only.test.ts`.
- B: `withAdminDashboardSourceCache` 두 층(메모리 20초 + 공유 1분). 권한 범위가 다르면 절대 공유하지 않는다. 시험 `admin-dashboard-source-cache.test.ts`.
- C: `useAdminAutoRefresh` 의 `idlePauseMs` 는 **켜는 화면만**(기본 꺼짐). 지금은 대시보드만 10분. 시험 `admin-auto-refresh-idle-pause.test.tsx`.
- 관리자 종(`/api/admin/admin-bell`, Owner 「넣어라」 2026-11-29): `lib/admin/admin-bell-poll-policy.ts` — 보통 75초 · 입력 없이 10분이면 5분마다(**멈추지 않음** — 켜 둔 창의 알림 소리 안전망) · 창 다시 보임은 75초 지났을 때만. 실시간·변경 이벤트 조회는 그대로. 입력 감지는 대시보드와 같은 `lib/admin/admin-user-activity.ts`. 시험 `admin-bell-poll-policy.test.ts`.

**LOCKED (이 설계에서 재오픈하지 않음)**

- F4: `#action-center` = 탭 범위 **목록**. `AdminActionCenter` 카드 그리드를 `/admin`에 다시 붙이지 않는다.
- CUT J: 벨 클릭 목적지 = CP `#action-queue`.
- support 탭 지표 5칸: 6번째 = Owner 별도 결정 (기존 registry 테스트 고정).

---

## 3. 확인된 문제 → 설계 대응

### D1 — 파일 주석이 코드와 다름
- **현상:** 주석이 「자동 갱신도 전부 다시 읽는다」고 씀. 코드는 자동=`band,metrics,pending`만.
- **설계:** 주석을 코드와 1:1로 고친다. 동작 변경 없음.
- **파일:** `components/admin/dashboard/AdminDashboardPage.tsx` 헤더 주석만.

### D2 — 새로고침 CTA 호출 경로 비표준
- **현상:** `t("admin_dash_v4_refresh")` 직접 호출. SSOT는 `adminCta("refresh", ko)` (`ADMIN_CTA.refresh` = 동일 키).
- **설계:** 새로고침 버튼 라벨만 `adminCta("refresh", ko)`로 통일. loading 중 문구(`admin_dash_v4_loading`)는 상태 문구로 유지.
- **파일:** 동일 `AdminDashboardPage.tsx` (import `adminCta`).
- **비변경:** 스피너 의무화·pressed 강제 등은 이번 범위 밖 (회원목록 refresh와 계약이 다름; 대시보드는 disabled+문구가 현행 PASS).

### D3 — `/admin`이 UI/UX/CTA 래칫 화면 목록 밖
- **현상:** `ADMIN_UI_STANDARD_SCREENS`에 `"/admin"` 없음 → 메뉴 래칫이 대시보드를 강제하지 않음.
- **설계:** `system` 배열에 `"/admin"` 추가. page가 import하는 화면 전용 컴포넌트(`AdminDashboardPage`)까지 기존 6규칙 0건 강제.
- **파일:** `lib/admin/ui-standard/admin-ui-standard-screens.ts`
- **검증:** `admin-ui-standard-ratchet` (해당 화면) PASS. full baseline 갱신은 위반 증가 시에만.

### D4 — 회원 탭: 지표 ↔ 처리대기 연동 구멍
- **현상:** 지표에 `members.deletion_requests` 등이 있으나 pending = `["support_actionable"]`만. action-queue에 탈퇴요청 카테고리 없음. `member_inquiry_open`은 레지스트리에 있으나 회원 탭 pending 미포함.
- **설계 (이번 승인 묶음에서는 구현하지 않음):** Owner가 아래 §4 중 하나를 고른 뒤 **별도 단계**로만 구현.
- **이유:** queue 레지스트리·벨·CP overview에 파급. 대시보드 주석/CTA/래칫과 한 PR에 섞으면 hard-lock·회귀 범위가 커진다.

### D5 — 테스트가 고아 `AdminActionCenter`를 SSOT처럼 고정
- **현상:** ARO-AC-001 등이 마운트되지 않는 `AdminActionCenter.tsx` 마커를 검사. 런타임 F4는 `AdminDashboardPage` pending 목록.
- **설계:** “처리대기 SSOT” 증거를 **마운트된** `#action-center` / `data-admin-pending-*` / registry 파생으로 옮긴다. CUT E가 요구하는 `AdminActionCenter` 파일 마커는 hard-lock이 읽는 최소만 유지 (리마운트 금지).
- **파일:** `lib/admin/__tests__/admin-aro-ac-001-dashboard.test.ts` 및 동일 패턴으로 `AdminActionCenter.tsx` 내용에만 의존하는 ops-ux 테스트 (해당 분만). 제품 UI 동작 변경 없음.

---

## 4. D4 Owner 선택지 (승인 시 Q2)

| 선택 | 내용 | 영향 |
|---|---|---|
| **D4-A** | action-queue에 탈퇴요청 카테고리 신설 → members `pending`에 포함 | registry · queue loader · bell · (필요 시) CP overview |
| **D4-B** | members `pending`에 기존 `member_inquiry_open` (+ 필요 시 기존 카테고리)만 추가 | registry 탭 정의 · build overview 테스트 |
| **D4-C** | 지표-only 유지. 문서/주석에 「회원 탈퇴는 지표 타일·회원 메뉴로」명시 | 코드 최소 · 연동 구멍은 제품 수용 |

**권고:** 당장 대시보드 SSOT 정합만 승인하려면 **D4-C(보류)** + Phase A·B만. 회원 상황을 대기함에서도 보려면 **D4-A**를 별도 설계·승인.

---

## 5. 명시적 비범위 (승인해도 하지 않음)

- `AdminActionCenter`를 `/admin`에 다시 마운트
- 벨 href를 `/admin` 또는 `#action-center`로 변경
- 대시보드 본문에 알림·사운드 패널 추가
- support 6번째 지표 신설
- 바로가기 `Link`+`sam-btn` → 새 `AdminActionLink` 도입 (부품 없음 · rawButton 위반 아님)
- 대시보드 새로고침에 `DibaySpinner`/pressed 강제 (회원목록과 별 계약)
- 운영 DB·벨 payload 스키마 변경 (D4-A 선택 시에만 후속)

---

## 6. 구현 단계 (승인 후 순서)

### Phase A — SSOT 정합 (권고 1차 승인)
1. D1 주석 수정  
2. D2 `adminCta("refresh", ko)`  
3. D3 screens에 `"/admin"`  

**완료 기준**

- [ ] 주석에 수동/자동 parts가 코드 상수와 동일하게 적힘  
- [ ] 새로고침 라벨이 `adminCta("refresh", …)`  
- [ ] `ADMIN_UI_STANDARD_SCREENS`에 `"/admin"`  
- [ ] 관련 ratchet / dashboard markup·auto-refresh 테스트 PASS  
- [ ] F4·CUT E hard-lock 스크립트 PASS (동작 변경 없어도 1회)

### Phase B — 테스트·계약 정렬 (권고 1차 또는 바로 이어서)
1. D5 ARO 등을 런타임 pending 목록 기준으로 수정  

**완료 기준**

- [ ] ARO-AC-001이 `AdminDashboardPage`의 `#action-center` 연동을 검사  
- [ ] F4 hard-lock과 모순 없는 문구  
- [ ] `AdminActionCenter` 리마운트 없음

### Phase C — Owner 후속 (이 문서 Q2·Q3)
- D4 선택 구현 또는 F4/CUT J 재오픈 설계 (별도 문서)

---

## 7. 변경 예정 파일 (Phase A·B)

| 파일 | Phase | 내용 |
|---|---|---|
| `components/admin/dashboard/AdminDashboardPage.tsx` | A | 주석 · `adminCta` |
| `lib/admin/ui-standard/admin-ui-standard-screens.ts` | A | `"/admin"` |
| `lib/admin/__tests__/admin-aro-ac-001-dashboard.test.ts` | B | F4 런타임 기준 |
| (동일 패턴 테스트 소수) | B | `AdminActionCenter` 전용 단언 → dashboard pending |

문서 전용 커밋은 개발 프로세스상 코드 PR에 함께 올린다.

---

## 8. 검증 · 배포

- 로컬: 변경 파일 eslint · `typecheck:build` · 관련 vitest · (건드릴 때) CUT E verify  
- `npm run build`: SKIPPED (Vercel)  
- main 반영 = Production 웹 배포 · 앱 재시작만  
- Production 로그인 후 띠/대기/벨 숫자는 Owner 또는 로그인 가능 환경에서 확인 (미확인 시 NOT_PROVEN)

---

## 9. 롤백

Phase A·B는 주석·CTA 호출·테스트·screens 목록만 → 해당 커밋 revert로 충분.  
데이터·네이티브·벨 API 계약 변경 없음.

---

## 10. 승인 체크리스트 (Owner)

- [ ] Q1 Phase A·B 승인  
- [ ] Q2 D4 = A / B / **C(보류)**  
- [ ] Q3 리마운트·벨 잔류·본문 사운드 = **비범위** 확인  
- [ ] 승인 후 구현·커밋·PR 진행 지시  

**승인 문구 예:** 「설계안 Phase A·B 승인, D4-C, Q3 비범위. 구현·커밋·푸시」

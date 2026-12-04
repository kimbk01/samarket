# 필수 약관 동의 — 기존·신규 회원 처리와 약관 개정 정책

Owner 지시 2026-11-05 「DIBAY 필수 약관 동의 정책 확정 및 기존·신규 회원 처리」. 기존 Legal CMS·동의 이력·가입 화면·동의 게이트 SSOT 를 재사용한다 (새 동의 시스템 없음).

## 1. 판정 SSOT (변경 없음 + 보완 1개)

| 계층 | 위치 |
|---|---|
| 필수 버전 | `required_consent_versions` → `resolveRequiredConsentVersionsStrict` (CMS 게시 문서 · 2026-12-04 R3 부터 언어 무관 버전 번호 — §6) |
| 판정 | `hasStoreTermsConsent` + `hasAgeGateConsent` = `hasRequiredMemberConsents` |
| 쓰기 차단 | `member_write_gate_snapshot` → `resolveMemberConsentAuthority` → 403 `signup_incomplete` |
| 예외 API | `MEMBER_CONSENT_EXEMPT_RULES` (신고·차단·고객지원·로그아웃·탈퇴·자기 콘텐츠 삭제 등) |
| 화면 | `AuthComplianceRedirect`·`DibaySignupGate`·proxy → `/auth/onboarding/terms` (`AuthConsentForm`) |
| 기록 | `PATCH /api/me/legal-consent` → `record_member_required_consent` (서버 시각·서버가 읽은 게시 버전·`member_consent_events`) |

**보완:** 판정이 「현재 버전과 정확히 일치」만 보던 것을 「현재 버전 또는 아직 유효한 버전 목록」으로 넓혔다. 목록은 DB 가 개정 유형으로 계산한다 (§3). 목록이 없으면(마이그레이션 전·RPC 실패 후 대체 경로) 기존과 똑같이 현재 버전만 유효하다.

## 2. 회원별 동의 대상 산정 (운영 2026-11-05 06:0x PHT 읽기 전용 조회)

| 구분 | 인원 | 판정 | 화면 |
|---|---|---|---|
| 전체 `profiles` | 130 | 130명 모두 `member_age_gate_legacy_members` (기존 회원) | |
| 삭제(탈퇴) | 2 | 판정 대상 아님 | |
| 운영 회원 | 128 | | |
| └ 현재 버전 동의 기록 있음 | 112 | 통과 | 팝업 없음 |
| └ 동의 기록 없음 | 16 | 15명 차단 + 1명 관리자 통과 | 15명 동의 화면(약관·개인정보만, 연령 없음) |

- 128 − 112 = 16 은 모두 `terms_accepted_at` 이 없는 회원이다 (상태 `sns_pending` 7 · `verified_user` 9). 이 중 1명은 활성 관리자라 기존 규칙(`privileged_admin`)으로 통과한다.
- 동의 기록이 없는 회원에게 기록을 만들지 않는다. `member_consent_events` 0건, 마케팅 129건(`existing_member_default`)+1건(`settings`) 변경 없음.
- 기존 회원 예외(130명 고정 표)는 **연령 확인만** 면제한다. 약관 동의 판정은 예외 이전부터 있던 규칙 그대로다 — 이번 변경으로 기존 예외를 폐지·확대하지 않았다.

## 3. 약관 개정 — 「재동의 필요」 vs 「공지만」

`app_legal_documents.consent_requirement` (`reconsent` | `notice`, 기존 행 `reconsent`).

- 새 이용약관·개인정보 버전을 **언어와 상관없이(ko·en) 처음 게시할 때 관리자가 반드시 고른다** (기본값 없음 · 미선택 400 · R3 부터 en 포함).
- 유효 버전 = 현재 버전부터 최신순으로 내려가 직전 `reconsent` 버전까지. `reconsent` 를 게시하면 그 버전만, `notice` 를 게시하면 이전 동의가 계속 유효.
- 시행일이 미래인 버전은 시행 전까지 목록에 없다 (기존 선택 규칙과 동일).
- 한 번 게시된 terms·privacy 문서는 종류·언어·버전·제목·본문·시행일·개정 유형을 바꿀 수 없다 (API 409 + DB 트리거). 게시 중단·재게시만 가능. 오탈자도 새 버전(`notice`)으로 게시한다. marketing(선택) 문서는 기존 같은 버전 문구 수정 정책 유지.
- **어떤 변경이 재동의 대상인지는 법적 판단 — Owner 결정.** 관리자 화면 안내: 필수 동의 항목·개인정보 수집·이용 목적·제3자 제공 변경은 `reconsent` 기본.
- `notice` 개정의 회원 공지 방법(공지사항·푸시 등)은 이번 범위 밖 — Owner 결정.

## 4. 화면

- 기존 회원 재동의: 기존 동의 화면(`AuthConsentForm`, 오버레이 셸) — 제목 「약관 재동의」, 필수 버전 표시, 완료 후 원래 화면(`next`)으로 복귀.
- 동의 기록 없는 기존 회원·신규 회원: 같은 화면 — 필수/선택 태그, 전문 보기 시트, 필수 미체크 시 버튼 비활성, 마케팅 기본 OFF(기록 없는 회원만 묻는다).
- **보완:** 동의 화면 하단에 고객센터(문의·신고)·회원탈퇴·로그아웃. 고객센터·탈퇴 화면은 동의 리다이렉트에서 제외(`CONSENT_GATE_ESCAPE_PATH_PREFIXES`). 서버 API 는 원래 예외.

## 5. 배포 순서·호환·롤백

1. DB `20271106120000_legal_document_consent_requirement.sql` (Owner 승인 후) — 기존 행 `reconsent` 라 회원 판정 변화 0.
2. 웹 — DB 전이면 목록이 오지 않아 현재 버전만 유효(기존 동작). 관리자 terms/privacy ko 게시만 503(개정 유형 저장 불가) — 게시는 DB 적용 후.
3. 롤백: 웹 되돌리면 기존 동작. DB 는 함수 20271101020000 정의 복원 → 트리거·컬럼 drop.

## 6. 언어 무관 버전 번호 기준 (어드민 감사 마무리 R3 · PR7 · 결정 14)

- 근거: `docs/audit/admin-full-audit-2026-12-03.md` §15-3 (감사 문서는 메인 작업 폴더). 예전 함수는 `d.locale = p_locale`('ko') 로 한국어 문서만 봤고, 영어 게시는 개정 유형을 고르지 않아 DB 기본값 `reconsent` 로 저장됐다.
- 게시: 이용약관·개인정보는 모든 언어에서 개정 유형 필수 (화면·`POST`·`PATCH` 모두 400). 같은 종류·번호의 다른 언어 문서가 게시된 적 있고 유형이 다르면 409 `consent_requirement_mismatch` (화면은 그 유형을 기본값으로).
- 판정: `20271204130000_required_consent_versions_version_basis.sql` — 종류별 게시 문서를 언어 구분 없이 버전 번호로 묶는다(같은 번호 ko·en = 같은 판. 판의 개정 유형 = 한국어 행 값, 한국어 행이 없을 때만 그 언어 값 — 하나라도 `reconsent` 면 재동의. 운영 확인 12-04: privacy `2026-11-27-ads-sdk`·`meta-sdk` 가 ko `notice` + en 예전 기본값 `reconsent` 라 「하나라도」 규칙이면 34명 재동의). 지금 판 → 가장 최근 재동의 판까지가 유효 동의. 결과에 `basis:'version'`·`*_reconsent` 추가, 예전 키 유지. TS 사본 `lib/legal/consent-version-basis.ts`.
- 회원 기록은 버전 번호만(`profiles.terms_version`) — 언어를 바꿔도 다시 묻지 않는다.
- 호환: 웹(`parseRequiredConsentVersionsRpc`)은 예전·새 함수 결과를 모두 받는다. 순서 = 웹 먼저 배포 → 적용 전 확인 SELECT(마이그레이션 머리말) → Owner 승인 → DB 적용. 되돌리기 SQL 도 머리말.
- 재감사 보완(2026-12-04): ① 한국어 행 값이 null 이면 묶인 행 값으로 대신(SQL `coalesce` 와 같게) ② 같은 시각 판 순서는 번호 `collate "C"`(코드값) — TS 사본과 같은 순서 ③ 게시 경쟁: DB 트리거 `app_legal_documents_consent_requirement_guard`(BEFORE INSERT OR UPDATE)가 같은 kind·version 의 다른 언어 게시 문서와 개정 유형이 다르면 예외 → 앱 409 `consent_requirement_mismatch`. 트리거를 만들 때 기존 행(privacy 11-27 두 판)은 검사하지 않고 이후 쓰기만 막는다 ④ RPC 실패 대체 경로도 언어 무관 게시 문서를 읽어 TS 사본으로 판정(개정 유형 열이 없는 예전 DB 만 한국어 문서).

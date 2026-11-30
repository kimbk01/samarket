# 가입자별 「어느 광고에서 왔는지」 기록 — 설계 (2026-11-30 PHT)

상태: **설계만. 구현·빌드·DB 적용·출시 안 함. Owner 승인 전.**
지시: Owner 2026-11-30 「설계해」 (← 「광고 부분을 정확히 측정 해라」, 측정 결과 `docs/marketing/ads-measurement-2026-11-30.md` §4-2).
배포 구분: **네이티브(Android) + 웹 + DB** — 새 Android 빌드·Play 출시 + 운영 DB 표 1개 추가가 필요. iOS 는 코드 추가만(출처 정보를 줄 수 없음, §1-5).

## 1. 왜·근거 (직접 확인)
| # | 사실 | 근거 |
|---|---|---|
| 1 | 광고 회사 숫자 ≠ 실제: 11-28 광고 집계 Android 설치 5 / Play 새 사용자 35 / 운영 DB 새 계정 5 | `ads-measurement-2026-11-30.md` §1 |
| 2 | 지금은 **가입한 사람이 어느 광고(Meta·TikTok·Google)·어느 세트에서 왔는지 DB 에 없다** → 광고별 「가입 1명당 비용」을 셀 수 없음 | 운영 DB 표·저장소 검색(`install_referrer`·`utm_source` 저장 코드 없음) |
| 3 | Android 는 Google Play **설치 리퍼러(Install Referrer)** 로 「무엇을 누르고 Play 에 와서 설치했는지」를 설치 후 90일 동안 앱이 읽을 수 있다. 라이브러리 `com.android.installreferrer:installreferrer:2.2` 는 **이미 앱에 들어 있음**(TikTok SDK 의존성) | `android/app/build.gradle` (origin/main) |
| 4 | 가입 완료 순간에 1회 실행되는 자리가 이미 있다: `lib/ads-measurement/signup-ad-event.client.ts`(서버 가입 판정 「완료」·계정 7일 안·기기당 1회) + 네이티브 `DibayAdEventsPlugin`(Android)·iOS 짝 | 코드 · 설계 `docs/audit/ads-signup-event-design-2026-11-29.md` |
| 5 | iOS 는 사용자별 설치 출처를 앱이 읽을 방법이 없다(Apple 정책 — 광고사 SKAN 묶음 집계만) | Apple 정책 · 이번 설계 범위 밖 |

## 2. 결정 (담당자)
| 항목 | 결정 | 이유 |
|---|---|---|
| 언제 기록 | **가입 완료 신호를 보내는 바로 그 순간**(기존 `sendAdSignupEventIfDue` 안) 1회 | 가입 정의·7일·1회 규칙을 새로 만들지 않고 그대로 쓴다. 앱 시작 경로·통화·푸시 경로를 건드리지 않음 |
| 읽는 값 (Android) | 리퍼러 문자열에서 `utm_source`·`utm_medium`·`utm_campaign`·`utm_content` 만 꺼냄 + `gclid` 가 **있는지 여부만**(값 저장 안 함) + 클릭 시각·설치 시작 시각(초) | 출처 판정에 필요한 최소. 광고 클릭 ID 값·원문 전체는 저장하지 않음(개인정보 최소) |
| 출처 분류 (서버) | `google_ads`(gclid 있음 또는 utm_source=google·medium=cpc) · `meta`(utm_source 에 facebook·instagram·meta·fb) · `tiktok`(tiktok) · `organic`(utm_source=google-play·medium=organic) · `other` · `ios_unknown` · `unavailable`(리퍼러 못 읽음) | 분류 규칙은 서버 한 곳(`lib/ads-measurement/install-source.ts`) — 바꿀 때 앱 재출시 불필요 |
| Meta 광고 링크 | Play 링크 끝에 `&referrer=utm_source%3Dmeta%26utm_campaign%3D<세트 짧은 이름>` 을 붙인 **새 광고**를 만든다(소재는 못 고치므로) — **구현 후 1개 세트로 먼저 시험**해 리퍼러에 값이 실제로 오는지 확인하고 넓힌다 | Meta 가 Play 링크의 referrer 를 유지하는지 NOT_PROVEN → 시험 먼저 |
| TikTok | 링크를 고칠 수 없음(앱 ID 로 연결). 리퍼러에 TikTok 표시가 오는지 실측 → 안 오면 `other/organic` 으로 잡히고 TikTok 숫자는 TikTok 보고로만 본다 | NOT_PROVEN |
| Google | Google Ads 앱 캠페인 설치는 리퍼러에 gclid 가 자동으로 붙는다(구현 후 실측 확인) | |
| 저장 | 새 표 `public.user_install_sources` (아래 §4) — 사용자·기기당 1행, 처음 값 유지 | 기존 `profiles`·`user_devices`(푸시 표) 를 건드리지 않음 |
| 웹 브라우저(앱 밖) | 아무것도 안 함 | |

## 3. 바꾸는 것
| # | 파일 | 변경 |
|---|---|---|
| A1 | `android/app/src/main/java/com/dibay/app/DibayAdEventsPlugin.java` | 메서드 `installReferrer()` 추가 — `InstallReferrerClient` 로 1회 연결해 리퍼러 문자열·클릭/설치 시각을 돌려줌. 연결 실패·Play 없음·5초 시간 초과면 `{available:false, reason}`. **앱 시작 때 실행 안 함**(웹이 부를 때만) |
| A2 | `android/app/build.gradle` | 의존성 변경 없음(이미 있음 — 구현 때 `dependencies` 에 직접 선언으로 고정할지 확인). versionCode 92 → **93** (설치·배포용 빌드 때 1회) |
| I1 | iOS `ios/App/App/DibayAdEventsPlugin.swift` | `installReferrer()` → 항상 `{available:false, reason:"ios"}` (iOS 빌드 번호는 이 변경만으로는 올리지 않음 — 다음 iOS 출시 때 함께) |
| W1 | `lib/ads-measurement/signup-ad-event.client.ts` | 가입 신호를 보낸 직후 `installReferrer()` 를 부르고 결과를 `POST /api/me/install-source` 로 1회 보냄(기기 기록 `dibay_install_source_sent:<userId>`). 실패해도 가입 신호·화면에 영향 없음 |
| W2 | `app/api/me/install-source/route.ts` (새) | 로그인 사용자만 · 요청 본문 길이 제한 · 리퍼러 파싱(서버) · `lib/ads-measurement/install-source.ts` 로 분류 · 서비스 키로 `user_install_sources` 에 **없을 때만** 넣음(있으면 그대로 200) · 속도 제한(사용자당 분당 5) |
| W3 | `lib/ads-measurement/install-source.ts` (새) | 리퍼러 파싱·출처 분류 순수 함수 + 시험 |
| W4 | `lib/auth/member-consent-mutation-policy.ts` · `lib/auth/__fixtures__/member-p0-mutation-classification.csv` | 새 쓰기 경로 등록(기존 `/api/me/devices/app-language` 과 같은 분류) |
| W5 | `lib/perf/request-budget.ts` | `/api/me/install-source` 예산 추가 — 가입자당 평생 1회, 요청당 Supabase 2(인증 1·삽입 1) |
| D1 | `supabase/migrations/<새>_user_install_sources.sql` | §4 표·RLS·인덱스 |
| R1 | `docs/marketing/ads-analysis-system.md` | 아침 분석에 「어제 새 계정 × 출처」 표 추가(§5 조회) |

**건드리지 않는 것**: 통화·푸시·알림 코드(`lib/push/**`·`user_devices`·`devices/register`), 앱 시작(`DibayApplication`·`MainActivity` 시작 순서), 가입 화면·가입 판정, `firebase-messaging` 버전. 화면 문구 추가 없음(i18n 변경 없음).

## 4. DB (운영 적용은 Owner 승인 뒤)
```sql
create table public.user_install_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('android','ios')),
  source text not null,            -- google_ads | meta | tiktok | organic | other | ios_unknown | unavailable
  utm_source text, utm_medium text, utm_campaign text, utm_content text,   -- 각 120자 이하
  has_gclid boolean not null default false,
  referrer_click_at timestamptz, install_begin_at timestamptz,
  app_version text,
  created_at timestamptz not null default now(),
  unique (user_id, platform)
);
alter table public.user_install_sources enable row level security;
-- 정책 없음 = 일반 사용자 읽기·쓰기 불가. 쓰기는 서버 라우트(서비스 키)만, 읽기는 관리자 조회·분석(서비스 키)만.
create index on public.user_install_sources (created_at);
```
- 회원 탈퇴·영구 삭제: `auth.users` 삭제 시 함께 삭제(cascade). 관리자 영구 삭제 절차(`docs` 의 purge 목록)에 표 이름 추가 — 구현 때 확인.

## 5. 이렇게 쓴다 (분석 조회)
```sql
-- 어제(PHT) 새 계정의 출처별 수 — 읽기 전용
select s.source, count(*) from public.user_install_sources s
join public.profiles p on p.id = s.user_id
where p.created_at >= (date_trunc('day', now() at time zone 'Asia/Manila') - interval '1 day') at time zone 'Asia/Manila'
  and p.created_at <  date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'
group by 1;
```
→ 광고 회사별 지출 ÷ 그 출처 가입 수 = **광고별 가입 1명당 비용** (Android 만 정확, iOS 는 광고사 집계로 보조).

## 6. 영향과 처리
| 영향 | 처리 |
|---|---|
| 가입 신호 직후 플러그인 호출 1회 추가 | 5초 시간 초과·실패 무시. 가입·화면 흐름과 분리(기다리지 않음) |
| 구 앱(92 이하) | `installReferrer` 메서드가 없음 → 웹이 「메서드 없음」으로 받고 보내지 않음(구 앱 가입자는 출처 기록 없음 — 새 빌드 설치자부터) |
| 운영 Supabase 요청 | 가입자당 평생 1회 · 하루 가입 20명이면 하루 약 40건 — 예산 문서에 추가 |
| Play 데이터 보안 신고 | 「앱 활동 — 설치 출처(광고 캠페인 이름)」을 사용자 ID 와 연결해 수집 → **신고 갱신 필요(Owner 확인)** |
| 개인정보 처리방침 | 「광고 효과 측정을 위해 설치 경로(광고 캠페인 이름) 저장」 한 줄 — 문안 Owner 확인 |
| 같은 사람 2번째 기기 | `unique(user_id, platform)` 로 첫 값 유지 |

## 7. 확인 (출시 전·후)
1. 로컬: `install-source.ts` 시험(리퍼러 예시 — organic·gclid·meta utm·빈 값·깨진 값), 라우트 시험(비로그인 401·중복 200·길이 초과 400), `typecheck:build`·eslint.
2. 시험폰(Android): Play 「내부 테스트」 링크에 `&referrer=utm_source%3Dtest%26utm_campaign%3Dqa` 를 붙여 설치 → 새 계정 가입 → 운영 DB `user_install_sources` 1행·source=other·utm_campaign=qa 확인. **실기 앱 실행 횟수 상한(10회) 안에서.** 시험 계정·행은 끝나고 삭제(백업 후).
3. 출시 뒤 3일: 새 계정 중 출처가 기록된 비율(목표: Android 새 계정의 90% 이상) · Google 광고 설치가 `google_ads` 로 잡히는지 · Meta 시험 세트 링크 값이 오는지.

## 8. 롤백
- 웹: 라우트·호출 PR 되돌리기(앱이 부르면 404 → 무시). 네이티브 메서드는 남아도 호출이 없으면 동작 없음.
- DB: 표는 남겨 둬도 영향 없음(삭제는 Owner 결정).

## 9. Owner 결정 필요
1. 이 설계 승인(구현·Android 93 빌드·Play 출시 포함).
2. 운영 DB 에 표 추가 적용.
3. Play 데이터 보안 신고·개인정보 처리방침 한 줄 추가.

-- 설치 1건 단위 「첫 화면 → 로그인」 측정 — 설계 docs/marketing/install-funnel-measurement-design-2026-12-04.md M1
-- Owner 「측정 설계 진행」 → 「승인 후 구현」 2026-12-04.
-- 열만 추가(새 표 없음). 각 단계는 처음 시각 1번만(서버가 비어 있을 때만 채움). 시각·정해진 이름표만 저장 — IP·기기 정보·주소 원문 없음.
-- 쓰기 = /api/telemetry/install-referral/step (서비스 키). 보관 규칙은 기존 그대로(연결 안 된 행 90일).

alter table public.install_referrals
  add column if not exists first_nav_at timestamptz,
  add column if not exists login_prompt_at timestamptz,
  add column if not exists login_prompt_reason text,
  add column if not exists login_start_at timestamptz,
  add column if not exists login_start_method text,
  add column if not exists login_fail_at timestamptz,
  add column if not exists login_fail_result text,
  add column if not exists return_open_at timestamptz;

alter table public.install_referrals
  drop constraint if exists install_referrals_login_prompt_reason_chk,
  add constraint install_referrals_login_prompt_reason_chk
    check (login_prompt_reason is null or login_prompt_reason ~ '^[a-z_]{1,40}$'),
  drop constraint if exists install_referrals_login_start_method_chk,
  add constraint install_referrals_login_start_method_chk
    check (login_start_method is null or login_start_method in ('google', 'kakao', 'apple', 'naver', 'password')),
  drop constraint if exists install_referrals_login_fail_result_chk,
  add constraint install_referrals_login_fail_result_chk
    check (login_fail_result is null or login_fail_result in ('fail', 'cancel'));

comment on column public.install_referrals.first_nav_at is '첫 화면에서 다른 화면으로 처음 이동한 시각(비회원 둘러봄)';
comment on column public.install_referrals.login_prompt_at is '로그인 화면이 처음 보인 시각(비회원)';
comment on column public.install_referrals.login_prompt_reason is '로그인 화면이 뜬 이유 — 회원 기능 종류 또는 login_page·mypage_guest';
comment on column public.install_referrals.login_start_at is '로그인 방법 버튼을 처음 누른 시각';
comment on column public.install_referrals.login_start_method is '처음 누른 로그인 방법';
comment on column public.install_referrals.login_fail_at is '로그인이 처음 실패·취소된 시각';
comment on column public.install_referrals.login_fail_result is '처음 실패 결과(fail·cancel)';
comment on column public.install_referrals.return_open_at is '첫 실행 날(PHT)이 아닌 날 앱을 처음 연 시각';

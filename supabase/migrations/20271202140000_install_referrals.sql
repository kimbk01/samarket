-- 설치 출처 「첫 실행 때 저장」 — 설계 docs/audit/install-referral-first-open-design-2026-12-02.md (A안)
-- Owner 「권장안대로 구현」 2026-12-02. 운영 적용은 별도 승인.
-- 쓰기 = 서버 라우트 /api/telemetry/install-referral(로그인 전)·/link(로그인 뒤) (서비스 키), 읽기 = 분석(서비스 키).
-- RLS 켜고 정책 없음 = 일반 사용자 읽기·쓰기 불가. 연결 안 된 행은 90일 뒤 서버가 삭제.

create table if not exists public.install_referrals (
  install_key text primary key check (install_key ~ '^ik_[A-Za-z0-9]{32}$'),
  platform text not null check (platform in ('android', 'ios')),
  source text not null check (source in ('google_ads', 'meta', 'tiktok', 'organic', 'other', 'ios_unknown', 'unavailable')),
  utm_source text check (utm_source is null or char_length(utm_source) <= 120),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 120),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 120),
  utm_content text check (utm_content is null or char_length(utm_content) <= 120),
  has_gclid boolean not null default false,
  referrer_click_at timestamptz,
  install_begin_at timestamptz,
  app_version text check (app_version is null or char_length(app_version) <= 40),
  first_open_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  linked_at timestamptz
);

alter table public.install_referrals enable row level security;

create index if not exists install_referrals_first_open_at_idx on public.install_referrals (first_open_at);
create index if not exists install_referrals_user_id_idx on public.install_referrals (user_id) where user_id is not null;

revoke all on public.install_referrals from anon, authenticated;

comment on table public.install_referrals is
  '앱 설치(첫 실행)별 광고 출처 — 채널별 설치→로그인→가입 단계 측정. 설치 키는 앱이 만든 무작위 값. 클릭 ID 값·리퍼러 원문·IP 저장 안 함. 연결 안 된 행 90일 보관.';

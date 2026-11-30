-- 가입자 설치 출처(어느 광고에서 왔는지) — 설계 docs/audit/install-attribution-design-2026-11-30.md
-- Owner 「승인, 진행해」 2026-11-30. 쓰기 = 서버 라우트 /api/me/install-source (서비스 키), 읽기 = 분석(서비스 키).
-- RLS 켜고 정책 없음 = 일반 사용자 읽기·쓰기 불가.

create table if not exists public.user_install_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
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
  created_at timestamptz not null default now(),
  constraint user_install_sources_user_platform_key unique (user_id, platform)
);

alter table public.user_install_sources enable row level security;

create index if not exists user_install_sources_created_at_idx on public.user_install_sources (created_at);

revoke all on public.user_install_sources from anon, authenticated;

comment on table public.user_install_sources is
  '가입자 설치 출처(광고별 가입 수 측정). 사용자·플랫폼당 1행, 처음 값 유지. 클릭 ID 값·리퍼러 원문은 저장하지 않음.';

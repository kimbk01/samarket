-- =============================================================================
-- 게시물 번역 보기 — 번역 서비스 호출 기록 (하루 한도·비용 집계)
-- Owner 2026-12-04: 「니가 확인 해서 정확히 해라 … 어떤 부분을 유료 결제 되는지」
--
-- 왜: 하루 한도(회원 30번·전체 2,000번)를 Redis(enforceRateLimit)로 세려 했으나 운영 Vercel 에
--     UPSTASH_*·KV_* 환경변수가 없다(2026-12-04 이름 조회 55개). 그러면 서버 인스턴스마다 메모리로 따로 세어
--     상한이 되지 않는다. → 번역 서비스(유료)를 부를 때마다 이 표에 1행을 먼저 넣고, 지난 24시간 행 수로 한도를 센다.
--     같은 행에 토큰 수를 남겨 실제 비용을 그대로 계산할 수 있다.
--
-- 저장본(post_translations)을 돌려주는 경우는 유료 호출이 없으므로 행을 넣지 않는다.
-- ※ 운영 적용은 Owner 승인 뒤에만. 적용 전에는 API 가 503 translation_unavailable(번역 서비스 호출 없음).
--
-- 적용 전 확인: select to_regclass('public.post_translation_calls');  -- null
-- 되돌리기: drop table if exists public.post_translation_calls;
-- =============================================================================

create table if not exists public.post_translation_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  domain text not null check (domain in ('community', 'trade')),
  post_id uuid not null,
  target_lang text not null check (target_lang in ('ko', 'en')),
  -- reserved: 호출 직전 기록(한도에 바로 셈) · ok: 번역 성공 · failed: 번역 서비스 실패
  status text not null default 'reserved' check (status in ('reserved', 'ok', 'failed')),
  model text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists post_translation_calls_user_created_idx
  on public.post_translation_calls (user_id, created_at desc);
create index if not exists post_translation_calls_created_idx
  on public.post_translation_calls (created_at desc);

comment on table public.post_translation_calls is
  '게시물 번역 서비스(유료) 호출 1번 = 1행. 하루 한도(지난 24시간 행 수)·토큰 비용 집계. service_role 전용.';

alter table public.post_translation_calls enable row level security;
revoke all on table public.post_translation_calls from anon, authenticated;
grant select, insert, update on table public.post_translation_calls to service_role;

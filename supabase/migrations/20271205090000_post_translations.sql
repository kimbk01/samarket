-- =============================================================================
-- 게시물 번역 보기 — 번역 결과 저장 (정보 공유 글 · 마켓 글)
-- 설계: docs/audit/post-auto-translation-design-2026-12-04.md §5 (Owner 「Haiku 5.5로 버튼 번역 구현 진행해」 2026-12-04)
--
-- ※ 운영 적용은 Owner 「DB 적용 승인」 뒤에만 (AGENTS.md 개발 프로세스 2번). 파일만 추가한다.
-- ※ 적용 전에는 웹 API 가 번역 결과를 저장·재사용하지 못하고 503 `translation_unavailable` 로 멈춘다(번역 서비스도 부르지 않음).
--
-- 구조
--   글 하나 × 목표 언어(ko·en) = 1행. 처음 「번역 보기」를 누른 회원이 있을 때 서버가 번역해 넣고,
--   같은 글·같은 언어를 보는 다음 사람은 이 행을 그대로 받는다(번역 서비스 다시 부르지 않음).
--   source_hash = 번역할 때의 원문 지문. 글이 수정되면 지문이 달라져 다음에 누를 때 다시 번역해 덮어쓴다.
--   글 표마다 FK 를 따로 두어 글이 지워지면 번역도 같이 지워진다(on delete cascade). 한 행은 둘 중 하나만 가리킨다.
--   RLS 켬 · 정책 없음 → service_role(서버 API)만 읽고 쓴다. 보는 자격은 API 가 상세 화면과 같은 함수로 확인한다.
--
-- 적용 전 확인 (읽기 전용 · 따로 실행):
--   begin read only;
--   select to_regclass('public.post_translations') as should_be_null;
--   select table_name, data_type from information_schema.columns
--    where table_schema = 'public' and table_name in ('posts', 'community_posts') and column_name = 'id';  -- 기대: 둘 다 uuid
--   rollback;
--
-- 되돌리기: drop table if exists public.post_translations;  (번역 결과만 사라짐 — 다음에 누르면 다시 번역)
-- =============================================================================

create table if not exists public.post_translations (
  id uuid primary key default gen_random_uuid(),
  community_post_id uuid references public.community_posts (id) on delete cascade,
  trade_post_id uuid references public.posts (id) on delete cascade,
  target_lang text not null check (target_lang in ('ko', 'en')),
  source_lang text not null check (source_lang in ('ko', 'en', 'other')),
  source_hash text not null check (length(source_hash) between 16 and 128),
  -- { "title": text, "content": text, "contentBlocks": [...] | null } — 상세 화면이 원문 대신 그리는 값
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  model text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint post_translations_one_target check (num_nonnulls(community_post_id, trade_post_id) = 1),
  -- NULL 은 서로 다르게 보므로 다른 종류 글의 행과 겹치지 않는다 → upsert onConflict 로 쓴다
  constraint post_translations_community_lang_key unique (community_post_id, target_lang),
  constraint post_translations_trade_lang_key unique (trade_post_id, target_lang)
);

comment on table public.post_translations is
  '게시물 「번역 보기」 결과 — 글 × 목표 언어 1행, 원문 지문(source_hash)이 같을 때만 재사용. service_role 전용.';

alter table public.post_translations enable row level security;
revoke all on table public.post_translations from anon, authenticated;
grant select, insert, update, delete on table public.post_translations to service_role;

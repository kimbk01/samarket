-- 디픽 인트로 결함 2 (2026-11-30 · Owner 「계획안대로 진행」 · docs/audit/dipick-intro-defects-apply-plan-2026-11-30.md)
-- 인트로 소재 언어 — 'all' = 모든 언어(기존 행 전부), 'ko' = 한국어 화면에만, 'en' = 영어 화면에만.
-- 덧붙이기만 한다. 앱(웹 발견)이 앱 언어와 맞는 소재만 네이티브에 넘긴다.
-- 코드는 이 열이 없어도 동작한다(읽기 = 'all' · 'all' 이 아닌 언어 저장만 `locale_column_missing`).

alter table public.launch_intro_creatives
  add column if not exists locale text not null default 'all';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'launch_intro_creatives_locale_check'
      and conrelid = 'public.launch_intro_creatives'::regclass
  ) then
    alter table public.launch_intro_creatives
      add constraint launch_intro_creatives_locale_check check (locale in ('all', 'ko', 'en'));
  end if;
end $$;

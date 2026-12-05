-- 정보 공유 어드민 — 조회수·공감 「선택 후 랜덤 더하기」·「기존 수에 더하기」 (docs/audit/info-share-read-audit-2026-12-05.md §8)
-- Owner 지시: 숫자를 직접 정하지 않는다 · 기존 조회수에 플러스 · 랜덤으로 올리고 내리기.
-- 원칙: 실제 수(view_count·like_count)는 기존 트리거·함수가 계속 올린다 — 여기서 손대지 않는다.
--       어드민이 더한 수는 *_added 에 따로 쌓고, 앱 표시 = 실제 + 더한 수(계산 열 display_*).
--       빼기는 더한 수 안에서만(0 아래로 안 내려감 → 실제 수 아래로 안 내려감).
--
-- 롤백:
--   DROP FUNCTION IF EXISTS public.admin_add_community_post_counts(uuid, jsonb, text);
--   DROP TABLE IF EXISTS public.community_post_count_adjustments;
--   ALTER TABLE public.community_posts DROP COLUMN IF EXISTS display_view_count, DROP COLUMN IF EXISTS display_like_count,
--     DROP COLUMN IF EXISTS view_count_added, DROP COLUMN IF EXISTS like_count_added;

alter table public.community_posts
  add column if not exists view_count_added integer not null default 0,
  add column if not exists like_count_added integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'community_posts_view_count_added_nonneg') then
    alter table public.community_posts add constraint community_posts_view_count_added_nonneg check (view_count_added >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'community_posts_like_count_added_nonneg') then
    alter table public.community_posts add constraint community_posts_like_count_added_nonneg check (like_count_added >= 0);
  end if;
end $$;

alter table public.community_posts
  add column if not exists display_view_count integer
    generated always as (coalesce(view_count, 0) + view_count_added) stored,
  add column if not exists display_like_count integer
    generated always as (coalesce(like_count, 0) + like_count_added) stored;

create index if not exists idx_community_posts_display_view_count
  on public.community_posts (display_view_count desc, created_at desc);
create index if not exists idx_community_posts_display_like_count
  on public.community_posts (display_like_count desc, created_at desc);

-- 더한 기록 (어드민 글 상세 「더한 기록」)
create table if not exists public.community_post_count_adjustments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts (id) on delete cascade,
  actor_id uuid,
  view_delta integer not null default 0,
  like_delta integer not null default 0,
  view_added_after integer not null,
  like_added_after integer not null,
  reason text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_community_post_count_adjustments_post
  on public.community_post_count_adjustments (post_id, created_at desc);
alter table public.community_post_count_adjustments enable row level security;
revoke all on public.community_post_count_adjustments from anon, authenticated;

-- p_items = [{ "post_id": uuid, "view_delta": int, "like_delta": int }, …] — 화면 미리보기 숫자 그대로 적용.
-- 음수(빼기)는 더한 수 안에서만: 더한 수보다 크게 빼면 0 까지만 뺀다(실제 적용 수를 결과에 돌려준다).
create or replace function public.admin_add_community_post_counts(p_actor_id uuid, p_items jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_item jsonb;
  v_post_id uuid;
  v_vd integer;
  v_ld integer;
  v_row record;
  v_new_v integer;
  v_new_l integer;
  v_out jsonb := '[]'::jsonb;
begin
  if v_reason = '' then raise exception 'reason_required' using errcode = 'P0001'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'items_required' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'too_many_items' using errcode = 'P0001'; end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_post_id := (v_item->>'post_id')::uuid;
    v_vd := coalesce((v_item->>'view_delta')::integer, 0);
    v_ld := coalesce((v_item->>'like_delta')::integer, 0);
    if abs(v_vd) > 100000 or abs(v_ld) > 100000 then raise exception 'delta_too_large' using errcode = 'P0001'; end if;
    if v_vd = 0 and v_ld = 0 then continue; end if;

    select id, view_count, like_count, view_count_added, like_count_added
      into v_row from public.community_posts where id = v_post_id for update;
    if not found then raise exception 'post_not_found' using errcode = 'P0001'; end if;

    v_new_v := greatest(0, v_row.view_count_added + v_vd);
    v_new_l := greatest(0, v_row.like_count_added + v_ld);
    update public.community_posts
       set view_count_added = v_new_v, like_count_added = v_new_l
     where id = v_post_id;

    insert into public.community_post_count_adjustments
      (post_id, actor_id, view_delta, like_delta, view_added_after, like_added_after, reason)
    values (v_post_id, p_actor_id, v_new_v - v_row.view_count_added, v_new_l - v_row.like_count_added,
            v_new_v, v_new_l, v_reason);

    insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json)
    values ('admin', p_actor_id, 'community_post', v_post_id::text, 'community_post.counts_add',
            jsonb_build_object('view_count_added', v_row.view_count_added, 'like_count_added', v_row.like_count_added),
            jsonb_build_object('view_count_added', v_new_v, 'like_count_added', v_new_l, 'reason', v_reason));

    v_out := v_out || jsonb_build_object(
      'post_id', v_post_id,
      'view_delta', v_new_v - v_row.view_count_added,
      'like_delta', v_new_l - v_row.like_count_added,
      'display_view_count', coalesce(v_row.view_count, 0) + v_new_v,
      'display_like_count', coalesce(v_row.like_count, 0) + v_new_l);
  end loop;
  return jsonb_build_object('ok', true, 'items', v_out);
end;
$function$;
revoke all on function public.admin_add_community_post_counts(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_add_community_post_counts(uuid, jsonb, text) to service_role;

-- 정보 공유 글 — 회원 탈퇴 시 관리자 숨김 (docs/audit/info-share-read-audit-2026-12-05.md §5 R10 · §6 「탈퇴 작성자」)
-- 거래 글 규칙(20271202260000 M2 trade_posts_hide_on_member_withdraw · #812)과 같은 방식:
--   탈퇴(status → deleted 또는 deleted_at 채움) 순간, 공개(active) 글을 hidden 으로 · 사유 「작성자 탈퇴」 · audit_logs 기록.
-- 이미 탈퇴한 회원의 공개 글(운영 2026-12-05 확인 5개)은 아래 1회 정리로 같은 처리.
--
-- 롤백(트리거만): DROP TRIGGER IF EXISTS trg_profiles_withdraw_hides_community_posts ON public.profiles;
--                 DROP TRIGGER IF EXISTS trg_profiles_delete_hides_community_posts ON public.profiles;
--                 DROP FUNCTION IF EXISTS public.community_posts_hide_on_member_withdraw();
-- 1회 정리 되돌리기: audit_logs action = 'community_post.status_hidden' and after_json->>'source' = 'member_withdraw' 의 target_id 를 active 로.

create or replace function public.community_posts_hide_for_withdrawn_member(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  r record;
  n integer := 0;
begin
  for r in
    update public.community_posts
       set status = 'hidden',
           moderated_by = null,
           moderated_at = now(),
           moderation_reason = '작성자 탈퇴',
           updated_at = now()
     where user_id = p_user_id
       and status = 'active'
    returning id
  loop
    n := n + 1;
    insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json)
    values ('system', null, 'community_post', r.id::text, 'community_post.status_hidden',
            jsonb_build_object('status', 'active'),
            jsonb_build_object('status', 'hidden', 'reason', '작성자 탈퇴', 'source', 'member_withdraw', 'user_id', p_user_id));
  end loop;
  return n;
end;
$function$;
revoke all on function public.community_posts_hide_for_withdrawn_member(uuid) from public, anon, authenticated;

create or replace function public.community_posts_hide_on_member_withdraw()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  perform public.community_posts_hide_for_withdrawn_member(case when tg_op = 'DELETE' then old.id else new.id end);
  return null;
end;
$function$;
revoke all on function public.community_posts_hide_on_member_withdraw() from public, anon, authenticated;

drop trigger if exists trg_profiles_delete_hides_community_posts on public.profiles;
create trigger trg_profiles_delete_hides_community_posts
  after delete on public.profiles
  for each row execute function public.community_posts_hide_on_member_withdraw();

drop trigger if exists trg_profiles_withdraw_hides_community_posts on public.profiles;
create trigger trg_profiles_withdraw_hides_community_posts
  after update of status, deleted_at on public.profiles
  for each row
  when ((new.status = 'deleted' and old.status is distinct from 'deleted')
        or (new.deleted_at is not null and old.deleted_at is null))
  execute function public.community_posts_hide_on_member_withdraw();

-- 1회 정리: 이미 탈퇴한 회원의 공개 글
select public.community_posts_hide_for_withdrawn_member(pr.id)
  from public.profiles pr
 where pr.status = 'deleted' or pr.deleted_at is not null;

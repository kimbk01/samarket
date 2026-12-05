-- 앱 스토어 리뷰 요청 — 독립 감사 3차 (Owner 2026-12-06 「구현·DB 적용 진행」)
-- 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md §10-10
--
-- 1) 선점 토큰은 해시만 저장한다. 사용자는 자기 user_settings 행을 읽을 수 있으므로(RLS select own) 원래 토큰을 두면
--    직접 /release 에 보내 자기 기록을 지울 수 있었다. 해시만 있으면 기기가 가진 원래 토큰 없이는 되돌릴 수 없다.
-- 2) 앱 사용자(anon·authenticated)는 리뷰 기록이 있는 자기 행을 지울 수 없다(upsert 정책이 FOR ALL 이라 DELETE 도 열려 있었음).

create or replace function public.app_review_token_digest(p_token uuid)
returns uuid
language sql
immutable
strict
set search_path = public, pg_temp
as $$
  select substr(encode(sha256(convert_to(p_token::text, 'UTF8')), 'hex'), 1, 32)::uuid
$$;

revoke all on function public.app_review_token_digest(uuid) from public;
revoke all on function public.app_review_token_digest(uuid) from anon, authenticated;
grant execute on function public.app_review_token_digest(uuid) to service_role;

comment on column public.user_settings.app_review_claim_token is
  '리뷰 요청 선점 토큰의 해시(app_review_token_digest). 원래 토큰은 그 기기만 안다 — 되돌림(release_app_review_prompt)에 쓴다.';

create or replace function public.claim_app_review_prompt(p_user_id uuid, p_platform text, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_created timestamptz;
  v_deleted timestamptz;
  v_deletion_requested timestamptz;
  v_country text;
  v_claimed int := 0;
  v_prompted timestamptz;
  v_token uuid;
  v_digest uuid;
begin
  if p_user_id is null or p_token is null or p_platform is null or p_platform not in ('android', 'ios') then
    return jsonb_build_object('result', 'invalid');
  end if;
  v_digest := public.app_review_token_digest(p_token);

  select created_at, deleted_at, deletion_requested_at, nullif(btrim(preferred_country), '')
    into v_created, v_deleted, v_deletion_requested, v_country
    from public.profiles
   where id = p_user_id;

  if not found or v_created is null or v_deleted is not null or v_deletion_requested is not null then
    return jsonb_build_object('result', 'ineligible');
  end if;
  if v_created > now() - interval '7 days' then
    return jsonb_build_object('result', 'too_new', 'eligible_at', v_created + interval '7 days');
  end if;

  insert into public.user_settings as us
    (user_id, preferred_country, app_review_prompted_at, app_review_prompt_platform, app_review_claim_token, updated_at)
  values (p_user_id, coalesce(v_country, 'PH'), now(), p_platform, v_digest, now())
  on conflict (user_id) do update
    set app_review_prompted_at = now(),
        app_review_prompt_platform = excluded.app_review_prompt_platform,
        app_review_claim_token = excluded.app_review_claim_token,
        updated_at = now()
    where us.app_review_prompted_at is null;

  get diagnostics v_claimed = row_count;
  if v_claimed = 1 then
    return jsonb_build_object('result', 'claimed');
  end if;

  select app_review_prompted_at, app_review_claim_token
    into v_prompted, v_token
    from public.user_settings
   where user_id = p_user_id;

  if v_token is not null and v_token = v_digest then
    return jsonb_build_object('result', 'claimed');
  end if;
  if v_prompted is not null and v_prompted > now() - interval '25 hours' then
    return jsonb_build_object('result', 'recent', 'eligible_at', v_prompted + interval '25 hours');
  end if;
  return jsonb_build_object('result', 'already');
end;
$$;

revoke all on function public.claim_app_review_prompt(uuid, text, uuid) from public;
revoke all on function public.claim_app_review_prompt(uuid, text, uuid) from anon, authenticated;
grant execute on function public.claim_app_review_prompt(uuid, text, uuid) to service_role;

create or replace function public.release_app_review_prompt(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_released int := 0;
begin
  if p_token is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  update public.user_settings
     set app_review_prompted_at = null,
         app_review_prompt_platform = null,
         app_review_claim_token = null,
         updated_at = now()
   where app_review_claim_token = public.app_review_token_digest(p_token);
  get diagnostics v_released = row_count;
  if v_released >= 1 then
    return jsonb_build_object('result', 'released');
  end if;
  return jsonb_build_object('result', 'not_found');
end;
$$;

revoke all on function public.release_app_review_prompt(uuid) from public;
revoke all on function public.release_app_review_prompt(uuid) from anon, authenticated;
grant execute on function public.release_app_review_prompt(uuid) to service_role;

create or replace function public.guard_app_review_prompt_row_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated')
     and (old.app_review_prompted_at is not null or old.app_review_claim_token is not null) then
    raise exception 'app_review_prompt row is server-managed' using errcode = '42501';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_guard_app_review_prompt_row_delete on public.user_settings;
create trigger trg_guard_app_review_prompt_row_delete
  before delete on public.user_settings
  for each row execute function public.guard_app_review_prompt_row_delete();

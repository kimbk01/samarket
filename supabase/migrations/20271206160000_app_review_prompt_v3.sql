-- 앱 스토어 리뷰 요청 v3.1 — 선점 토큰·되돌림 (Owner 2026-12-06 「구현·DB 적용 진행」)
-- 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md §10-7
--
-- 기기가 먼저 만든 토큰으로 선점하고, 폰이 창을 띄우지 않았을 때(통화·벨·요청 실패) 그 토큰으로만 기록을 되돌린다.
-- 스토어 API 는 창이 실제로 떴는지 알려 주지 않으므로, 판단할 수 없을 때는 되돌리지 않는다(두 번 묻지 않음 우선).

alter table public.user_settings
  add column if not exists app_review_claim_token uuid;

comment on column public.user_settings.app_review_claim_token is
  '리뷰 요청 선점 토큰(기기가 만든 값). 그 기기만 되돌림(release_app_review_prompt)에 쓴다.';

drop function if exists public.claim_app_review_prompt(uuid, text);
drop function if exists public.claim_app_review_prompt(uuid, text, uuid);

/**
 * 계정당 1번 선점. 서버 API(/api/me/app-review/claim)만 service_role 로 부른다.
 * 반환 {result, eligible_at}
 * - claimed  : 이 토큰으로 기록함(같은 토큰으로 다시 부르면 다시 claimed — 응답 유실 뒤 재시도) → 앱이 창을 부른다
 * - recent   : 다른 토큰이 25시간 안에 선점(아직 띄우는 중일 수 있음) → 25시간 뒤 다시 확인
 * - already  : 이미 기록됨 → 다시 묻지 않는다(기기는 30일 뒤 한 번 더 확인)
 * - too_new  : 가입 7일 미만 → eligible_at 이후
 * - ineligible / invalid : 탈퇴(요청)·프로필 없음 / 잘못된 입력
 */
create function public.claim_app_review_prompt(p_user_id uuid, p_platform text, p_token uuid)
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
begin
  if p_user_id is null or p_token is null or p_platform is null or p_platform not in ('android', 'ios') then
    return jsonb_build_object('result', 'invalid');
  end if;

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

  -- 행이 없던 계정: 국가는 GET /api/me/settings 의 프로필 대체값과 같게 넣는다(기본값 PH 로 바뀌지 않게)
  insert into public.user_settings as us
    (user_id, preferred_country, app_review_prompted_at, app_review_prompt_platform, app_review_claim_token, updated_at)
  values (p_user_id, coalesce(v_country, 'PH'), now(), p_platform, p_token, now())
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

  if v_token is not null and v_token = p_token then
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

/**
 * 되돌림 — 폰이 창을 띄우지 않았다고 확인됐을 때만, 선점한 그 토큰으로만 기록을 비운다.
 * 반환 {result}: released | not_found(토큰이 다르거나 기록 없음 — 이미 다른 기기가 띄운 기록은 못 지움) | invalid
 */
drop function if exists public.release_app_review_prompt(uuid, uuid);
create function public.release_app_review_prompt(p_user_id uuid, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_released int := 0;
begin
  if p_user_id is null or p_token is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  update public.user_settings
     set app_review_prompted_at = null,
         app_review_prompt_platform = null,
         app_review_claim_token = null,
         updated_at = now()
   where user_id = p_user_id
     and app_review_claim_token = p_token;
  get diagnostics v_released = row_count;
  if v_released = 1 then
    return jsonb_build_object('result', 'released');
  end if;
  return jsonb_build_object('result', 'not_found');
end;
$$;

revoke all on function public.release_app_review_prompt(uuid, uuid) from public;
revoke all on function public.release_app_review_prompt(uuid, uuid) from anon, authenticated;
grant execute on function public.release_app_review_prompt(uuid, uuid) to service_role;

-- 기록 보호: 앱 사용자(anon·authenticated)는 리뷰 기록 세 열을 직접 쓰거나 지울 수 없다.
create or replace function public.guard_app_review_prompt_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.app_review_prompted_at is not null
       or new.app_review_prompt_platform is not null
       or new.app_review_claim_token is not null then
      raise exception 'app_review_prompt columns are server-managed' using errcode = '42501';
    end if;
  elsif new.app_review_prompted_at is distinct from old.app_review_prompted_at
     or new.app_review_prompt_platform is distinct from old.app_review_prompt_platform
     or new.app_review_claim_token is distinct from old.app_review_claim_token then
    raise exception 'app_review_prompt columns are server-managed' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_app_review_prompt_columns on public.user_settings;
create trigger trg_guard_app_review_prompt_columns
  before insert or update of app_review_prompted_at, app_review_prompt_platform, app_review_claim_token on public.user_settings
  for each row execute function public.guard_app_review_prompt_columns();

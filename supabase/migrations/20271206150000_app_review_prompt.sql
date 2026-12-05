-- 앱 스토어 리뷰 요청 — 계정당 평생 1번 (Owner 2026-12-05 「매번 나오면 안되는 부분이고 리뷰는 아이디당 한번」, 「구현·DB 적용 진행」)
-- 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md §4-4
--
-- user_settings 에 「물은 날·플랫폼」을 계정 단위로 남기고, 선점 함수가 한 번만 true 를 돌려준다.
-- 앱은 true 를 받았을 때만 스토어 시스템 리뷰 창을 부른다 (두 기기 동시 호출도 한쪽만 true).

alter table public.user_settings
  add column if not exists app_review_prompted_at timestamptz,
  add column if not exists app_review_prompt_platform text;

alter table public.user_settings
  drop constraint if exists user_settings_app_review_prompt_platform_check;
alter table public.user_settings
  add constraint user_settings_app_review_prompt_platform_check
  check (app_review_prompt_platform is null or app_review_prompt_platform in ('android', 'ios'));

comment on column public.user_settings.app_review_prompted_at is
  '스토어 리뷰 창을 요청한 시각(계정당 평생 1번). 채워지면 다시 묻지 않는다. claim_app_review_prompt 만 쓴다.';
comment on column public.user_settings.app_review_prompt_platform is
  '리뷰 창을 요청한 플랫폼 android|ios.';

/**
 * 계정당 1번 선점. 서버 API(/api/me/app-review/claim)만 service_role 로 부른다.
 * 반환 {result, eligible_at}
 * - claimed  : 기록이 비어 있어 지금 시각으로 채움(행이 없으면 만든다) → 앱이 시스템 리뷰 창을 부른다
 * - already  : 이미 기록됨(다른 기기 포함) → 다시 묻지 않는다
 * - too_new  : 가입 7일 미만 → eligible_at 이후 다시 시도
 * - ineligible / invalid : 탈퇴(요청)·프로필 없음 / 잘못된 입력
 */
drop function if exists public.claim_app_review_prompt(uuid, text);
create function public.claim_app_review_prompt(p_user_id uuid, p_platform text)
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
begin
  if p_user_id is null or p_platform is null or p_platform not in ('android', 'ios') then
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
  insert into public.user_settings as us (user_id, preferred_country, app_review_prompted_at, app_review_prompt_platform, updated_at)
  values (p_user_id, coalesce(v_country, 'PH'), now(), p_platform, now())
  on conflict (user_id) do update
    set app_review_prompted_at = now(),
        app_review_prompt_platform = excluded.app_review_prompt_platform,
        updated_at = now()
    where us.app_review_prompted_at is null;

  get diagnostics v_claimed = row_count;
  if v_claimed = 1 then
    return jsonb_build_object('result', 'claimed');
  end if;
  return jsonb_build_object('result', 'already');
end;
$$;

revoke all on function public.claim_app_review_prompt(uuid, text) from public;
revoke all on function public.claim_app_review_prompt(uuid, text) from anon, authenticated;
grant execute on function public.claim_app_review_prompt(uuid, text) to service_role;

-- 기록 보호: 앱 사용자(anon·authenticated)는 리뷰 요청 기록 두 열을 직접 쓰거나 지울 수 없다.
-- 선점 함수(security definer, 소유자 권한)·service_role 만 바꾼다. (재감사 2026-12-06)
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
    if new.app_review_prompted_at is not null or new.app_review_prompt_platform is not null then
      raise exception 'app_review_prompt columns are server-managed' using errcode = '42501';
    end if;
  elsif new.app_review_prompted_at is distinct from old.app_review_prompted_at
     or new.app_review_prompt_platform is distinct from old.app_review_prompt_platform then
    raise exception 'app_review_prompt columns are server-managed' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_app_review_prompt_columns on public.user_settings;
create trigger trg_guard_app_review_prompt_columns
  before insert or update of app_review_prompted_at, app_review_prompt_platform on public.user_settings
  for each row execute function public.guard_app_review_prompt_columns();

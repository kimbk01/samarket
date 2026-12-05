-- 앱 스토어 리뷰 요청 v3.1 감사 보완 — 되돌림은 토큰만 일치하면 된다 (Owner 2026-12-06 「구현·DB 적용 진행」)
-- 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md §10-9
--
-- 계정 X 가 선점한 뒤 앱이 꺼지고 같은 폰에 계정 Y 가 로그인하면, X 의 진행 중 기록을 되돌릴 세션이 없어
-- X 의 기회가 사라지고 Y 도 막혔다. 토큰(uuid)은 그 폰만 아는 값이라, 토큰 일치만으로 되돌려도 다른 계정 기록을 건드릴 수 없다.

drop function if exists public.release_app_review_prompt(uuid, uuid);
drop function if exists public.release_app_review_prompt(uuid);

create function public.release_app_review_prompt(p_token uuid)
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
   where app_review_claim_token = p_token;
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

create index if not exists user_settings_app_review_claim_token_idx
  on public.user_settings (app_review_claim_token)
  where app_review_claim_token is not null;

-- 회원 목록 칩 숫자 한 번에 세기 (관리자 재감사 v2 §5-5 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: GET /api/admin/users 가 칩 숫자 7개를 profiles count exact 로 따로 셌다(요청당 Supabase 17.7회 중 7회).
-- 지금: 같은 조건을 count(*) filter 로 한 번에 센다. 판정은 예전 PostgREST 거름(lib/admin-users/admin-member-list-query.ts)과 같다.
--   - 검색: 닉네임·표시 이름·아이디·기본 아이디·username·email·phone(·auth_login_email) ilike '%검색어%' 또는 매장/SNS 검색으로 찾은 회원 id.
--     uuid 검색이면 id = 검색어 또는 그 매장 소유자 id.
--   - 가입일: created_at ∈ [p_joined_from, p_joined_to) (PHT 날짜 경계는 앱이 계산).
--   - 매장 운영 = stores.owner_user_id 가 이 회원인 행이 있음 · 관리자 = 활성 admin_memberships 행 있음(역할 무관 — 예전 거름과 같음).
--   - 상태 칩: adminMemberStatusFilterOps 와 같은 식(status null 은 not in 에서 빠지는 것까지 같음).
-- 동등성 증명: 로컬 Postgres 16 에 시험 픽스처(회원 14명 × 상태·매장·관리자·가입 방식 조합)를 넣고 예전 거름을 SQL 로 옮긴 식과
--   이 함수 결과를 검색어 9종 × 가입일 3종 = 27조합에서 비교 — 불일치 0. 앱 응답 동일은 vitest
--   lib/admin/__tests__/admin-users-list-call-budget.test.ts (고치기 전 응답 스냅샷과 같음).
-- 운영 영향: 새 함수 추가만(읽기 전용, STABLE). 기존 함수·표 변경 없음. 실행 권한 service_role 만.

create or replace function public.admin_member_list_counts(
  p_search text default '',
  p_search_uuid uuid default null,
  p_extra_ids uuid[] default '{}'::uuid[],
  p_include_auth_login_email boolean default true,
  p_joined_from timestamptz default null,
  p_joined_to timestamptz default null
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select
      p.status,
      p.member_status,
      p.deleted_at,
      exists (select 1 from public.stores s where s.owner_user_id = p.id) as has_store,
      exists (select 1 from public.admin_memberships m where m.user_id = p.id and m.status = 'active') as is_admin
    from public.profiles p
    where (p_joined_from is null or p.created_at >= p_joined_from)
      and (p_joined_to is null or p.created_at < p_joined_to)
      and (
        coalesce(p_search, '') = ''
        or (
          p_search_uuid is not null
          and (p.id = p_search_uuid or p.id = any (coalesce(p_extra_ids, '{}'::uuid[])))
        )
        or (
          p_search_uuid is null
          and (
            p.nickname ilike '%' || p_search || '%'
            or p.display_name ilike '%' || p_search || '%'
            or p.dibay_id ilike '%' || p_search || '%'
            or p.dibay_id_initial ilike '%' || p_search || '%'
            or p.username ilike '%' || p_search || '%'
            or p.email ilike '%' || p_search || '%'
            or p.phone ilike '%' || p_search || '%'
            or (p_include_auth_login_email and p.auth_login_email ilike '%' || p_search || '%')
            or p.id = any (coalesce(p_extra_ids, '{}'::uuid[]))
          )
        )
      )
  )
  select jsonb_build_object(
    'all', count(*),
    'member', count(*) filter (where not has_store and not is_admin),
    'store_manager', count(*) filter (where has_store),
    'admin', count(*) filter (where is_admin),
    'active', count(*) filter (
      where deleted_at is null
        and status not in ('deleted', 'withdrawn', 'deactivated', 'suspended', 'blocked', 'banned')
        and (member_status is null or member_status not in ('review', 'suspended', 'banned'))
    ),
    'suspended', count(*) filter (
      where deleted_at is null
        and status not in ('deleted', 'withdrawn', 'deactivated', 'blocked', 'banned')
        and (status = 'suspended' or member_status = 'suspended')
    ),
    'blocked', count(*) filter (
      where deleted_at is null
        and status not in ('deleted', 'withdrawn', 'deactivated')
        and (status = 'blocked' or status = 'banned')
    )
  )
  from base;
$$;

revoke all on function public.admin_member_list_counts(text, uuid, uuid[], boolean, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_member_list_counts(text, uuid, uuid[], boolean, timestamptz, timestamptz) to service_role;

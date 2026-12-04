-- 관리자 목록 마지막 로그인 한 번에 읽기 (관리자 재감사 v2 §5-5 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: GET /api/admin/staff 가 관리자 1명마다 auth.admin.getUserById 를 불렀다(N+1, 요청당 9.02회 = 4 + 관리자 5명).
-- 지금: auth.users.last_sign_in_at 을 user_id 배열로 한 번에 읽는다 (getUserById 의 last_sign_in_at 과 같은 칸).
-- 운영 영향: 새 함수 추가만(읽기 전용). auth 스키마 읽기라 security definer · 실행 권한 service_role 만.

create or replace function public.admin_auth_last_sign_in(p_user_ids uuid[])
returns table (user_id uuid, last_sign_in_at timestamptz)
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.id, u.last_sign_in_at
  from auth.users u
  where u.id = any (coalesce(p_user_ids, '{}'::uuid[]));
$$;

revoke all on function public.admin_auth_last_sign_in(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_auth_last_sign_in(uuid[]) to service_role;

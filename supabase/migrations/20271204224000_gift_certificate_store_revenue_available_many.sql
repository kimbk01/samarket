-- 상품권 쓸 수 있는 매출 — 매장 여러 곳 한 번에 (관리자 재감사 v2 §5-6 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: 어드민 전환·현금화 목록이 매장마다 gift_certificate_store_revenue_available(uuid) 를 따로 불렀다(쪽당 최대 매장 수만큼).
-- 지금: 배열을 받아 매장마다 같은 단건 함수를 그대로 부른다 — 계산 정의는 단건 함수 1곳(운영 현재 정의 그대로, 바꾸지 않음).
-- 운영 영향: 새 함수 추가만(읽기 전용). 실행 권한 service_role 만.

create or replace function public.gift_certificate_store_revenue_available_many(p_store_ids uuid[])
returns table (store_id uuid, available integer)
language sql
stable
security definer
set search_path = public
as $$
  select s.sid, public.gift_certificate_store_revenue_available(s.sid)
  from (select distinct unnest(coalesce(p_store_ids, '{}'::uuid[])) as sid) s
  where s.sid is not null;
$$;

revoke all on function public.gift_certificate_store_revenue_available_many(uuid[]) from public, anon, authenticated;
grant execute on function public.gift_certificate_store_revenue_available_many(uuid[]) to service_role;

-- 관리자 운영 실시간 구독 표 — 발행·관리자 SELECT 맞추기 (관리자 재감사 v2 §6-a · Owner 「전체 승인」 2026-12-04)
--
-- 앱: 관리자 Provider 가 처리 대기 레지스트리 sources ∪ 신고 대상 등록부의 표를 모두 구독한다(lib/admin/admin-ops-realtime-tables.ts).
-- 실시간 postgres_changes 는 ① 표가 supabase_realtime 발행에 있고 ② 받는 사람이 그 행을 SELECT 할 수 있을 때만(RLS) 전달된다.
-- 운영 2026-12-04 읽기 전용 조회(pg_publication_tables · pg_policy · has_table_privilege):
--   발행에 없음: store_sale_fee_obligations, coin_withdrawal_requests, community_messenger_reports, store_paid_ad_campaigns,
--     store_banner_ad_campaigns, platform_popup_owner_requests, point_promotion_orders, delivery_ad_partner_memberships,
--     platform_event_owner_requests, store_inquiries, moim_reports, chat_reports, platform_popup_campaigns, post_reports
--   관리자 SELECT 정책 없음(본인·사장님만): store_orders, community_messenger_reports, point_promotion_orders, platform_event_owner_requests,
--     store_inquiries, post_reports · 정책 자체 없음: store_paid_ad_campaigns, store_banner_ad_campaigns, moim_reports
--   chat_reports 는 옛 profiles.role(admin·master) 기준이라 admin_memberships 관리자 대부분이 못 받음.
--   moim_reports 는 authenticated 에 SELECT 권한 자체가 없음.
--
-- RLS 확인(관리자만): 새 정책은 전부 `internal.is_platform_admin(auth.uid())` (활성 admin_memberships 의 admin·super_admin) 하나.
--   기존 본인·사장님 정책은 그대로라 일반 회원이 받는 행은 바뀌지 않는다(자기 행만). 쓰기 정책은 추가하지 않는다.
--   moim_reports 의 SELECT 권한 부여도 위 관리자 정책이 걸린 상태에서만 의미가 있다(RLS 켜짐 — 운영 relrowsecurity=true 확인).
-- 운영 영향: 발행 표 14개 추가(행 변경마다 실시간 서버가 구독 관리자에게 RLS 판정 — 관리자 담당 탭만 구독, 기기당 1개),
--   관리자 SELECT 정책 10개 추가, 권한 1개. 기존 정책·표 변경 없음. 되돌리기 = 아래 정책 drop · publication drop table.
-- 적용 순서: 이 마이그레이션을 운영에 먼저 적용한 뒤 웹(Provider 구독 추가)을 반영한다.

do $$
declare
  t text;
begin
  foreach t in array array[
    'store_sale_fee_obligations',
    'coin_withdrawal_requests',
    'community_messenger_reports',
    'store_paid_ad_campaigns',
    'store_banner_ad_campaigns',
    'platform_popup_owner_requests',
    'point_promotion_orders',
    'delivery_ad_partner_memberships',
    'platform_event_owner_requests',
    'store_inquiries',
    'moim_reports',
    'chat_reports',
    'platform_popup_campaigns'
  ]
  loop
    if to_regclass('public.' || t) is not null
       and not exists (
         select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
       ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

grant select on public.moim_reports to authenticated;

-- 관리자 SELECT 정책은 처리 대기 칸의 권한 키(레지스트리 requiredPermission · 포함 규칙 finance←point)와 같은 판정으로만 연다
-- (재감사 v2 §4-3·§6-4 — 광고 권한만 있는 관리자가 주문·메신저 신고를 직접 읽지 못하게). 키 없는 칸 = 활성 관리자 전원.
-- 판정 함수는 운영 `internal.support_admin_has_support_permission` 과 같은 규칙(활성 admin_memberships · 정지 회원 제외 ·
-- 최고관리자 전부 · 권한 행 없는 관리자 = 전체 · 행이 있으면 키 중 하나)을 키 배열로 일반화한 것이다.
create or replace function internal.admin_has_any_permission(check_uid uuid, keys text[])
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select check_uid is not null
    and exists (
      select 1
      from public.admin_memberships m
      where m.user_id = check_uid
        and m.status = 'active'
        and lower(btrim(m.role)) in ('admin', 'super_admin', 'master')
        and (
          lower(btrim(m.role)) in ('super_admin', 'master')
          or not exists (
            select 1 from public.profiles pr
            where pr.id = check_uid and lower(btrim(coalesce(pr.status, ''))) = 'suspended'
          )
        )
        and (
          lower(btrim(m.role)) in ('super_admin', 'master')
          or keys is null
          or not exists (select 1 from public.admin_staff_permissions p where p.user_id = check_uid)
          or exists (
            select 1 from public.admin_staff_permissions p
            where p.user_id = check_uid
              and jsonb_typeof(p.permissions) = 'array'
              and p.permissions ?| keys
          )
        )
    );
$function$;

revoke all on function internal.admin_has_any_permission(uuid, text[]) from public;
grant execute on function internal.admin_has_any_permission(uuid, text[]) to authenticated, service_role;

do $$
declare
  r record;
begin
  -- 표 → 권한 키 (null = 활성 관리자 전원) · 레지스트리 칸과 같은 키
  for r in
    select * from (values
      ('store_orders', array['business']::text[]),
      ('community_messenger_reports', array['chats']::text[]),
      ('chat_reports', array['chats']::text[]),
      ('moim_reports', array['moim']::text[]),
      ('point_promotion_orders', null::text[]),
      ('platform_event_owner_requests', null::text[]),
      ('store_inquiries', null::text[]),
      ('store_paid_ad_campaigns', null::text[]),
      ('store_banner_ad_campaigns', null::text[])
    ) as v(tbl, keys)
  loop
    if to_regclass('public.' || r.tbl) is not null then
      execute format('drop policy if exists %I on public.%I', r.tbl || '_platform_admin_rt_select', r.tbl);
      execute format(
        'create policy %I on public.%I for select to authenticated using (internal.admin_has_any_permission(auth.uid(), %L::text[]))',
        r.tbl || '_platform_admin_rt_select', r.tbl, r.keys
      );
    end if;
  end loop;
end $$;

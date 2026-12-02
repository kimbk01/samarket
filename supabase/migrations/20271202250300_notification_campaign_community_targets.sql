-- 정보 공유 어드민 5단계 — 알림 범위판: 받는 사람 「정보 공유 회원 / 최근 활동」 + 보낸 알림 서비스 구분.
-- 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D5 · §5-3 S12 · §5-4 「알림 보내기(범위판)」 · 시안 §4-9.
-- 운영 DB 적용은 Owner 승인 후.
--
-- 1) admin_notification_campaigns.target_type CHECK — 기존 6개 값 + community_members · community_active.
--    (첫 정의 20260701100000_dibay_notification_policy_extend.sql 의 인라인 CHECK = 자동 이름
--     admin_notification_campaigns_target_type_check · 이후 마이그레이션에서 바뀐 적 없음)
-- 2) admin_notification_campaigns.service_domain — 정보 공유 범위판에서 만든 알림만 'community'.
--    예전 행·공통 화면에서 만든 행은 null (공통 목록은 그대로, 정보 공유 목록에는 안 보임).
-- 3) admin_community_campaign_audience / _count — 정보 공유 회원(글·댓글 1개 이상, 삭제 제외) 대상 계산.
--    service_role 전용. 회원 존재(profiles) 확인 · 외부 글 가져오기 계정(community_import_principal) 제외.
--    회원 상태(정지·탈퇴)는 기존 대상(all·active_users)과 같게 대상 계산에서 거르지 않는다.

alter table public.admin_notification_campaigns
  drop constraint if exists admin_notification_campaigns_target_type_check;
alter table public.admin_notification_campaigns
  add constraint admin_notification_campaigns_target_type_check check (
    target_type in (
      'all',
      'selected_users',
      'segment',
      'marketing_opt_in',
      'active_users',
      'region',
      'community_members',
      'community_active'
    )
  );

alter table public.admin_notification_campaigns
  add column if not exists service_domain text null;
alter table public.admin_notification_campaigns
  drop constraint if exists admin_notification_campaigns_service_domain_check;
alter table public.admin_notification_campaigns
  add constraint admin_notification_campaigns_service_domain_check check (
    service_domain is null or service_domain in ('community')
  );

comment on column public.admin_notification_campaigns.service_domain is
  '범위판 구분 — community = 정보 공유 › 알림 보내기에서 만든 알림. null = 공통(예전 행 포함).';

create index if not exists admin_notification_campaigns_service_domain_created_idx
  on public.admin_notification_campaigns (service_domain, created_at desc)
  where service_domain is not null;

-- 정보 공유 회원 id (오름차순 · p_after 다음부터 p_limit 개). p_active_since 가 있으면 그 시각 이후 활동만.
-- 활동 = 글 게시(published_at, 없으면 created_at) 또는 댓글 작성(created_at). status = 'deleted' 제외.
create or replace function public.admin_community_campaign_audience(
  p_active_since timestamptz default null,
  p_limit integer default 500,
  p_after uuid default null
) returns table (user_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  with acts as (
    select p.user_id
      from public.community_posts p
     where p.user_id is not null
       and p.status <> 'deleted'
       and (p_after is null or p.user_id > p_after)
       and (p_active_since is null or coalesce(p.published_at, p.created_at) >= p_active_since)
    union
    select c.user_id
      from public.community_comments c
     where c.user_id is not null
       and c.status <> 'deleted'
       and (p_after is null or c.user_id > p_after)
       and (p_active_since is null or c.created_at >= p_active_since)
  )
  select a.user_id
    from acts a
   where exists (select 1 from public.profiles pr where pr.id = a.user_id)
     and not exists (select 1 from public.community_import_principal x where x.user_id = a.user_id)
   order by a.user_id
   limit least(greatest(coalesce(p_limit, 500), 1), 1000);
$$;

create or replace function public.admin_community_campaign_audience_count(
  p_active_since timestamptz default null
) returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with acts as (
    select p.user_id
      from public.community_posts p
     where p.user_id is not null
       and p.status <> 'deleted'
       and (p_active_since is null or coalesce(p.published_at, p.created_at) >= p_active_since)
    union
    select c.user_id
      from public.community_comments c
     where c.user_id is not null
       and c.status <> 'deleted'
       and (p_active_since is null or c.created_at >= p_active_since)
  )
  select count(*)::bigint
    from acts a
   where exists (select 1 from public.profiles pr where pr.id = a.user_id)
     and not exists (select 1 from public.community_import_principal x where x.user_id = a.user_id);
$$;

revoke all on function public.admin_community_campaign_audience(timestamptz, integer, uuid) from public, anon, authenticated;
revoke all on function public.admin_community_campaign_audience_count(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_community_campaign_audience(timestamptz, integer, uuid) to service_role;
grant execute on function public.admin_community_campaign_audience_count(timestamptz) to service_role;

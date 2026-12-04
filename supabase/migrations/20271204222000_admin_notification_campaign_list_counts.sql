-- 알림 캠페인 목록 숫자 한 번에 세기 (관리자 재감사 v2 §5-5 · Owner 「전체 승인」 2026-12-04)
--
-- 예전: GET /api/admin/notification-campaigns 가 분류 숫자 5개 + 상태 탭 숫자 4개를 count exact 9회로 셌다
--       (탭 4회는 앞 단계가 끝난 뒤 차례로 — 빈 표에서도 요청당 14.56회).
-- 지금: 같은 거르기(lib/admin/notification-campaigns/campaign-list-service.ts applyListFilters·applyKindFilter)로 한 번에 센다.
--   인자 p (앱이 만든다 — campaignListCountsRpcArgs):
--     tab · status · type · aud · domain · title_pattern(ILIKE 패턴, 이스케이프 포함) ·
--     tab_statuses(앱 단일 정의 CAMPAIGN_TAB_STATUSES) · kinds(CAMPAIGN_LIST_KINDS) · counted_tabs(CAMPAIGN_COUNTED_TABS)
--   결과 { kinds: {all, notice, system, update, benefit}, tabs: {completed, in_progress, drafting, archived} }
--     kinds = 지금 탭(+상태) · 받는 사람 · 범위판 안에서 분류별 (검색어 제외) — 예전 loadCampaignKindCounts
--     tabs  = 탭마다(상태 거르기 제외) · 지금 분류 · 받는 사람 · 범위판 · 검색어 — 예전 loadCampaignTabCounts
-- 동등성 증명: 로컬 Postgres 16 에 시험 픽스처(lib/admin/notification-campaigns/__tests__/campaign-list-counts.fixture.ts, 13행)를 넣고
--   고치기 전 함수가 낸 값(fixtures/campaign-list-counts-expected.json, 질의 13종)과 이 함수 결과를 비교 — 불일치 0.
-- 운영 영향: 새 함수 3개 추가만(읽기 전용). 기존 함수·표 변경 없음. 실행 권한 service_role 만.

create or replace function public.admin_notification_campaign_tab_match(
  p_archived_at timestamptz, p_is_qa boolean, p_status text, p_tab text, p_filter_status text, p_tab_statuses jsonb
) returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_tab = 'archived' then
      p_archived_at is not null and (p_filter_status is null or p_status = p_filter_status)
    when p_tab = 'qa' then
      p_archived_at is null and p_is_qa = true and (p_filter_status is null or p_status = p_filter_status)
    else
      p_archived_at is null and p_is_qa = false
      and (
        case when p_filter_status is not null then p_status = p_filter_status
             else p_status = any (array(select jsonb_array_elements_text(coalesce(p_tab_statuses -> p_tab, '[]'::jsonb))))
        end
      )
  end;
$$;

create or replace function public.admin_notification_campaign_kind_match(
  p_type text, p_target_payload jsonb, p_kind text
) returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_kind is null then true
    when p_kind = 'benefit' then p_type = 'marketing'
    when p_kind = 'update' then
      p_type = 'system'
      and (p_target_payload ->> 'notice_category' = 'update'
           or (p_target_payload ->> 'notice_category' is null and p_target_payload ->> 'content_type' = 'update'))
    when p_kind = 'system' then
      p_type = 'system'
      and (p_target_payload ->> 'notice_category' = 'system'
           or (p_target_payload ->> 'notice_category' is null
               and (p_target_payload ->> 'content_type' is null or p_target_payload ->> 'content_type' <> 'update')))
    else p_type = p_kind
  end;
$$;

create or replace function public.admin_notification_campaign_list_counts(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prm as (
    select
      coalesce(p ->> 'tab', 'completed') as tab,
      nullif(p ->> 'status', '') as st,
      nullif(p ->> 'type', '') as ty,
      nullif(p ->> 'aud', '') as aud,
      nullif(p ->> 'domain', '') as dom,
      nullif(p ->> 'title_pattern', '') as pat,
      coalesce(p -> 'tab_statuses', '{}'::jsonb) as ts,
      array(select jsonb_array_elements_text(coalesce(p -> 'kinds', '[]'::jsonb))) as kinds,
      array(select jsonb_array_elements_text(coalesce(p -> 'counted_tabs', '[]'::jsonb))) as tabs
  ),
  c as (
    select c.archived_at, c.is_qa, c.status, c.type, c.target_payload, c.title
    from public.admin_notification_campaigns c, prm
    where (prm.aud is null or c.target_type = prm.aud)
      and (prm.dom is null or c.service_domain = prm.dom)
  )
  select jsonb_build_object(
    'kinds', (
      select jsonb_object_agg(k.kind, (
        select count(*) from c
        where public.admin_notification_campaign_tab_match(c.archived_at, c.is_qa, c.status, prm.tab, prm.st, prm.ts)
          and public.admin_notification_campaign_kind_match(c.type, c.target_payload, nullif(k.kind, 'all'))
      ))
      from prm, unnest(array['all'] || prm.kinds) as k(kind)
    ),
    'tabs', (
      select jsonb_object_agg(t.tab, (
        select count(*) from c
        where public.admin_notification_campaign_tab_match(c.archived_at, c.is_qa, c.status, t.tab, null, prm.ts)
          and public.admin_notification_campaign_kind_match(c.type, c.target_payload, prm.ty)
          and (prm.pat is null or c.title ilike prm.pat)
      ))
      from prm, unnest(prm.tabs) as t(tab)
    )
  );
$$;

revoke all on function public.admin_notification_campaign_tab_match(timestamptz, boolean, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_notification_campaign_kind_match(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.admin_notification_campaign_list_counts(jsonb) from public, anon, authenticated;
grant execute on function public.admin_notification_campaign_tab_match(timestamptz, boolean, text, text, text, jsonb) to service_role;
grant execute on function public.admin_notification_campaign_kind_match(text, jsonb, text) to service_role;
grant execute on function public.admin_notification_campaign_list_counts(jsonb) to service_role;

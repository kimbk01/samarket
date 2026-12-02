-- 알림 › 자동 알림 현황 DB 묶음 함수 시간 초과 수정 (2026-12-03 · 운영 확인에서 FAIL 발견)
-- 20271202260000 의 함수가 푸시 기록을 알림마다 lateral 로 찾았는데, notification_deliveries 의 (notification_event_id, device_id)
-- 부분 인덱스는 device_id is not null 조건이라 쓰이지 않아 알림 수만큼 표 전체를 다시 읽었다.
-- 운영 EXPLAIN ANALYZE: 30일 11,289ms(PostgREST statement timeout 57014 → 화면 「불러오지 못했습니다」) → 고친 쿼리 90일 29ms.
-- 결과 칸·권한은 그대로(create or replace). 인덱스는 20271202260000 그대로.

create or replace function public.admin_notification_auto_status_groups(p_since timestamptz)
returns table (
  source text,
  recipient_id uuid,
  type text,
  p_kind text,
  p_role text,
  p_campaign text,
  p_preview text,
  p_legacy text,
  m_kind text,
  m_role text,
  total bigint,
  read_count bigint,
  push_sent bigint,
  push_failed bigint,
  last_at timestamptz
)
language sql
stable
set search_path = public
as $$
  with ev as (
    select
      e.id,
      e.user_id,
      e.type,
      e.unread,
      e.created_at,
      e.display_payload ->> 'kind' as p_kind,
      e.display_payload ->> 'receiverRole' as p_role,
      e.display_payload ->> 'campaignType' as p_campaign,
      e.display_payload ->> 'previewKind' as p_preview,
      e.display_payload ->> 'legacyNotificationType' as p_legacy,
      (e.display_payload -> 'legacyMeta') ->> 'kind' as m_kind,
      (e.display_payload -> 'legacyMeta') ->> 'receiverRole' as m_role
    from public.notification_events e
    where e.created_at >= p_since
  ),
  d as (
    -- 푸시 기록을 한 번만 읽어 알림별로 센다(해시 조인). 알림마다 따로 찾으면 맞는 인덱스가 없어
    -- 푸시 표 전체를 알림 수만큼 다시 읽었다(운영 30일 11.3초 → PostgREST 시간 제한 초과).
    select
      nd.notification_event_id as event_id,
      count(*) filter (where nd.status = 'sent') as sent,
      count(*) filter (where nd.status = 'failed') as failed
    from public.notification_deliveries nd
    where nd.notification_event_id in (select ev.id from ev)
    group by nd.notification_event_id
  ),
  ev_push as (
    select
      ev.*,
      coalesce(d.sent, 0) as sent,
      coalesce(d.failed, 0) as failed
    from ev
    left join d on d.event_id = ev.id
  ),
  adm as (
    select
      a.id,
      a.recipient_admin_id,
      a.kind,
      a.read_at,
      a.created_at,
      p.status as push_status
    from public.admin_notifications a
    left join public.admin_notification_push_deliveries p on p.notification_id = a.id
    where a.created_at >= p_since
  )
  select
    'member'::text,
    ev_push.user_id,
    ev_push.type,
    ev_push.p_kind,
    ev_push.p_role,
    ev_push.p_campaign,
    ev_push.p_preview,
    ev_push.p_legacy,
    ev_push.m_kind,
    ev_push.m_role,
    count(*)::bigint,
    count(*) filter (where ev_push.unread = false)::bigint,
    sum(ev_push.sent)::bigint,
    sum(ev_push.failed)::bigint,
    max(ev_push.created_at)
  from ev_push
  group by
    ev_push.user_id, ev_push.type, ev_push.p_kind, ev_push.p_role, ev_push.p_campaign,
    ev_push.p_preview, ev_push.p_legacy, ev_push.m_kind, ev_push.m_role
  union all
  select
    'admin'::text,
    adm.recipient_admin_id,
    adm.kind,
    null, null, null, null, null, null, null,
    count(*)::bigint,
    count(*) filter (where adm.read_at is not null)::bigint,
    count(*) filter (where adm.push_status = 'sent')::bigint,
    count(*) filter (where adm.push_status = 'dead')::bigint,
    max(adm.created_at)
  from adm
  group by adm.recipient_admin_id, adm.kind;
$$;

comment on function public.admin_notification_auto_status_groups(timestamptz) is
  '알림 › 자동 알림 현황 — 기간 안 알림을 회원×종류(type + 항목 판정 7칸)로 묶은 수. 항목 판정은 앱(TS). service_role 전용.';

revoke all on function public.admin_notification_auto_status_groups(timestamptz) from public;
revoke all on function public.admin_notification_auto_status_groups(timestamptz) from anon, authenticated;
grant execute on function public.admin_notification_auto_status_groups(timestamptz) to service_role;

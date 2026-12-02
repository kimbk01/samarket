-- 알림 › 자동 알림 현황 · 발송 내역 — DB 집계·인덱스 (알림 1단계 재감사 2026-12-02 · Owner 「DB 적용 진행」)
--
-- 1) admin_notification_auto_status_groups(p_since)
--    예전: 기간 안 notification_events·notification_deliveries·admin_notifications·admin_notification_push_deliveries 행을
--    1,000행씩 전부 읽어 JS 에서 셈 → 알림이 늘면 쪽 수(=호출 수)·전송량이 함께 늘었다.
--    이제: 회원 1명 × 알림 종류(type + 항목 판정에 쓰는 display_payload 7칸)마다 1행으로 DB 에서 묶어 돌려준다.
--    항목 판정(`resolveNotificationItem`)은 TS 그대로 — SQL 에 판정 규칙을 두 벌 두지 않는다.
--    받은 사람 수는 TS 가 user_id 를 항목별로 중복 없이 센다(같은 회원이 여러 종류 행에 나와도 한 명).
--    푸시는 알림 id 로 잇는다(notification_deliveries_event_device_uidx 사용) — 예전 「같은 기간 푸시 행」과 같은 결과.
-- 2) notification_events(created_at desc) — 위 기간 조건.
-- 3) 발송 내역 부분 인덱스 2개 — 앱 업데이트 안내(display_payload->legacyMeta->>kind = 'app_release') · 시험 푸시(dedupe_key like 'admin-test:%').
--    둘 다 매 요청 notification_events 전체를 읽던 조건(운영 EXPLAIN Seq Scan).

create index if not exists notification_events_created_at_idx
  on public.notification_events using btree (created_at desc);

create index if not exists notification_events_app_release_created_idx
  on public.notification_events using btree (created_at desc)
  where ((display_payload -> 'legacyMeta') ->> 'kind') = 'app_release';

create index if not exists notification_events_admin_test_created_idx
  on public.notification_events using btree (created_at desc)
  where dedupe_key like 'admin-test:%';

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
  ev_push as (
    select
      ev.*,
      coalesce(d.sent, 0) as sent,
      coalesce(d.failed, 0) as failed
    from ev
    left join lateral (
      select
        count(*) filter (where nd.status = 'sent') as sent,
        count(*) filter (where nd.status = 'failed') as failed
      from public.notification_deliveries nd
      where nd.notification_event_id = ev.id
    ) d on true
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

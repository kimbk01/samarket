-- 2026-12-03 배달 경고 동기화 함수가 운영에서 한 번도 성공하지 못한 결함.
-- 운영 시험(begin … rollback, service_role): `sync_delivery_operation_alert_events()` →
--   ERROR invalid reference to FROM-clause entry for table "e".
-- 원인: 20260510120000·20260511120000 의 UPDATE 5개(pending·eta·waiting_rider·delivering·refund_requested 조건 해소)가
--   `update … e … from rules ru join store_orders so on so.id = e.order_id` — 갱신 대상 e 를 FROM 안 JOIN ON 에서 참조(Postgres 불가).
--   pg_cron 이 없어 자동 실행도 없었고, 수동 「경고 동기화」·현장 일괄 복구 「배달 경고 동기화」도 같은 오류.
-- 수정: 그 5곳만 `from rules ru, store_orders so … where e.rule_id = ru.id and so.id = e.order_id` 로(뜻 같음). 나머지 본문은
--   운영 현재 정의(= 20260511120000, 정규화 md5 c3c80519… 일치 확인)와 글자 그대로.

create or replace function public.sync_delivery_operation_alert_events()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  r record;
begin
  -- 1) 터미널 주문 → 해당 주문 알림 해소 (muted 포함)
  update public.delivery_operation_alert_events e
  set
    event_status = 'resolved',
    resolved_at = v_now,
    resolved_by = null
  from public.store_orders so
  where e.order_id = so.id
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and so.order_status in ('completed', 'cancelled', 'refunded');

  -- 2) 룰별 조건 해소 (조건이 더 이상 아니면 resolved)
  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru, public.store_orders so
  where e.rule_id = ru.id
    and so.id = e.order_id
    and ru.rule_key = 'pending_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and (
      so.order_status <> 'pending'
      or so.created_at >= v_now - (ru.threshold_minutes * interval '1 minute')
    );

  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru, public.store_orders so
  where e.rule_id = ru.id
    and so.id = e.order_id
    and ru.rule_key = 'eta_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and (
      so.estimated_ready_at is null
      or so.estimated_ready_at + (ru.threshold_minutes * interval '1 minute') >= v_now
      or so.order_status not in ('accepted', 'preparing', 'ready_for_pickup', 'delivering', 'arrived')
    );

  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru, public.store_orders so
  left join public.store_order_deliveries sod on sod.order_id = so.id
  where e.rule_id = ru.id
    and so.id = e.order_id
    and ru.rule_key = 'waiting_rider_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and (
      coalesce(sod.delivery_status, '') <> 'waiting_rider'
      or coalesce(sod.updated_at, so.updated_at, so.created_at) >= v_now - (ru.threshold_minutes * interval '1 minute')
    );

  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru, public.store_orders so
  where e.rule_id = ru.id
    and so.id = e.order_id
    and ru.rule_key = 'delivering_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and (
      so.order_status <> 'delivering'
      or so.updated_at >= v_now - (ru.threshold_minutes * interval '1 minute')
    );

  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru, public.store_orders so
  where e.rule_id = ru.id
    and so.id = e.order_id
    and ru.rule_key = 'refund_requested_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and (
      so.order_status <> 'refund_requested'
      or so.updated_at >= v_now - (ru.threshold_minutes * interval '1 minute')
    );

  update public.delivery_operation_alert_events e
  set event_status = 'resolved', resolved_at = v_now, resolved_by = null
  from public.delivery_operation_alert_rules ru
  where e.rule_id = ru.id
    and ru.rule_key = 'held_settlement_overdue'
    and e.event_status in ('open', 'acknowledged', 'muted')
    and e.resolved_at is null
    and e.order_id is not null
    and not exists (
      select 1
        from public.store_settlements ss
       where ss.order_id = e.order_id
         and ss.settlement_status = 'held'
         and ss.created_at < v_now - (ru.threshold_minutes * interval '1 minute')
    );

  -- 3) 신규 open 이벤트
  for r in
    select *
      from public.delivery_operation_alert_rules
     where is_active
     order by rule_key
  loop
    if r.rule_key = 'pending_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        so.id,
        so.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_orders so
      where so.order_status = 'pending'
        and so.created_at < v_now - (r.threshold_minutes * interval '1 minute')
        and so.order_status not in ('completed', 'cancelled', 'refunded')
        and (
          so.created_at > v_now - interval '14 days'
          or so.updated_at > v_now - interval '14 days'
        )
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = so.id and ex.event_status = 'open'
        );
    elsif r.rule_key = 'eta_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        so.id,
        so.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_orders so
      where so.estimated_ready_at is not null
        and so.estimated_ready_at + (r.threshold_minutes * interval '1 minute') < v_now
        and so.order_status in ('accepted', 'preparing', 'ready_for_pickup', 'delivering', 'arrived')
        and (
          so.created_at > v_now - interval '14 days'
          or so.updated_at > v_now - interval '14 days'
          or so.estimated_ready_at is not null
        )
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = so.id and ex.event_status = 'open'
        );
    elsif r.rule_key = 'waiting_rider_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        so.id,
        so.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_orders so
      join public.store_order_deliveries sod on sod.order_id = so.id
      where sod.delivery_status = 'waiting_rider'
        and coalesce(sod.updated_at, so.updated_at, so.created_at) < v_now - (r.threshold_minutes * interval '1 minute')
        and so.order_status not in ('completed', 'cancelled', 'refunded')
        and (
          so.created_at > v_now - interval '14 days'
          or so.updated_at > v_now - interval '14 days'
        )
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = so.id and ex.event_status = 'open'
        );
    elsif r.rule_key = 'delivering_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        so.id,
        so.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_orders so
      where so.order_status = 'delivering'
        and so.updated_at < v_now - (r.threshold_minutes * interval '1 minute')
        and (
          so.created_at > v_now - interval '14 days'
          or so.updated_at > v_now - interval '14 days'
        )
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = so.id and ex.event_status = 'open'
        );
    elsif r.rule_key = 'refund_requested_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        so.id,
        so.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_orders so
      where so.order_status = 'refund_requested'
        and so.updated_at < v_now - (r.threshold_minutes * interval '1 minute')
        and (
          so.created_at > v_now - interval '14 days'
          or so.updated_at > v_now - interval '14 days'
        )
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = so.id and ex.event_status = 'open'
        );
    elsif r.rule_key = 'held_settlement_overdue' then
      insert into public.delivery_operation_alert_events
        (rule_id, order_id, store_id, severity, event_status, first_triggered_at, last_triggered_at)
      select
        r.id,
        ss.order_id,
        ss.store_id,
        r.warning_level,
        'open',
        v_now,
        v_now
      from public.store_settlements ss
      where ss.settlement_status = 'held'
        and ss.order_id is not null
        and ss.created_at < v_now - (r.threshold_minutes * interval '1 minute')
        and ss.created_at > v_now - interval '60 days'
        and not exists (
          select 1 from public.delivery_operation_alert_events ex
           where ex.rule_id = r.id and ex.order_id = ss.order_id and ex.event_status = 'open'
        );
    end if;
  end loop;

  -- 4) 재알림: open 만 last_triggered_at + repeat_fire_count 증가
  for r in select * from public.delivery_operation_alert_rules where is_active loop
    if r.rule_key = 'pending_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_orders so
      where e.rule_id = r.id
        and e.order_id = so.id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and so.order_status = 'pending'
        and so.created_at < v_now - (r.threshold_minutes * interval '1 minute');
    elsif r.rule_key = 'eta_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_orders so
      where e.rule_id = r.id
        and e.order_id = so.id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and so.estimated_ready_at is not null
        and so.estimated_ready_at + (r.threshold_minutes * interval '1 minute') < v_now
        and so.order_status in ('accepted', 'preparing', 'ready_for_pickup', 'delivering', 'arrived');
    elsif r.rule_key = 'waiting_rider_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_orders so
      join public.store_order_deliveries sod on sod.order_id = so.id
      where e.rule_id = r.id
        and e.order_id = so.id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and sod.delivery_status = 'waiting_rider'
        and coalesce(sod.updated_at, so.updated_at, so.created_at) < v_now - (r.threshold_minutes * interval '1 minute');
    elsif r.rule_key = 'delivering_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_orders so
      where e.rule_id = r.id
        and e.order_id = so.id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and so.order_status = 'delivering'
        and so.updated_at < v_now - (r.threshold_minutes * interval '1 minute');
    elsif r.rule_key = 'refund_requested_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_orders so
      where e.rule_id = r.id
        and e.order_id = so.id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and so.order_status = 'refund_requested'
        and so.updated_at < v_now - (r.threshold_minutes * interval '1 minute');
    elsif r.rule_key = 'held_settlement_overdue' then
      update public.delivery_operation_alert_events e
      set last_triggered_at = v_now,
          repeat_fire_count = coalesce(e.repeat_fire_count, 0) + 1
      from public.store_settlements ss
      where e.rule_id = r.id
        and e.order_id = ss.order_id
        and e.event_status = 'open'
        and e.resolved_at is null
        and v_now >= e.last_triggered_at + (r.repeat_minutes * interval '1 minute')
        and ss.settlement_status = 'held'
        and ss.created_at < v_now - (r.threshold_minutes * interval '1 minute');
    end if;
  end loop;

  -- 5) 에스컬레이션: resolved/muted 제외, 룰 max 미만일 때만
  --    open(미확인): 앵커 first_triggered_at 또는 escalated_at
  --    acknowledged: 확인 후 처리 지연 — 앵커 acknowledged_at 또는 escalated_at (확인 시 리셋된 카운트 전제)
  update public.delivery_operation_alert_events e
  set
    escalation_count = e.escalation_count + 1,
    escalated_at = v_now,
    severity = case
      when e.severity = 'info' then 'warning'
      when e.severity = 'warning' then 'critical'
      else e.severity
    end
  from public.delivery_operation_alert_rules ru
  where e.rule_id = ru.id
    and ru.is_active
    and e.event_status = 'open'
    and e.acknowledged_at is null
    and e.escalation_count < ru.max_escalation_level
    and (
      (
        e.escalation_count = 0
        and v_now >= e.first_triggered_at + (ru.escalate_after_minutes * interval '1 minute')
      )
      or (
        e.escalation_count > 0
        and e.escalated_at is not null
        and v_now >= e.escalated_at + (ru.escalate_after_minutes * interval '1 minute')
      )
    );

  update public.delivery_operation_alert_events e
  set
    escalation_count = e.escalation_count + 1,
    escalated_at = v_now,
    severity = case
      when e.severity = 'info' then 'warning'
      when e.severity = 'warning' then 'critical'
      else e.severity
    end
  from public.delivery_operation_alert_rules ru
  where e.rule_id = ru.id
    and ru.is_active
    and e.event_status = 'acknowledged'
    and e.acknowledged_at is not null
    and e.escalation_count < ru.max_escalation_level
    and (
      (
        e.escalation_count = 0
        and v_now >= e.acknowledged_at + (ru.escalate_after_minutes * interval '1 minute')
      )
      or (
        e.escalation_count > 0
        and e.escalated_at is not null
        and v_now >= e.escalated_at + (ru.escalate_after_minutes * interval '1 minute')
      )
    );

end;
$$;

revoke all on function public.sync_delivery_operation_alert_events() from public, anon, authenticated;
grant execute on function public.sync_delivery_operation_alert_events() to service_role;

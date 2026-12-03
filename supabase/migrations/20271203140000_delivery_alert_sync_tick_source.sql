-- 2026-12-03 Owner 「DB 적용·PR 승인」 — 수동 「지금 동기화」(`/api/admin/delivery-operation-alerts/sync`)가 실행 기록을 남기지 않던 누락·
-- 예약 작업과 다른 코드로 같은 일을 하던 중복을 없앤다: 수동 경로도 이 함수 1번을 부르고 출처만 다르게 남긴다.
-- 변경: 실행 출처 `p_source`(기본 'vercel_cron' — 기존 예약 작업 호출 `rpc(..., {})` 그대로 동작). 단계·순서·권한은 20271203130000 과 같다.
-- 출처 값은 실행 기록 detail 에만 남는다(화면은 읽지 않음). 허용 값만 받는다 — 그 밖은 'unknown'.

drop function if exists public.delivery_alert_sync_tick();

create or replace function public.delivery_alert_sync_tick(p_source text default 'vercel_cron')
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_hb_err text;
  v_auto_err text;
  v_source text := case when p_source in ('vercel_cron', 'admin_manual') then p_source else 'unknown' end;
begin
  begin
    perform public.sync_delivery_operation_alert_events();
  exception when others then
    return jsonb_build_object('ok', false, 'v', 1, 'error', sqlerrm);
  end;
  begin
    perform public.touch_delivery_operation_job_heartbeat('alert_sync', true, jsonb_build_object('source', v_source));
  exception when others then v_hb_err := sqlerrm; end;

  begin
    perform public.run_delivery_operation_alert_auto_actions();
    begin
      perform public.touch_delivery_operation_job_heartbeat('auto_action_runner', true, jsonb_build_object('source', v_source));
    exception when others then v_hb_err := coalesce(v_hb_err || '; ', '') || sqlerrm; end;
  exception when others then
    v_auto_err := sqlerrm;
  end;

  return jsonb_build_object('ok', true, 'v', 1, 'heartbeat_error', v_hb_err, 'auto_action_error', v_auto_err);
end;
$$;

revoke all on function public.delivery_alert_sync_tick(text) from public, anon, authenticated;
grant execute on function public.delivery_alert_sync_tick(text) to service_role;

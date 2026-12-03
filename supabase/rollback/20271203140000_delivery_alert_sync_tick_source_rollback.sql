-- 되돌리기: 20271203140000 — 출처 칸 없는 이전 정의(20271203130000)로. 먼저 수동 경로 코드를 되돌린다(p_source 를 넘기면 함수 없음).
drop function if exists public.delivery_alert_sync_tick(text);

create or replace function public.delivery_alert_sync_tick()
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_hb_err text;
  v_auto_err text;
begin
  begin
    perform public.sync_delivery_operation_alert_events();
  exception when others then
    return jsonb_build_object('ok', false, 'v', 1, 'error', sqlerrm);
  end;
  begin
    perform public.touch_delivery_operation_job_heartbeat('alert_sync', true, jsonb_build_object('source', 'vercel_cron'));
  exception when others then v_hb_err := sqlerrm; end;

  begin
    perform public.run_delivery_operation_alert_auto_actions();
    begin
      perform public.touch_delivery_operation_job_heartbeat('auto_action_runner', true, jsonb_build_object('source', 'vercel_cron'));
    exception when others then v_hb_err := coalesce(v_hb_err || '; ', '') || sqlerrm; end;
  exception when others then
    v_auto_err := sqlerrm;
  end;

  return jsonb_build_object('ok', true, 'v', 1, 'heartbeat_error', v_hb_err, 'auto_action_error', v_auto_err);
end;
$$;

revoke all on function public.delivery_alert_sync_tick() from public, anon, authenticated;
grant execute on function public.delivery_alert_sync_tick() to service_role;

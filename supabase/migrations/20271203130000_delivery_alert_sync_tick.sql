-- 2026-12-03 Owner 「A안 진행」 — 배달 경고 동기화·자동 조치 실행이 한 번도 돌지 않던 결함.
-- 원인: 20260510120000·20260513153000·20260516120000 이 pg_cron 으로만 2분마다 돌게 했고, 운영 DB 에 pg_cron 이 없어
--       일정 등록을 건너뜀(운영 조회 12-03: pg_cron 0 · 실행 기록 표에 sla_scan 만 있음). 주문 지연 검사만 Vercel 예약 작업으로 옮겨졌었다.
-- 수정: Vercel 예약 작업 `/api/cron/delivery-alert-sync`(5분) 이 이 함수 1번을 부른다 — 11-19 예약 작업 설계(작업끼리 합치지 않음)대로
--       주문 지연 검사와 따로 둔다. 단계·순서는 pg_cron 원래 작업 그대로:
--       경고 동기화 → alert_sync 기록 → 자동 조치 실행(설정이 꺼져 있으면 함수가 바로 끝남) → auto_action_runner 기록.
-- 성공한 단계만 기록. 경고 동기화가 실패하면 자동 조치를 돌리지 않고 ok=false(앱이 500). 기록 실패는 결과에만 적는다.
-- 권한: SECURITY INVOKER · service_role 만 (store_orders_sla_scan_tick 과 같은 꼴). 통화·푸시는 건드리지 않는다.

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

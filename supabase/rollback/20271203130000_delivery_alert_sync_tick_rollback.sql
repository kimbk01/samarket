-- 되돌리기: 20271203130000_delivery_alert_sync_tick.sql — 함수만 지운다(기존 함수·표는 바꾸지 않았음).
-- 먼저 vercel.json 의 `/api/cron/delivery-alert-sync` 를 빼거나, 빼기 전이면 예약 작업이 500(tick_unavailable)을 돌려준다.
drop function if exists public.delivery_alert_sync_tick();

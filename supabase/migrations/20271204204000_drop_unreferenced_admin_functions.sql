-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-11 — 참조 0 인 운영 DB 함수 11개 삭제
--
-- 운영 12-04 읽기 전용 확인(작업자 직접):
--   · 앱 코드(app·lib·components·scripts·services) 호출 0 — lib/currency/__tests__/three-currency-legacy-writer-kill.test.ts 가
--     옛 마이그레이션의 REVOKE 문장을 읽을 뿐(함수 호출 아님).
--   · 다른 DB 함수 본문(prosrc)에서 이름 단어 일치 0 · pg_depend 일반 의존 0.
--   · 실행 권한은 서비스 역할뿐.
-- 시그니처는 운영 pg_proc 의 regprocedure 그대로. 필수 목록(scripts/prod-schema-drift/required-objects.json)에서도 뺀다.
-- 되돌리기: 각 함수의 마지막 정의 마이그레이션을 다시 적용.

drop function if exists public.admin_ads_deleted_rows(integer, integer);
drop function if exists public.admin_ads_history_page(text, text, text, jsonb, integer, integer);
drop function if exists public.admin_delivery_ad_business_cash_credit(uuid, uuid, bigint, text, text, text);
drop function if exists public.admin_recommendation_alert_events_page(boolean, text, integer, integer);
drop function if exists public.admin_recommendation_automation_executions_page(text, text, integer, integer);
drop function if exists public.admin_recommendation_impressions_page(text, text, text, integer, integer);
drop function if exists public.admin_recommendation_incidents_page(text, text, integer, integer);
drop function if exists public.admin_recommendation_records_summary(timestamp with time zone, jsonb);
drop function if exists public.admin_refund_delivery_ad_campaign_funding(uuid, text, uuid, text, text);
drop function if exists public.claim_admin_notification_campaign_send(uuid, text, text, timestamp with time zone);
drop function if exists public.claim_due_admin_notification_campaign(text, timestamp with time zone);

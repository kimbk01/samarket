-- 되돌리기 — 01-held-settlement-rule-off.sql
-- 감사 시점 운영 값: is_active = true (docs/audit/dipick-admin-audit-v2-2026-12-02.md §3-3 정산-3 「규칙 켜짐(운영 DB)」)
-- **Owner 승인 후에만 실행.**

BEGIN;
SET LOCAL statement_timeout = '30s';

UPDATE public.delivery_operation_alert_rules
   SET is_active = true
 WHERE rule_key = 'held_settlement_overdue'
   AND is_active = false;

SELECT rule_key, is_active, updated_at
  FROM public.delivery_operation_alert_rules
 WHERE rule_key = 'held_settlement_overdue';

COMMIT;

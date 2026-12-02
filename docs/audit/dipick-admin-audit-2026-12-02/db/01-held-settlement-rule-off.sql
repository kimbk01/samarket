-- 정산-3 · 배달 경고 규칙 「보류 정산」(held_settlement_overdue) 끄기
-- 근거: docs/audit/dipick-admin-audit-v2-2026-12-02.md §3-3 정산-3 · §7 첫 줄
--   레거시 store_settlements 생성 중단(lib/stores/ensure-store-settlement.ts LEGACY_STORE_SETTLEMENT_WRITER_ENABLED=false),
--   운영 store_settlements 0행 — 이 규칙은 감시할 대상이 없다. 상황판 지표·사유는 같은 PR 에서 화면에서 뺐다.
-- 바꾸는 것: 규칙 행 1개의 is_active 만. 규칙 행·이벤트·조치 기록은 지우지 않는다.
-- 되돌리기: 01-held-settlement-rule-off.rollback.sql
-- **적용 금지 — Owner 「DB 적용」 승인 후에만 실행.**

BEGIN;
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
    FROM public.delivery_operation_alert_rules
   WHERE rule_key = 'held_settlement_overdue';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'held_settlement_overdue rule rows = % (expected 1) — stop', v_count;
  END IF;
END $$;

UPDATE public.delivery_operation_alert_rules
   SET is_active = false
 WHERE rule_key = 'held_settlement_overdue'
   AND is_active = true;

-- 확인: is_active = false 1행
SELECT rule_key, is_active, updated_at
  FROM public.delivery_operation_alert_rules
 WHERE rule_key = 'held_settlement_overdue';

COMMIT;

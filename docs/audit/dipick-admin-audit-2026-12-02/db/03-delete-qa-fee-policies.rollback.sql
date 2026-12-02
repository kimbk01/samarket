-- 되돌리기 — 03-delete-qa-fee-policies.sql (백업 dipick_audit_backup_20261202.store_fee_policies_qa 에서 다시 넣기)
-- **Owner 승인 후에만 실행.**

BEGIN;
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
  IF to_regclass('dipick_audit_backup_20261202.store_fee_policies_qa') IS NULL THEN
    RAISE EXCEPTION 'backup table missing — stop';
  END IF;
END $$;

INSERT INTO public.store_fee_policies
SELECT b.* FROM dipick_audit_backup_20261202.store_fee_policies_qa b
 WHERE NOT EXISTS (SELECT 1 FROM public.store_fee_policies p WHERE p.id = b.id);

SELECT p.id, p.policy_name, p.is_archived
  FROM public.store_fee_policies p
 WHERE p.id IN (SELECT id FROM dipick_audit_backup_20261202.store_fee_policies_qa)
 ORDER BY p.policy_name;

COMMIT;
-- 백업 정리(30일 뒤, Owner 승인 후): DROP TABLE dipick_audit_backup_20261202.store_fee_policies_qa;

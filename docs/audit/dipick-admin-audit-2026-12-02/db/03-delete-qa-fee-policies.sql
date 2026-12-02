-- 운영 시험 수수료 정책 삭제 (보관 상태인 시험 행만)
-- 근거: docs/audit/dipick-admin-audit-v2-2026-12-02.md §7 셋째 줄 — 「[QA]」·「fin-ssot-*」 7개, 모두 보관 상태
-- 대상: store_fee_policies 중 is_archived = true AND (policy_name LIKE '[QA]%' OR policy_name LIKE 'fin-ssot-%')
-- 지키는 것: 보관 안 된 정책 · 이름이 다른 정책 · 옛 정산 행이 가리키는 정책(store_settlements.applied_fee_policy_id)은 건드리지 않는다.
-- 백업: 같은 트랜잭션에서 dipick_audit_backup_20261202.store_fee_policies_qa 로 행 전체 복사.
-- 되돌리기: 03-delete-qa-fee-policies.rollback.sql (백업에서 다시 넣기)
-- **적용 금지 — Owner 「DB 적용」 승인 후에만 실행.** 건수가 7이 아니면 전체 취소.

BEGIN;
SET LOCAL statement_timeout = '30s';

CREATE TEMP TABLE t_qa_policy ON COMMIT DROP AS
  SELECT id
    FROM public.store_fee_policies
   WHERE coalesce(is_archived, false) = true
     AND (policy_name LIKE '[QA]%' OR policy_name LIKE 'fin-ssot-%');

DO $$
DECLARE
  v_count integer;
  v_ref integer := 0;
BEGIN
  SELECT count(*) INTO v_count FROM t_qa_policy;
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'qa fee policy rows = % (expected 7) — stop, nothing changed', v_count;
  END IF;
  IF to_regclass('public.store_settlements') IS NOT NULL THEN
    SELECT count(*) INTO v_ref
      FROM public.store_settlements
     WHERE applied_fee_policy_id IN (SELECT id FROM t_qa_policy);
    IF v_ref <> 0 THEN
      RAISE EXCEPTION 'qa fee policies referenced by store_settlements (%) — stop', v_ref;
    END IF;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS dipick_audit_backup_20261202;
REVOKE ALL ON SCHEMA dipick_audit_backup_20261202 FROM PUBLIC, anon, authenticated;
CREATE TABLE dipick_audit_backup_20261202.store_fee_policies_qa AS
  SELECT p.* FROM public.store_fee_policies p WHERE p.id IN (SELECT id FROM t_qa_policy);

DELETE FROM public.store_fee_policies WHERE id IN (SELECT id FROM t_qa_policy);

DO $$
BEGIN
  IF (SELECT count(*) FROM dipick_audit_backup_20261202.store_fee_policies_qa) <> 7 THEN
    RAISE EXCEPTION 'backup rows <> 7 — stop';
  END IF;
  IF EXISTS (SELECT 1 FROM public.store_fee_policies p
              WHERE p.id IN (SELECT id FROM dipick_audit_backup_20261202.store_fee_policies_qa)) THEN
    RAISE EXCEPTION 'rows still present — stop';
  END IF;
END $$;

SELECT id, policy_name, is_archived, archived_at
  FROM dipick_audit_backup_20261202.store_fee_policies_qa
 ORDER BY policy_name;

COMMIT;

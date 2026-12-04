-- 어드민 재감사 v2 (2026-12-04 · Owner 「전체 승인」) §2-4·§2-5 — 작업 백업 등록부(archive.data_backups) 정합
--
-- 원인(운영 12-04 읽기 전용 확인):
--   §2-4 백업 dipick_audit_backup_20261202.store_fee_policies_qa(7행)가 등록부에 없다
--        (만든 SQL docs/audit/dipick-admin-audit-2026-12-02/db/03-delete-qa-fee-policies.sql 에 등록 INSERT 가 없었음)
--        → 보관 화면·기한 지남 알림·삭제 요청 대상에서 빠져 언제 지울지 아무도 모름.
--   §2-5 등록부 1행(label backup_trade_test_posts_20261202)이 살아 있는 운영 표 public.posts 를 「원본 미삭제 백업」으로 가리킨다
--        (상태만 바꾼 작업의 payload 전용 백업 · original_dropped_at null) → 2027-01-01 이 지나면 기한 지남 알림에 posts 가
--        「지울 원본」처럼 나온다. 같은 성격의 telring 행들은 original_dropped_at = created_at 으로 되어 있다.
--
-- 수정:
--   1) 백업 이름 규칙 단일 정의 archive.is_backup_object(schema, table) — 스키마 이름에 backup 이 있거나
--      표 이름이 backup·bak 조각(_backup_·_bak_ 등)을 가짐. 등록부 제약과 미등록 대조가 같은 함수를 쓴다.
--   2) store_fee_policies_qa 등록 (원본 생성 2026-12-02 · 원본 기한 2027-01-01 · 압축본 기한 2027-12-02 · payload = 표 전체 행).
--   3) posts 행을 payload 전용으로 표시(original_dropped_at = created_at).
--   4) 등록부 제약: 「원본이 남아 있다고 적힌 행(original_dropped_at null)은 백업 이름 규칙에 맞는 표만」.
--      (지시 원문 「backup* 스키마이거나 *_backup_* 이름만」을 기존 등록 행에 맞게 적용: ad_test_backup_*·promo_dedupe_backup_*
--       스키마와 public._bak_* 표가 이미 등록돼 있고, payload 전용 행(telring 등)은 원본이 운영 표라 original_dropped_at 으로 구분한다.
--       2026-12-04 운영 등록부 기준 이 제약에 걸리는 행은 3) 의 posts 1행뿐.)
--   5) DB 함수 admin_unregistered_backup_tables() — 백업 이름 규칙에 맞는 실제 표 중 등록부에 없는 것.
--      자료 정리 예약 작업(/api/cron/data-retention)이 매일 불러 미등록이면 최고관리자 알림(표마다 1회).
--      2026-12-04 운영 기준 결과 = store_fee_policies_qa 1개 → 이 마이그레이션 적용 뒤 0개.

-- 1) 백업 이름 규칙 -------------------------------------------------------------------
create or replace function archive.is_backup_object(p_schema text, p_table text)
returns boolean
language sql
immutable
parallel safe
as $$
  select coalesce(p_schema, '') ~* 'backup'
      or coalesce(p_table, '') ~* '(^|_)(backup|bak)(_|$)';
$$;

revoke all on function archive.is_backup_object(text, text) from public;
grant execute on function archive.is_backup_object(text, text) to service_role;

-- 2) §2-4 미등록 백업 등록 (표가 있을 때만 · 이미 등록됐으면 건너뜀) ---------------------------
do $$
begin
  if to_regclass('dipick_audit_backup_20261202.store_fee_policies_qa') is null then
    raise notice 'skip: dipick_audit_backup_20261202.store_fee_policies_qa not found';
    return;
  end if;
  if exists (
    select 1 from archive.data_backups
     where label = 'dipick_audit_backup_20261202' and source_table = 'store_fee_policies_qa'
  ) then
    return;
  end if;
  insert into archive.data_backups (
    label, source_schema, source_table, row_count, reason,
    original_created_on, keep_original_until, keep_archive_until, payload
  )
  select 'dipick_audit_backup_20261202',
         'dipick_audit_backup_20261202',
         'store_fee_policies_qa',
         count(*)::integer,
         '2026-12-02 디픽 어드민 감사 — 시험 수수료 정책 삭제 전 백업 (어드민 재감사 v2 §2-4 등록부 보완)',
         date '2026-12-02',
         date '2027-01-01',
         date '2027-12-02',
         coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
    from dipick_audit_backup_20261202.store_fee_policies_qa x;
end;
$$;

-- 3) §2-5 payload 전용 백업 행 표시 ---------------------------------------------------------
update archive.data_backups
   set original_dropped_at = created_at
 where label = 'backup_trade_test_posts_20261202'
   and source_schema = 'public'
   and source_table = 'posts'
   and original_dropped_at is null;

-- 4) 등록 대상 제약 ------------------------------------------------------------------------
alter table archive.data_backups drop constraint if exists data_backups_original_is_backup_object_check;
alter table archive.data_backups
  add constraint data_backups_original_is_backup_object_check
  check (original_dropped_at is not null or archive.is_backup_object(source_schema, source_table));

-- 5) 미등록 백업 대조 함수 --------------------------------------------------------------------
create or replace function public.admin_unregistered_backup_tables()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, archive
as $$
  select coalesce(jsonb_agg(jsonb_build_object('schema', n.nspname, 'table', c.relname) order by n.nspname, c.relname), '[]'::jsonb)
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p')
     and n.nspname not in ('archive', 'pg_catalog', 'information_schema', 'pg_toast')
     and n.nspname not like 'pg\_temp\_%'
     and n.nspname not like 'pg\_toast\_temp\_%'
     and archive.is_backup_object(n.nspname, c.relname)
     and not exists (
       select 1 from archive.data_backups d
        where d.source_schema = n.nspname and d.source_table = c.relname
     );
$$;

revoke all on function public.admin_unregistered_backup_tables() from public;
revoke all on function public.admin_unregistered_backup_tables() from anon, authenticated;
grant execute on function public.admin_unregistered_backup_tables() to service_role;

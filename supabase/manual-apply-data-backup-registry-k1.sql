-- =============================================================================
-- 어드민 감사 8단계 K1 — 작업 백업 등록부(archive.data_backups) 보완 · 일회성 SQL (운영 데이터 변경)
--
-- ※ 운영 적용은 Owner 「DB 적용 승인」 뒤에만 (AGENTS.md 개발 프로세스 2번 · 운영 시험 저장 규칙).
-- ※ 규칙: docs/data-backup-retention-ssot.md — 원본 30일 · 압축본 1년, 한 줄 = 표 하나, payload = 표 전체 행 jsonb 배열.
-- ※ 적용 순서: (1) 아래 「확인」 SELECT 로 대상·건수를 보고 (2) begin; … 본문 …; 대조 SELECT; 결과가 맞으면 commit, 아니면 rollback.
--
-- K1: 미등록 백업 스키마 2개를 등록부에 넣는다 (2026-12-02 생성 → 원본 지울 날 2027-01-01 · 압축본 지울 날 2027-12-02).
--     표 이름·행 수는 파일에 적지 않고 SQL 이 information_schema · 표 자체에서 구한다(감사 시점: 표 10개 + 20개).
--     이미 같은 (label, source_table) 이 있으면 건너뛴다(다시 돌려도 중복 없음 · unique 제약).
-- K2(등록부 라벨 연도 오타 4건 정정)는 취소 (2026-12-04 재감사 · 운영 DB 읽기 전용 확인):
--     「2027」이 들어간 4건(_backup_b4_auth_identity_20271108 등)은 등록부 label 이 아니라 source_schema='public' 아래
--     **실제 백업 표 이름**(source_table)이고 label 은 public_backup_tables 다. 보관 기한도 맞게 들어가 있다
--     (원본 2026-12-08·12-08·12-11·12-28). 이름을 바꾸면 실제 표와 어긋나므로 바꾸지 않는다.
-- =============================================================================

-- ── 확인 (읽기 전용) ─────────────────────────────────────────────────────────
-- select table_schema, count(*) as tables
--   from information_schema.tables
--  where table_schema in ('backup_20261202_notifications', 'backup_20261202_test_data') and table_type = 'BASE TABLE'
--  group by table_schema;

begin;
set local statement_timeout = '120s';

-- ── K1 ────────────────────────────────────────────────────────────────────────
do $$
declare
  r record;
  v_reason text;
begin
  for r in
    select t.table_schema, t.table_name
      from information_schema.tables t
     where t.table_schema in ('backup_20261202_notifications', 'backup_20261202_test_data')
       and t.table_type = 'BASE TABLE'
     order by t.table_schema, t.table_name
  loop
    if exists (
      select 1 from archive.data_backups b where b.label = r.table_schema and b.source_table = r.table_name
    ) then
      continue;
    end if;
    v_reason := case r.table_schema
      when 'backup_20261202_notifications' then '2026-12-02 알림 정리 작업 백업 (어드민 감사 8단계 K1 등록부 보완)'
      else '2026-12-02 시험 데이터 삭제 작업 백업 (어드민 감사 8단계 K1 등록부 보완)'
    end;
    execute format(
      'insert into archive.data_backups(label, source_schema, source_table, row_count, reason,
         original_created_on, keep_original_until, keep_archive_until, payload)
       select %L, %L, %L, count(*)::integer, %L,
         date ''2026-12-02'', date ''2027-01-01'', date ''2027-12-02'',
         coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb)
         from %I.%I x',
      r.table_schema, r.table_schema, r.table_name, v_reason, r.table_schema, r.table_name
    );
  end loop;
end;
$$;

-- K1 대조: 표마다 원본 행 수 = row_count (payload 길이 = row_count 는 표 CHECK 제약이 강제). 다르면 오류 → 전체 되돌림.
do $$
declare
  r record;
  v_live integer;
begin
  for r in
    select b.label, b.source_schema, b.source_table, b.row_count
      from archive.data_backups b
     where b.label in ('backup_20261202_notifications', 'backup_20261202_test_data')
  loop
    execute format('select count(*)::integer from %I.%I', r.source_schema, r.source_table) into v_live;
    if v_live is distinct from r.row_count then
      raise exception 'k1_row_count_mismatch %.%: live % vs registry %', r.source_schema, r.source_table, v_live, r.row_count;
    end if;
  end loop;
end;
$$;

commit;

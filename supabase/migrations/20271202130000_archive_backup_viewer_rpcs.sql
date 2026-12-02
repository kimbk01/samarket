-- 보관 기록(압축본) 어드민 보기 — 읽기 전용 함수 2개 (docs/data-backup-retention-ssot.md · Owner 「만들기 승인」 2026-12-02)
-- 호출: 서버(service_role)만. 어드민 API 가 최고관리자 확인 후 부른다.

create or replace function public.admin_archive_backup_list()
returns jsonb
language sql
stable
security definer
set search_path = archive, public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'label', d.label,
    'source_schema', d.source_schema,
    'source_table', d.source_table,
    'row_count', d.row_count,
    'reason', d.reason,
    'created_at', d.created_at,
    'original_created_on', d.original_created_on,
    'keep_original_until', d.keep_original_until,
    'keep_archive_until', d.keep_archive_until,
    'original_dropped_at', d.original_dropped_at,
    'stored_bytes', pg_column_size(d.payload),
    'raw_bytes', octet_length(d.payload::text)
  ) order by d.label, d.source_table), '[]'::jsonb)
  from archive.data_backups d;
$$;

create or replace function public.admin_archive_backup_rows(p_id uuid, p_offset integer default 0, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = archive, public
as $$
declare
  v_row archive.data_backups%rowtype;
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  v_rows jsonb;
  v_cols jsonb;
begin
  select * into v_row from archive.data_backups where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select coalesce(jsonb_agg(e.value order by e.ordinality), '[]'::jsonb)
    into v_rows
  from jsonb_array_elements(v_row.payload) with ordinality as e(value, ordinality)
  where e.ordinality > v_offset and e.ordinality <= v_offset + v_limit;

  select coalesce(jsonb_agg(k.key order by k.ord), '[]'::jsonb)
    into v_cols
  from (
    select key, row_number() over () as ord
    from jsonb_object_keys(coalesce(v_row.payload -> 0, '{}'::jsonb)) as key
  ) k;

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'label', v_row.label,
    'source_schema', v_row.source_schema,
    'source_table', v_row.source_table,
    'row_count', v_row.row_count,
    'keep_original_until', v_row.keep_original_until,
    'keep_archive_until', v_row.keep_archive_until,
    'original_dropped_at', v_row.original_dropped_at,
    'offset', v_offset,
    'limit', v_limit,
    'columns', v_cols,
    'rows', v_rows
  );
end;
$$;

revoke all on function public.admin_archive_backup_list() from public, anon, authenticated;
revoke all on function public.admin_archive_backup_rows(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_archive_backup_list() to service_role;
grant execute on function public.admin_archive_backup_rows(uuid, integer, integer) to service_role;
